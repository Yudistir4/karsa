import {
  addDays,
  decideLeaveInput,
  holidayInput,
  leaveInput,
  readableRange,
  weekday,
  type Holiday,
  type Leave,
  type LeaveKind,
} from "@karsa/shared";
import { and, asc, desc, eq, gte, inArray, lte } from "drizzle-orm";
import { can, getSettings, OWNER, requirePermission, requireStaff, usersWith, type Ctx } from "../context.ts";
import type { Db } from "../db.ts";
import { AppError, forbidden, notFound, parse } from "../lib/errors.ts";
import { publish } from "../lib/events.ts";
import { holidays, leaves, leaveTypes } from "../schema.ts";
import { attachmentsByLeave } from "./attachments.ts";
import { requireTracked } from "./attendance.ts";
import { notify } from "./feed.ts";

type LeaveRow = typeof leaves.$inferSelect;
type LeaveTypeRow = typeof leaveTypes.$inferSelect;

/** Menghitung hari kerja di sebuah rentang: akhir pekan dan hari libur tidak dihitung. */
export async function workdayCounter(db: Db, from: string, to: string): Promise<(start: string, end: string) => number> {
  const [{ workDays }, off] = await Promise.all([
    getSettings(db),
    db.select().from(holidays).where(and(gte(holidays.date, from), lte(holidays.date, to))),
  ]);
  const closed = new Set(off.map((h) => h.date));
  return (start, end) => {
    let n = 0;
    for (let day = start; day <= end; day = addDays(day, 1)) if (workDays.includes(weekday(day)) && !closed.has(day)) n++;
    return n;
  };
}

const toLeaveKind = ({ position: _, ...t }: LeaveTypeRow): LeaveKind => t;

async function toLeaves(ctx: Ctx, rows: { leave: LeaveRow; typeName: string }[]): Promise<Leave[]> {
  if (!rows.length) return [];
  const starts = rows.map((r) => r.leave.startDate).sort();
  const ends = rows.map((r) => r.leave.endDate).sort();
  const [count, files] = await Promise.all([
    workdayCounter(ctx.db, starts[0]!, ends.at(-1)!),
    attachmentsByLeave(ctx, rows.map((r) => r.leave.id)),
  ]);
  return rows.map(({ leave: l, typeName }) => ({
    id: l.id,
    userId: l.userId,
    leaveTypeId: l.leaveTypeId,
    typeName,
    type: l.type,
    days: count(l.startDate, l.endDate),
    attachments: files.get(l.id) ?? [],
    startDate: l.startDate,
    endDate: l.endDate,
    reason: l.reason,
    status: l.status,
    decidedBy: l.decidedBy,
    decisionNote: l.decisionNote,
    createdAt: l.createdAt.toISOString(),
  }));
}

export async function listLeaveTypes(ctx: Ctx): Promise<LeaveKind[]> {
  requireStaff(ctx);
  return (await ctx.db.select().from(leaveTypes).orderBy(asc(leaveTypes.position), asc(leaveTypes.name))).map(toLeaveKind);
}

/** Yang memutuskan melihat semua pengajuan, anggota lain hanya miliknya. */
export async function listLeaves(ctx: Ctx): Promise<Leave[]> {
  requireStaff(ctx);
  const rows = await ctx.db
    .select({ leave: leaves, typeName: leaveTypes.name })
    .from(leaves)
    .innerJoin(leaveTypes, eq(leaveTypes.id, leaves.leaveTypeId))
    .where(can(ctx.user, "leaves.decide") ? undefined : eq(leaves.userId, ctx.user.id))
    .orderBy(desc(leaves.createdAt))
    .limit(300);
  return toLeaves(ctx, rows);
}

export async function requestLeave(ctx: Ctx, input: unknown): Promise<Leave> {
  requireTracked(ctx);
  const data = parse(leaveInput, input);
  if (addDays(data.startDate, 92) < data.endDate) throw new AppError(400, "Maksimal 3 bulan sekali pengajuan");
  const [type] = await ctx.db.select().from(leaveTypes).where(eq(leaveTypes.id, data.leaveTypeId));
  if (!type?.active) throw new AppError(400, "Jenis izin itu sudah tidak dipakai");
  const [clash] = await ctx.db
    .select({ id: leaves.id })
    .from(leaves)
    .where(
      and(
        eq(leaves.userId, ctx.user.id),
        inArray(leaves.status, ["pending", "approved"]),
        lte(leaves.startDate, data.endDate),
        gte(leaves.endDate, data.startDate),
      ),
    );
  if (clash) throw new AppError(409, "Sudah ada pengajuan di tanggal itu");
  // Pemilik tidak punya atasan yang bisa menyetujui.
  const own = ctx.user.role === OWNER;
  const [row] = await ctx.db
    .insert(leaves)
    .values({
      ...data,
      type: type.kind,
      userId: ctx.user.id,
      status: own ? "approved" : "pending",
      decidedBy: own ? ctx.user.id : null,
      createdAt: ctx.now,
    })
    .returning();
  if (!own)
    await notify(
      ctx,
      (await usersWith(ctx.db, "leaves.decide")).map((u) => u.id),
      { text: `mengajukan ${type.name.toLowerCase()} ${readableRange(data.startDate, data.endDate)}`, link: "/absensi?tab=pengajuan" },
    );
  publish({ type: "attendance" });
  return (await toLeaves(ctx, [{ leave: row!, typeName: type.name }]))[0]!;
}

export async function decideLeave(ctx: Ctx, id: string, input: unknown): Promise<void> {
  requirePermission(ctx, "leaves.decide");
  const { approve, note } = parse(decideLeaveInput, input);
  const [found] = await ctx.db
    .select({ leave: leaves, typeName: leaveTypes.name })
    .from(leaves)
    .innerJoin(leaveTypes, eq(leaveTypes.id, leaves.leaveTypeId))
    .where(eq(leaves.id, id));
  if (!found) throw notFound("Pengajuan");
  const { leave, typeName } = found;
  if (leave.userId === ctx.user.id && ctx.user.role !== OWNER) throw forbidden("Pengajuanmu sendiri harus diputuskan orang lain");
  const changed = await ctx.db
    .update(leaves)
    .set({ status: approve ? "approved" : "rejected", decidedBy: ctx.user.id, decisionNote: note })
    .where(and(eq(leaves.id, id), eq(leaves.status, "pending")))
    .returning({ id: leaves.id });
  if (!changed.length) throw new AppError(409, "Pengajuan ini sudah diputuskan");
  await notify(ctx, [leave.userId], {
    text: `${approve ? "menyetujui" : "menolak"} ${typeName.toLowerCase()} kamu ${readableRange(leave.startDate, leave.endDate)}${note ? `: ${note}` : ""}`,
    link: "/absensi?tab=pengajuan",
  });
  publish({ type: "attendance" });
}

export async function cancelLeave(ctx: Ctx, id: string): Promise<void> {
  requireStaff(ctx);
  const decider = can(ctx.user, "leaves.decide");
  const [leave] = await ctx.db.select().from(leaves).where(eq(leaves.id, id));
  if (!leave || (leave.userId !== ctx.user.id && !decider)) throw notFound("Pengajuan");
  if (leave.status !== "pending" && !decider) throw new AppError(409, "Sudah diputuskan. Minta admin untuk membatalkan.");
  await ctx.db.delete(leaves).where(eq(leaves.id, id));
  publish({ type: "attendance" });
}

export async function listHolidays(ctx: Ctx): Promise<Holiday[]> {
  requireStaff(ctx);
  return ctx.db.select().from(holidays).orderBy(asc(holidays.date));
}

export async function addHoliday(ctx: Ctx, input: unknown): Promise<void> {
  requirePermission(ctx, "attendance.settings");
  const { date, name } = parse(holidayInput, input);
  await ctx.db.insert(holidays).values({ date, name }).onConflictDoUpdate({ target: holidays.date, set: { name } });
  publish({ type: "attendance" });
}

export async function deleteHoliday(ctx: Ctx, date: string): Promise<void> {
  requirePermission(ctx, "attendance.settings");
  await ctx.db.delete(holidays).where(eq(holidays.date, date));
  publish({ type: "attendance" });
}
