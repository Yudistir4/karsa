import {
  addDays,
  decideLeaveInput,
  diffDays,
  holidayInput,
  isWorkday,
  isDate,
  leaveInput,
  leaveQuotaInput,
  leaveTypeInput,
  localDate,
  NATIONAL_HOLIDAYS,
  nationalHolidaysInput,
  rangeQuery,
  readableRange,
  updateLeaveTypeInput,
  type AwayDay,
  type Holiday,
  type Leave,
  type LeaveBalance,
  type LeaveKind,
  type TeamBalances,
} from "@karsa/shared";
import { and, asc, count, desc, eq, gte, inArray, lte } from "drizzle-orm";
import {
  can,
  getSettings,
  isStaff,
  loadUser,
  loadUsers,
  OWNER,
  requirePermission,
  requireStaff,
  usersWith,
  type Ctx,
  type User,
} from "../context.ts";
import type { Db } from "../db.ts";
import { AppError, forbidden, notFound, parse } from "../lib/errors.ts";
import { publish } from "../lib/events.ts";
import { holidays, leaveQuotas, leaves, leaveTypes, users } from "../schema.ts";
import { toPerson } from "./accounts.ts";
import { attachmentsByLeave } from "./attachments.ts";
import { peopleOnLeave, requireTracked, trackedPeople } from "./attendance.ts";
import { notify } from "./feed.ts";

type LeaveRow = typeof leaves.$inferSelect;
type LeaveTypeRow = typeof leaveTypes.$inferSelect;
type WorkdayCounter = (start: string, end: string) => number;

const LINK = "/absensi?tab=pengajuan";
const MAX_BACKDATE_DAYS = 30;
const MAX_HOLIDAY_DAYS = 31;
const MAX_AWAY_DAYS = 92;

/** Rincian izin orang lain hanya untuk yang mengurus absensi atau memutuskan izin. */
const seesTeam = (user: User) => can(user, "attendance.view") || can(user, "leaves.decide");

const touching = (from: string, to: string) => and(lte(leaves.startDate, to), gte(leaves.endDate, from));
const yearStart = (year: number) => `${year}-01-01`;
const yearEnd = (year: number) => `${year}-12-31`;
const yearOf = (date: string) => Number(date.slice(0, 4));

/** Menghitung hari kerja di sebuah rentang: akhir pekan dan hari libur tidak dihitung. */
export async function workdayCounter(db: Db, from: string, to: string): Promise<WorkdayCounter> {
  const [rules, off] = await Promise.all([
    getSettings(db),
    db.select().from(holidays).where(and(gte(holidays.date, from), lte(holidays.date, to))),
  ]);
  const closed = new Set(off.map((h) => h.date));
  return (start, end) => {
    let n = 0;
    for (let day = start; day <= end; day = addDays(day, 1)) if (isWorkday(day, rules) && !closed.has(day)) n++;
    return n;
  };
}

/** Pengajuan yang melewati tahun baru memotong jatah tiap tahun sebanyak harinya di tahun itu. */
function daysInYear(workdays: WorkdayCounter, leave: { startDate: string; endDate: string }, year: number): number {
  const [first, last] = [yearStart(year), yearEnd(year)];
  return workdays(leave.startDate > first ? leave.startDate : first, leave.endDate < last ? leave.endDate : last);
}

async function toLeaves(ctx: Ctx, rows: { leave: LeaveRow; typeName: string }[]): Promise<Leave[]> {
  if (!rows.length) return [];
  const starts = rows.map((r) => r.leave.startDate).sort();
  const ends = rows.map((r) => r.leave.endDate).sort();
  const [workdays, files] = await Promise.all([
    workdayCounter(ctx.db, starts[0]!, ends.at(-1)!),
    attachmentsByLeave(ctx, rows.map((r) => r.leave.id)),
  ]);
  return rows.map(({ leave: l, typeName }) => ({
    id: l.id,
    userId: l.userId,
    leaveTypeId: l.leaveTypeId,
    typeName,
    type: l.type,
    days: workdays(l.startDate, l.endDate),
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

const toLeaveKind = ({ position: _, ...t }: LeaveTypeRow): LeaveKind => t;

export async function listLeaveTypes(ctx: Ctx): Promise<LeaveKind[]> {
  requireStaff(ctx);
  return (await ctx.db.select().from(leaveTypes).orderBy(asc(leaveTypes.position), asc(leaveTypes.name))).map(toLeaveKind);
}

/** Semua jenis, dikunci dulu, supaya dua perubahan bersamaan tidak membuat nama kembar atau mematikan semuanya. */
async function lockTypes(tx: Db): Promise<LeaveTypeRow[]> {
  await tx.select({ id: leaveTypes.id }).from(leaveTypes).orderBy(asc(leaveTypes.id)).for("update");
  return tx.select().from(leaveTypes);
}

function checkTypeName(types: LeaveTypeRow[], name: string, exceptId?: string): void {
  if (types.some((t) => t.id !== exceptId && t.name.toLowerCase() === name.toLowerCase()))
    throw new AppError(409, "Jenis izin dengan nama itu sudah ada");
}

function checkOtherActive(types: LeaveTypeRow[], id: string): void {
  if (!types.some((t) => t.id !== id && t.active)) throw new AppError(409, "Minimal harus ada satu jenis izin yang aktif");
}

export async function createLeaveType(ctx: Ctx, input: unknown): Promise<LeaveKind> {
  requirePermission(ctx, "attendance.settings");
  const data = parse(leaveTypeInput, input);
  const created = await ctx.db.transaction(async (tx) => {
    const types = await lockTypes(tx);
    checkTypeName(types, data.name);
    const position = Math.max(-1, ...types.map((t) => t.position)) + 1;
    const [row] = await tx.insert(leaveTypes).values({ ...data, position }).returning();
    return row!;
  });
  publish({ type: "attendance" });
  return toLeaveKind(created);
}

export async function updateLeaveType(ctx: Ctx, id: string, input: unknown): Promise<LeaveKind> {
  requirePermission(ctx, "attendance.settings");
  const data = parse(updateLeaveTypeInput, input);
  const updated = await ctx.db.transaction(async (tx) => {
    const types = await lockTypes(tx);
    const type = types.find((t) => t.id === id);
    if (!type) throw notFound("Jenis izin");
    if (data.name) checkTypeName(types, data.name, id);
    if (data.active === false) checkOtherActive(types, id);
    if (!Object.keys(data).length) return type;
    const [row] = await tx.update(leaveTypes).set(data).where(eq(leaveTypes.id, id)).returning();
    return row!;
  });
  publish({ type: "attendance" });
  return toLeaveKind(updated);
}

export async function deleteLeaveType(ctx: Ctx, id: string): Promise<void> {
  requirePermission(ctx, "attendance.settings");
  await ctx.db.transaction(async (tx) => {
    const types = await lockTypes(tx);
    if (!types.some((t) => t.id === id)) throw notFound("Jenis izin");
    const [used] = await tx.select({ n: count() }).from(leaves).where(eq(leaves.leaveTypeId, id));
    if (used?.n) throw new AppError(409, `Sudah dipakai di ${used.n} pengajuan. Matikan saja supaya tidak bisa dipilih lagi.`);
    checkOtherActive(types, id);
    await tx.delete(leaveQuotas).where(eq(leaveQuotas.leaveTypeId, id));
    await tx.delete(leaveTypes).where(eq(leaveTypes.id, id));
  });
  publish({ type: "attendance" });
}

async function balancesOf(db: Db, year: number, userIds: string[]): Promise<Map<string, LeaveBalance[]>> {
  const [first, last] = [yearStart(year), yearEnd(year)];
  const [types, special, rows, workdays] = await Promise.all([
    db.select().from(leaveTypes).orderBy(asc(leaveTypes.position), asc(leaveTypes.name)),
    db.select().from(leaveQuotas).where(and(eq(leaveQuotas.year, year), inArray(leaveQuotas.userId, userIds))),
    db
      .select()
      .from(leaves)
      .where(and(inArray(leaves.userId, userIds), inArray(leaves.status, ["approved", "pending"]), touching(first, last))),
    workdayCounter(db, first, last),
  ]);
  const balance = (userId: string, type: LeaveTypeRow): LeaveBalance => {
    const own = rows.filter((l) => l.userId === userId && l.leaveTypeId === type.id);
    const days = (status: LeaveRow["status"]) =>
      own.filter((l) => l.status === status).reduce((sum, l) => sum + daysInYear(workdays, l, year), 0);
    return {
      leaveTypeId: type.id,
      name: type.name,
      year,
      quota: special.find((q) => q.userId === userId && q.leaveTypeId === type.id)?.days ?? type.yearlyQuota,
      used: days("approved"),
      pending: days("pending"),
    };
  };
  const shown = (userId: string) =>
    types.map((type) => ({ type, row: balance(userId, type) })).filter(({ type, row }) => type.active || row.used || row.pending);
  return new Map(userIds.map((id) => [id, shown(id).map(({ row }) => row)]));
}

export async function myBalances(ctx: Ctx, year: number): Promise<LeaveBalance[]> {
  requireTracked(ctx);
  return (await balancesOf(ctx.db, year, [ctx.user.id])).get(ctx.user.id)!;
}

export async function teamBalances(ctx: Ctx, year: number): Promise<TeamBalances> {
  // Yang mengatur jatah perlu melihat jatah siapa yang diaturnya.
  if (!seesTeam(ctx.user) && !can(ctx.user, "attendance.settings")) throw forbidden("Peranmu tidak punya akses untuk ini");
  const [current, away, everyone] = await Promise.all([
    trackedPeople(ctx.db),
    peopleOnLeave(ctx.db, yearStart(year), yearEnd(year)),
    loadUsers(ctx.db),
  ]);
  // Yang sudah keluar tetap ada di tahun dia masih mengambil izin.
  const people = everyone.filter((u) => away.has(u.id) || current.some((c) => c.id === u.id));
  const balances = await balancesOf(ctx.db, year, people.map((p) => p.id));
  return { year, rows: people.map((p) => ({ person: toPerson(p), balances: balances.get(p.id)! })) };
}

export async function setQuota(ctx: Ctx, input: unknown): Promise<void> {
  requirePermission(ctx, "attendance.settings");
  const { days, ...key } = parse(leaveQuotaInput, input);
  const user = await loadUser(ctx.db, key.userId);
  if (!user || !isStaff(user)) throw notFound("Anggota");
  await ctx.db.transaction(async (tx) => {
    const [type] = await tx.select().from(leaveTypes).where(eq(leaveTypes.id, key.leaveTypeId)).for("share");
    if (!type) throw notFound("Jenis izin");
    if (days === null)
      await tx
        .delete(leaveQuotas)
        .where(
          and(eq(leaveQuotas.userId, key.userId), eq(leaveQuotas.leaveTypeId, key.leaveTypeId), eq(leaveQuotas.year, key.year)),
        );
    else
      await tx
        .insert(leaveQuotas)
        .values({ ...key, days })
        .onConflictDoUpdate({ target: [leaveQuotas.userId, leaveQuotas.leaveTypeId, leaveQuotas.year], set: { days } });
  });
  publish({ type: "attendance" });
}

/** Antrekan perubahan izin satu orang, supaya dua permintaan bersamaan tidak sama-sama merasa jatahnya masih cukup. */
async function lockPerson(tx: Db, userId: string): Promise<void> {
  await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for("no key update");
}

/** `counted`: pengajuan lain yang sudah memakan jatah. Pengajuan yang sedang diperiksa (`id`) tidak dihitung dua kali. */
async function checkQuota(
  tx: Db,
  type: LeaveTypeRow,
  leave: Pick<LeaveRow, "userId" | "startDate" | "endDate"> & { id?: string },
  counted: LeaveRow["status"][],
): Promise<void> {
  const years = [...new Set([yearOf(leave.startDate), yearOf(leave.endDate)])];
  const [first, last] = [yearStart(years[0]!), yearEnd(years.at(-1)!)];
  const [workdays, special, rows] = await Promise.all([
    workdayCounter(tx, first, last),
    tx
      .select()
      .from(leaveQuotas)
      .where(and(eq(leaveQuotas.userId, leave.userId), eq(leaveQuotas.leaveTypeId, type.id), inArray(leaveQuotas.year, years))),
    tx
      .select()
      .from(leaves)
      .where(
        and(
          eq(leaves.userId, leave.userId),
          eq(leaves.leaveTypeId, type.id),
          inArray(leaves.status, counted),
          touching(first, last),
        ),
      ),
  ]);
  for (const year of years) {
    const quota = special.find((q) => q.year === year)?.days ?? type.yearlyQuota;
    const needed = daysInYear(workdays, leave, year);
    if (quota === null || !needed) continue;
    const taken = rows.filter((l) => l.id !== leave.id).reduce((sum, l) => sum + daysInYear(workdays, l, year), 0);
    const left = Math.max(0, quota - taken);
    if (needed > left)
      throw new AppError(
        409,
        `Sisa jatah ${type.name.toLowerCase()} ${year} tinggal ${left} hari, sedangkan ini butuh ${needed} hari`,
      );
  }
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

/** Ajukan izin sendiri, atau catatkan untuk orang yang mengabari lewat jalur lain. */
export async function requestLeave(ctx: Ctx, input: unknown): Promise<Leave> {
  const { userId = ctx.user.id, ...data } = parse(leaveInput, input);
  const forOther = userId !== ctx.user.id;
  if (forOther) {
    requirePermission(ctx, "leaves.decide");
    if (!(await trackedPeople(ctx.db)).some((p) => p.id === userId)) throw notFound("Anggota");
  } else requireTracked(ctx);
  const today = localDate(ctx.now, (await getSettings(ctx.db)).timezone);
  if (addDays(data.startDate, 92) < data.endDate) throw new AppError(400, "Maksimal 3 bulan sekali pengajuan");
  if (data.startDate < addDays(today, -MAX_BACKDATE_DAYS))
    throw new AppError(400, `Tanggal mulainya sudah lewat lebih dari ${MAX_BACKDATE_DAYS} hari`);
  // Yang dicatatkan oleh pemutusnya sudah pasti disetujui. Pemilik tidak punya atasan yang bisa menyetujui.
  const approved = forOther || ctx.user.role === OWNER;

  const created = await ctx.db.transaction(async (tx) => {
    await lockPerson(tx, userId);
    const [type] = await tx.select().from(leaveTypes).where(eq(leaveTypes.id, data.leaveTypeId)).for("share");
    if (!type?.active) throw new AppError(400, "Jenis izin itu sudah tidak dipakai");
    const [clash] = await tx
      .select({ id: leaves.id })
      .from(leaves)
      .where(
        and(
          eq(leaves.userId, userId),
          inArray(leaves.status, ["pending", "approved"]),
          touching(data.startDate, data.endDate),
        ),
      )
      .limit(1);
    if (clash) throw new AppError(409, "Sudah ada pengajuan di tanggal itu");
    const workdays = await workdayCounter(tx, data.startDate, data.endDate);
    if (!workdays(data.startDate, data.endDate)) throw new AppError(400, "Semua tanggal itu hari libur");
    await checkQuota(tx, type, { ...data, userId }, ["pending", "approved"]);
    const [row] = await tx
      .insert(leaves)
      .values({
        ...data,
        type: type.kind,
        userId,
        status: approved ? "approved" : "pending",
        decidedBy: approved ? ctx.user.id : null,
        createdAt: ctx.now,
      })
      .returning();
    return { leave: row!, typeName: type.name };
  });

  const what = `${created.typeName.toLowerCase()} ${readableRange(data.startDate, data.endDate)}`;
  if (forOther) await notify(ctx, [userId], { text: `mencatat izin untukmu: ${what}`, link: LINK });
  else if (!approved) await notify(ctx, await deciders(ctx.db), { text: `mengajukan ${what}`, link: LINK });
  publish({ type: "attendance" });
  return (await toLeaves(ctx, [created]))[0]!;
}

const deciders = async (db: Db) => (await usersWith(db, "leaves.decide")).map((u) => u.id);

async function findLeave(db: Db, id: string) {
  const [found] = await db
    .select({ leave: leaves, type: leaveTypes })
    .from(leaves)
    .innerJoin(leaveTypes, eq(leaveTypes.id, leaves.leaveTypeId))
    .where(eq(leaves.id, id));
  return found;
}

export async function decideLeave(ctx: Ctx, id: string, input: unknown): Promise<void> {
  requirePermission(ctx, "leaves.decide");
  const { approve, note } = parse(decideLeaveInput, input);
  const found = await findLeave(ctx.db, id);
  if (!found) throw notFound("Pengajuan");
  const { leave, type } = found;
  if (leave.userId === ctx.user.id && ctx.user.role !== OWNER) throw forbidden("Pengajuanmu sendiri harus diputuskan orang lain");
  await ctx.db.transaction(async (tx) => {
    await lockPerson(tx, leave.userId);
    const changed = await tx
      .update(leaves)
      .set({ status: approve ? "approved" : "rejected", decidedBy: ctx.user.id, decisionNote: note })
      .where(and(eq(leaves.id, id), eq(leaves.status, "pending")))
      .returning({ id: leaves.id });
    if (!changed.length) throw new AppError(409, "Pengajuan ini sudah diputuskan");
    // Jatahnya bisa berkurang sejak diajukan. Yang masih menunggu tidak dihitung, supaya dua pengajuan tidak saling mengunci.
    if (approve) await checkQuota(tx, type, leave, ["approved"]);
  });
  const what = `${type.name.toLowerCase()} kamu ${readableRange(leave.startDate, leave.endDate)}`;
  await notify(ctx, [leave.userId], {
    text: `${approve ? "menyetujui" : "menolak"} ${what}${note ? `: ${note}` : ""}`,
    link: LINK,
  });
  publish({ type: "attendance" });
}

/** `ownOnly` = tolak izin orang lain, walaupun peminta berhak memutuskannya. */
export async function cancelLeave(ctx: Ctx, id: string, { ownOnly = false } = {}): Promise<void> {
  requireStaff(ctx);
  const found = await findLeave(ctx.db, id);
  const own = found?.leave.userId === ctx.user.id;
  if (!own && ownOnly) throw notFound("Pengajuan");
  // Untuk izinnya sendiri, yang berhak memutuskan pun mengikuti aturan pengaju. Hanya pemilik yang tidak punya atasan.
  const decider = can(ctx.user, "leaves.decide") && (!own || ctx.user.role === OWNER);
  if (!found || (!own && !decider)) throw notFound("Pengajuan");
  const { leave, type } = found;
  if (!decider && leave.status !== "pending") {
    if (leave.status === "rejected") throw new AppError(409, "Pengajuan ini sudah ditolak");
    if (leave.startDate <= localDate(ctx.now, (await getSettings(ctx.db)).timezone))
      throw new AppError(409, "Izin yang sudah mulai hanya bisa dibatalkan oleh yang menyetujui");
  }
  // Statusnya ikut dicocokkan: pengajuan bisa saja baru diputuskan orang lain.
  const gone = await ctx.db
    .delete(leaves)
    .where(and(eq(leaves.id, id), eq(leaves.status, leave.status)))
    .returning({ id: leaves.id });
  if (!gone.length) throw new AppError(409, "Pengajuan ini baru saja berubah. Coba lagi.");
  const what = `${type.name.toLowerCase()} ${readableRange(leave.startDate, leave.endDate)}`;
  if (leave.userId !== ctx.user.id) await notify(ctx, [leave.userId], { text: `membatalkan izinmu: ${what}`, link: LINK });
  else if (leave.status === "approved")
    await notify(ctx, await deciders(ctx.db), { text: `membatalkan ${what} yang sudah disetujui`, link: LINK });
  publish({ type: "attendance" });
}

/** Siapa yang tidak masuk. Orang lain cukup tahu orangnya tidak ada; bahwa dia sakit atau baru mengajukan itu urusannya. */
export async function listAway(ctx: Ctx, input: unknown): Promise<AwayDay[]> {
  requireStaff(ctx);
  const { from, to } = parse(rangeQuery, input);
  if (diffDays(from, to) >= MAX_AWAY_DAYS) throw new AppError(400, `Maksimal ${MAX_AWAY_DAYS} hari sekali lihat`);
  const people = await trackedPeople(ctx.db);
  const rows = await ctx.db
    .select()
    .from(leaves)
    .where(
      and(
        inArray(leaves.userId, people.map((p) => p.id)),
        inArray(leaves.status, ["approved", "pending"]),
        touching(from, to),
      ),
    )
    .orderBy(asc(leaves.startDate), asc(leaves.createdAt));
  const full = (l: LeaveRow) => l.userId === ctx.user.id || seesTeam(ctx.user);
  return rows
    .filter((l) => full(l) || l.status === "approved")
    .map((l) => ({
      userId: l.userId,
      startDate: l.startDate,
      endDate: l.endDate,
      type: l.type === "sakit" && !full(l) ? "izin" : l.type,
      pending: l.status === "pending",
    }));
}

export async function listHolidays(ctx: Ctx): Promise<Holiday[]> {
  requireStaff(ctx);
  return ctx.db.select().from(holidays).orderBy(asc(holidays.date));
}

export async function addHoliday(ctx: Ctx, input: unknown): Promise<void> {
  requirePermission(ctx, "attendance.settings");
  const { date, endDate = date, name } = parse(holidayInput, input);
  const length = diffDays(date, endDate) + 1;
  if (length > MAX_HOLIDAY_DAYS) throw new AppError(400, `Maksimal ${MAX_HOLIDAY_DAYS} hari sekali tambah`);
  await ctx.db
    .insert(holidays)
    .values(Array.from({ length }, (_, i) => ({ date: addDays(date, i), name })))
    .onConflictDoUpdate({ target: holidays.date, set: { name } });
  publish({ type: "attendance" });
}

/** Tanggal yang sudah ada dibiarkan, karena mungkin namanya sudah disesuaikan sendiri. */
export async function addNationalHolidays(ctx: Ctx, input: unknown): Promise<{ added: number }> {
  requirePermission(ctx, "attendance.settings");
  const { year, joint } = parse(nationalHolidaysInput, input);
  const official = NATIONAL_HOLIDAYS[year];
  if (!official) throw new AppError(404, "Daftar resmi tahun itu belum ada di aplikasi");
  const added = await ctx.db
    .insert(holidays)
    .values(official.filter((h) => joint || !h.joint).map(({ date, name }) => ({ date, name })))
    .onConflictDoNothing()
    .returning({ date: holidays.date });
  publish({ type: "attendance" });
  return { added: added.length };
}

export async function deleteHoliday(ctx: Ctx, date: string): Promise<void> {
  requirePermission(ctx, "attendance.settings");
  if (!isDate(date)) throw notFound("Hari libur");
  await ctx.db.delete(holidays).where(eq(holidays.date, date));
  publish({ type: "attendance" });
}
