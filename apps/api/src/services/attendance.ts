import {
  addDays,
  checkInInput,
  checkOutInput,
  correctionInput,
  dayStatus,
  decideLeaveInput,
  distanceMeters,
  holidayInput,
  lateMinutes,
  leaveInput,
  localDate,
  readableDate,
  readableRange,
  monthDays,
  monthStatuses,
  recap,
  weekday,
  workedMinutes,
  zonedToDate,
  type Attendance,
  type AttendanceMonth,
  type AttendanceToday,
  type Leave,
  type LeaveType,
  type TeamDay,
  type TeamRecap,
} from "@karsa/shared";
import { and, asc, desc, eq, gte, inArray, isNull, lte } from "drizzle-orm";
import {
  activeAdmins,
  getSettings,
  isAdmin,
  isStaff,
  requireAdmin,
  requireStaff,
  type Ctx,
  type SettingsRow,
  type User,
} from "../context.ts";
import type { Db } from "../db.ts";
import { AppError, forbidden, notFound, parse } from "../lib/errors.ts";
import { publish } from "../lib/events.ts";
import { attendance, holidays, leaves, users } from "../schema.ts";
import { readSettings } from "./accounts.ts";
import { notify } from "./feed.ts";

type Row = typeof attendance.$inferSelect;
type LeaveRow = typeof leaves.$inferSelect;

/** Kerja yang dimulai kemarin masih bisa ditutup selama belum lewat batas ini (untuk yang pulang lewat tengah malam). */
const OPEN_SHIFT_MS = 16 * 3_600_000;

const LEAVE_NAMES: Record<LeaveType, string> = { izin: "izin", sakit: "sakit", cuti: "cuti" };

const toAttendance = (r: Row): Attendance => ({
  id: r.id,
  userId: r.userId,
  date: r.date,
  mode: r.mode,
  checkInAt: r.checkInAt.toISOString(),
  checkOutAt: r.checkOutAt?.toISOString() ?? null,
  lateMinutes: r.lateMin,
  workedMinutes: workedMinutes(r),
  distanceM: r.distanceM,
  hasLocation: r.inLat !== null,
  note: r.note,
  corrected: r.correctedBy !== null,
});

const toLeave = (l: LeaveRow): Leave => ({
  id: l.id,
  userId: l.userId,
  type: l.type,
  startDate: l.startDate,
  endDate: l.endDate,
  reason: l.reason,
  status: l.status,
  decidedBy: l.decidedBy,
  createdAt: l.createdAt.toISOString(),
});

function requireTracked(ctx: Ctx): void {
  requireStaff(ctx);
  if (!ctx.user.tracked) throw forbidden("Akunmu tidak ikut absensi");
}

async function currentRecord(ctx: Ctx, today: string): Promise<Row | null> {
  const rows = await ctx.db
    .select()
    .from(attendance)
    .where(and(eq(attendance.userId, ctx.user.id), inArray(attendance.date, [today, addDays(today, -1)])))
    .orderBy(desc(attendance.date));
  const now = rows.find((r) => r.date === today);
  if (now) return now;
  const open = rows.find((r) => !r.checkOutAt && ctx.now.getTime() - r.checkInAt.getTime() < OPEN_SHIFT_MS);
  return open ?? null;
}

async function isHoliday(db: Db, date: string): Promise<boolean> {
  return (await db.select().from(holidays).where(eq(holidays.date, date))).length > 0;
}

async function approvedLeave(db: Db, userId: string, date: string): Promise<LeaveType | null> {
  const [row] = await db
    .select()
    .from(leaves)
    .where(
      and(eq(leaves.userId, userId), eq(leaves.status, "approved"), lte(leaves.startDate, date), gte(leaves.endDate, date)),
    );
  return row?.type ?? null;
}

export async function today(ctx: Ctx): Promise<AttendanceToday> {
  requireStaff(ctx);
  const settings = await getSettings(ctx.db);
  const date = localDate(ctx.now, settings.timezone);
  const [record, holiday, leave] = await Promise.all([
    currentRecord(ctx, date),
    isHoliday(ctx.db, date),
    approvedLeave(ctx.db, ctx.user.id, date),
  ]);
  return {
    date,
    status: dayStatus({
      date,
      today: date,
      since: localDate(ctx.user.createdAt, settings.timezone),
      rules: settings,
      record: record?.date === date ? record : null,
      leave,
      holiday,
    }),
    record: record ? toAttendance(record) : null,
    settings: await readSettings(ctx),
  };
}

function measure(settings: SettingsRow, point: { lat?: number | undefined; lng?: number | undefined }): number | null {
  if (settings.officeLat === null || settings.officeLng === null || point.lat === undefined || point.lng === undefined)
    return null;
  return distanceMeters({ lat: settings.officeLat, lng: settings.officeLng }, { lat: point.lat, lng: point.lng });
}

export async function checkIn(ctx: Ctx, input: unknown): Promise<Attendance> {
  requireTracked(ctx);
  const data = parse(checkInInput, input);
  const settings = await getSettings(ctx.db);
  const date = localDate(ctx.now, settings.timezone);
  const current = await currentRecord(ctx, date);
  if (current?.date === date) throw new AppError(409, "Kamu sudah absen masuk hari ini");
  if (current) throw new AppError(409, "Absen pulang dulu untuk kerja yang dimulai kemarin");

  const distanceM = measure(settings, data);
  if (data.mode === "kantor" && settings.officeLat !== null) {
    if (distanceM === null)
      throw new AppError(400, "Lokasi belum terbaca. Izinkan lokasi di browser, atau pilih WFH / Luar kantor.");
    // Ketelitian GPS diberi kelonggaran, tapi maksimal 100 m supaya tidak bisa dipakai mengakali jarak.
    if (distanceM - Math.min(data.accuracyM ?? 0, 100) > settings.officeRadiusM)
      throw new AppError(400, `Kamu ${distanceM} m dari kantor. Pilih WFH atau Luar kantor kalau memang tidak di kantor.`);
  }

  const workday = settings.workDays.includes(weekday(date)) && !(await isHoliday(ctx.db, date));
  const [row] = await ctx.db
    .insert(attendance)
    .values({
      userId: ctx.user.id,
      date,
      mode: data.mode,
      checkInAt: ctx.now,
      lateMin: workday ? lateMinutes(ctx.now, settings) : 0,
      inLat: data.lat ?? null,
      inLng: data.lng ?? null,
      distanceM,
      note: data.note,
    })
    .onConflictDoNothing()
    .returning();
  if (!row) throw new AppError(409, "Kamu sudah absen masuk hari ini");
  publish({ type: "attendance" });
  return toAttendance(row);
}

export async function checkOut(ctx: Ctx, input: unknown): Promise<Attendance> {
  requireTracked(ctx);
  const data = parse(checkOutInput, input);
  const settings = await getSettings(ctx.db);
  const current = await currentRecord(ctx, localDate(ctx.now, settings.timezone));
  if (!current) throw new AppError(409, "Kamu belum absen masuk");
  if (current.checkOutAt) throw new AppError(409, "Kamu sudah absen pulang");
  const [row] = await ctx.db
    .update(attendance)
    .set({
      checkOutAt: ctx.now,
      outLat: data.lat ?? null,
      outLng: data.lng ?? null,
      ...(data.note ? { note: current.note ? `${current.note} · ${data.note}` : data.note } : {}),
    })
    .where(and(eq(attendance.id, current.id), isNull(attendance.checkOutAt)))
    .returning();
  if (!row) throw new AppError(409, "Kamu sudah absen pulang");
  publish({ type: "attendance" });
  return toAttendance(row);
}

/** Semua bahan hitungan satu bulan, untuk beberapa orang sekaligus. */
async function monthData(ctx: Ctx, month: string, userIds: string[]) {
  const settings = await getSettings(ctx.db);
  const days = monthDays(month);
  const [first, last] = [days[0]!, days.at(-1)!];
  const [records, leaveRows, holidayRows] = await Promise.all([
    ctx.db
      .select()
      .from(attendance)
      .where(and(inArray(attendance.userId, userIds), gte(attendance.date, first), lte(attendance.date, last))),
    ctx.db
      .select()
      .from(leaves)
      .where(
        and(
          inArray(leaves.userId, userIds),
          eq(leaves.status, "approved"),
          lte(leaves.startDate, last),
          gte(leaves.endDate, first),
        ),
      ),
    ctx.db.select().from(holidays).where(and(gte(holidays.date, first), lte(holidays.date, last))),
  ]);
  const holidayNames = new Map(holidayRows.map((h) => [h.date, h.name]));

  return {
    holidayNames,
    forUser(user: User) {
      const rows = new Map(records.filter((r) => r.userId === user.id).map((r) => [r.date, r]));
      const leaveByDate = new Map<string, LeaveType>();
      for (const leave of leaveRows.filter((l) => l.userId === user.id))
        for (const day of days) if (day >= leave.startDate && day <= leave.endDate) leaveByDate.set(day, leave.type);
      return {
        rows,
        input: {
          month,
          today: localDate(ctx.now, settings.timezone),
          since: localDate(user.createdAt, settings.timezone),
          rules: settings,
          records: rows,
          leaves: leaveByDate,
          holidays: new Set(holidayNames.keys()),
        },
      };
    },
  };
}

export async function month(ctx: Ctx, monthValue: string, userId?: string): Promise<AttendanceMonth> {
  requireStaff(ctx);
  const target = userId ?? ctx.user.id;
  if (target !== ctx.user.id) requireAdmin(ctx);
  const [user] = await ctx.db.select().from(users).where(eq(users.id, target));
  if (!user) throw notFound("Anggota");
  const data = await monthData(ctx, monthValue, [target]);
  const { rows, input } = data.forUser(user);
  return {
    month: monthValue,
    userId: target,
    days: monthStatuses(input).map(({ date, status }) => {
      const row = rows.get(date);
      return { date, status, record: row ? toAttendance(row) : null, holiday: data.holidayNames.get(date) ?? null };
    }),
    recap: recap(input),
  };
}

async function trackedPeople(db: Db): Promise<User[]> {
  const rows = await db
    .select()
    .from(users)
    .where(and(eq(users.active, true), eq(users.tracked, true)))
    .orderBy(asc(users.name));
  return rows.filter(isStaff);
}

const toPerson = ({ id, name, role, active }: User) => ({ id, name, role, active });

export async function teamDay(ctx: Ctx, dateValue?: string): Promise<TeamDay> {
  requireAdmin(ctx);
  const settings = await getSettings(ctx.db);
  const date = dateValue ?? localDate(ctx.now, settings.timezone);
  const people = await trackedPeople(ctx.db);
  if (!people.length) return { date, rows: [] };
  const data = await monthData(ctx, date.slice(0, 7), people.map((p) => p.id));
  return {
    date,
    rows: people.map((user) => {
      const { rows, input } = data.forUser(user);
      const row = rows.get(date) ?? null;
      return {
        person: toPerson(user),
        status: dayStatus({
          ...input,
          date,
          record: row,
          leave: input.leaves.get(date) ?? null,
          holiday: input.holidays.has(date),
        }),
        record: row ? toAttendance(row) : null,
      };
    }),
  };
}

export async function teamRecap(ctx: Ctx, monthValue: string): Promise<TeamRecap> {
  requireAdmin(ctx);
  const people = await trackedPeople(ctx.db);
  if (!people.length) return { month: monthValue, rows: [] };
  const data = await monthData(ctx, monthValue, people.map((p) => p.id));
  return {
    month: monthValue,
    rows: people.map((user) => ({ person: toPerson(user), recap: recap(data.forUser(user).input) })),
  };
}

function csvCell(value: string | number): string {
  let text = String(value);
  // Nama yang diawali = + - @ bisa dibaca Excel sebagai rumus.
  if (typeof value === "string" && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[";\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export async function recapCsv(ctx: Ctx, monthValue: string): Promise<string> {
  const { rows } = await teamRecap(ctx, monthValue);
  const header = ["Nama", "Hadir", "Terlambat", "Izin", "Sakit", "Cuti", "Tanpa kabar", "Menit terlambat", "Jam kerja", "Lupa absen pulang"];
  const body = rows.map(({ person, recap: r }) => [
    person.name,
    r.hadir,
    r.terlambat,
    r.izin,
    r.sakit,
    r.cuti,
    r.alpa,
    r.lateMinutes,
    (r.workedMinutes / 60).toFixed(1).replace(".", ","),
    r.noCheckout,
  ]);
  // Titik koma dan BOM supaya langsung rapi saat dibuka di Excel Indonesia.
  return `\uFEFF${[header, ...body].map((line) => line.map(csvCell).join(";")).join("\r\n")}\r\n`;
}

/** Perbaikan oleh admin: lupa absen, HP mati, dan sejenisnya. Alasannya wajib dan ikut tersimpan. */
export async function correct(ctx: Ctx, input: unknown): Promise<Attendance> {
  requireAdmin(ctx);
  const data = parse(correctionInput, input);
  const [user] = await ctx.db.select().from(users).where(eq(users.id, data.userId));
  if (!user || !isStaff(user)) throw notFound("Anggota");
  const settings = await getSettings(ctx.db);
  if (data.date > localDate(ctx.now, settings.timezone)) throw new AppError(400, "Tanggalnya belum terjadi");

  const checkInAt = zonedToDate(data.date, data.checkIn, settings.timezone);
  let checkOutAt: Date | null = null;
  if (data.checkOut) {
    // Jam pulang lebih kecil dari jam masuk berarti pulangnya sudah lewat tengah malam.
    const outDate = data.checkOut < data.checkIn ? addDays(data.date, 1) : data.date;
    checkOutAt = zonedToDate(outDate, data.checkOut, settings.timezone);
  }
  if (checkInAt > ctx.now || (checkOutAt && checkOutAt > ctx.now)) throw new AppError(400, "Jamnya belum terjadi");

  const workday = settings.workDays.includes(weekday(data.date)) && !(await isHoliday(ctx.db, data.date));
  const values = {
    mode: data.mode,
    checkInAt,
    checkOutAt,
    lateMin: workday ? lateMinutes(checkInAt, settings) : 0,
    note: data.note,
    correctedBy: ctx.user.id,
  };
  const [row] = await ctx.db
    .insert(attendance)
    .values({ userId: data.userId, date: data.date, ...values })
    .onConflictDoUpdate({ target: [attendance.userId, attendance.date], set: values })
    .returning();
  await notify(ctx, [data.userId], { text: `memperbaiki absensimu tanggal ${readableDate(data.date)}: ${data.note}`, link: "/absensi" });
  publish({ type: "attendance" });
  return toAttendance(row!);
}

/** Admin melihat semua pengajuan, anggota hanya miliknya. */
export async function listLeaves(ctx: Ctx): Promise<Leave[]> {
  requireStaff(ctx);
  const rows = await ctx.db
    .select()
    .from(leaves)
    .where(isAdmin(ctx.user) ? undefined : eq(leaves.userId, ctx.user.id))
    .orderBy(desc(leaves.createdAt))
    .limit(300);
  return rows.map(toLeave);
}

export async function requestLeave(ctx: Ctx, input: unknown): Promise<Leave> {
  requireTracked(ctx);
  const data = parse(leaveInput, input);
  if (addDays(data.startDate, 92) < data.endDate) throw new AppError(400, "Maksimal 3 bulan sekali pengajuan");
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
  const own = ctx.user.role === "owner";
  const [row] = await ctx.db
    .insert(leaves)
    .values({
      ...data,
      userId: ctx.user.id,
      status: own ? "approved" : "pending",
      decidedBy: own ? ctx.user.id : null,
      createdAt: ctx.now,
    })
    .returning();
  if (!own)
    await notify(
      ctx,
      (await activeAdmins(ctx.db)).map((u) => u.id),
      { text: `mengajukan ${LEAVE_NAMES[data.type]} ${readableRange(data.startDate, data.endDate)}`, link: "/absensi?tab=pengajuan" },
    );
  publish({ type: "attendance" });
  return toLeave(row!);
}

export async function decideLeave(ctx: Ctx, id: string, input: unknown): Promise<void> {
  requireAdmin(ctx);
  const { approve } = parse(decideLeaveInput, input);
  const [leave] = await ctx.db.select().from(leaves).where(eq(leaves.id, id));
  if (!leave) throw notFound("Pengajuan");
  if (leave.userId === ctx.user.id && ctx.user.role !== "owner")
    throw forbidden("Pengajuanmu sendiri harus diputuskan admin lain");
  const changed = await ctx.db
    .update(leaves)
    .set({ status: approve ? "approved" : "rejected", decidedBy: ctx.user.id })
    .where(and(eq(leaves.id, id), eq(leaves.status, "pending")))
    .returning({ id: leaves.id });
  if (!changed.length) throw new AppError(409, "Pengajuan ini sudah diputuskan");
  await notify(ctx, [leave.userId], {
    text: `${approve ? "menyetujui" : "menolak"} ${LEAVE_NAMES[leave.type]} kamu ${readableRange(leave.startDate, leave.endDate)}`,
    link: "/absensi?tab=pengajuan",
  });
  publish({ type: "attendance" });
}

export async function cancelLeave(ctx: Ctx, id: string): Promise<void> {
  requireStaff(ctx);
  const [leave] = await ctx.db.select().from(leaves).where(eq(leaves.id, id));
  if (!leave || (leave.userId !== ctx.user.id && !isAdmin(ctx.user))) throw notFound("Pengajuan");
  if (leave.status !== "pending" && !isAdmin(ctx.user))
    throw new AppError(409, "Sudah diputuskan. Minta admin untuk membatalkan.");
  await ctx.db.delete(leaves).where(eq(leaves.id, id));
  publish({ type: "attendance" });
}

export async function addHoliday(ctx: Ctx, input: unknown): Promise<void> {
  requireAdmin(ctx);
  const data = parse(holidayInput, input);
  await ctx.db.insert(holidays).values(data).onConflictDoUpdate({ target: holidays.date, set: { name: data.name } });
  publish({ type: "attendance" });
}

export async function deleteHoliday(ctx: Ctx, date: string): Promise<void> {
  requireAdmin(ctx);
  await ctx.db.delete(holidays).where(eq(holidays.date, date));
  publish({ type: "attendance" });
}
