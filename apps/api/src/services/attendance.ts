import {
  addDays,
  checkInInput,
  checkOutInput,
  correctionInput,
  dayStatus,
  distanceMeters,
  isWorkday,
  lateMinutes,
  localDate,
  localTime,
  readableDate,
  monthDays,
  monthStatuses,
  recap,
  workedMinutes,
  zonedToDate,
  type Attendance,
  type AttendanceMonth,
  type AttendanceToday,
  type DayStatus,
  type LeaveType,
  type TeamDay,
  type TeamRecap,
} from "@karsa/shared";
import { and, desc, eq, gte, inArray, isNull, lte } from "drizzle-orm";
import {
  getSettings,
  isStaff,
  loadUser,
  loadUsers,
  OWNER,
  requirePermission,
  requireStaff,
  type Ctx,
  type SettingsRow,
  type User,
} from "../context.ts";
import type { Db } from "../db.ts";
import { AppError, forbidden, notFound, parse } from "../lib/errors.ts";
import { publish } from "../lib/events.ts";
import { attendance, holidays, leaves, users } from "../schema.ts";
import { readSettings, toPerson } from "./accounts.ts";
import { notify } from "./feed.ts";
import { stopTimer } from "./time.ts";

type Row = typeof attendance.$inferSelect;

/** Kerja yang dimulai kemarin masih bisa ditutup selama belum lewat batas ini (untuk yang pulang lewat tengah malam). */
const OPEN_SHIFT_MS = 16 * 3_600_000;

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

/** Keterlambatan tidak ditampilkan di hari yang tidak dihitung terlambat, misalnya izinnya disetujui belakangan. */
const recordFor = (r: Row, status: DayStatus): Attendance =>
  status === "terlambat" ? toAttendance(r) : { ...toAttendance(r), lateMinutes: 0 };

export function requireTracked(ctx: Ctx): void {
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

/** Hari libur dan hari izin yang disetujui tidak punya jam masuk, jadi yang tetap datang tidak bisa terlambat. */
async function canBeLate(db: Db, settings: SettingsRow, userId: string, date: string): Promise<boolean> {
  if (!isWorkday(date, settings)) return false;
  const [holiday, leave] = await Promise.all([isHoliday(db, date), approvedLeave(db, userId, date)]);
  return !holiday && !leave;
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
  const status = dayStatus({
    date,
    today: date,
    since: localDate(ctx.user.createdAt, settings.timezone),
    gaps: ctx.user.trackingGaps,
    rules: settings,
    record: record?.date === date ? record : null,
    leave,
    holiday,
  });
  return {
    date,
    status,
    // Catatan kemarin yang belum ditutup tampil apa adanya.
    record: record && (record.date === date ? recordFor(record, status) : toAttendance(record)),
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

  const mixed = settings.workPlace === "campuran";
  const mode = mixed ? data.mode : settings.workPlace === "kantor" ? "kantor" : "wfh";
  const distanceM = measure(settings, data);
  if (mode === "kantor" && settings.officeLat !== null) {
    if (distanceM === null)
      throw new AppError(400, `Lokasi belum terbaca. Izinkan lokasi di browser${mixed ? ", atau pilih WFH / Luar kantor" : ""}.`);
    // Ketelitian GPS diberi kelonggaran, tapi maksimal 100 m supaya tidak bisa dipakai mengakali jarak.
    if (distanceM - Math.min(data.accuracyM ?? 0, 100) > settings.officeRadiusM)
      throw new AppError(
        400,
        `Kamu ${distanceM} m dari kantor. ${mixed ? "Pilih WFH atau Luar kantor kalau memang tidak di kantor." : "Absen hanya bisa dilakukan di kantor."}`,
      );
  }

  const countLate = await canBeLate(ctx.db, settings, ctx.user.id, date);
  const [row] = await ctx.db
    .insert(attendance)
    .values({
      userId: ctx.user.id,
      date,
      mode,
      checkInAt: ctx.now,
      lateMin: countLate ? lateMinutes(ctx.now, settings) : 0,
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
  await stopTimer(ctx);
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
          gaps: user.trackingGaps,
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
  if (target !== ctx.user.id) requirePermission(ctx, "attendance.view");
  const user = await loadUser(ctx.db, target);
  if (!user) throw notFound("Anggota");
  const data = await monthData(ctx, monthValue, [target]);
  const { rows, input } = data.forUser(user);
  return {
    month: monthValue,
    userId: target,
    days: monthStatuses(input).map(({ date, status }) => {
      const row = rows.get(date);
      return { date, status, record: row ? recordFor(row, status) : null, holiday: data.holidayNames.get(date) ?? null };
    }),
    recap: recap(input),
  };
}

export async function trackedPeople(db: Db): Promise<User[]> {
  return (await loadUsers(db, and(eq(users.active, true), eq(users.tracked, true)))).filter(isStaff);
}

/** Yang ikut absensi sekarang, ditambah yang punya catatan di rentang itu walau sekarang sudah tidak ikut atau nonaktif. */
async function peopleBetween(db: Db, first: string, last: string): Promise<User[]> {
  const [current, everyone, records, away] = await Promise.all([
    trackedPeople(db),
    loadUsers(db),
    db
      .selectDistinct({ userId: attendance.userId })
      .from(attendance)
      .where(and(gte(attendance.date, first), lte(attendance.date, last))),
    peopleOnLeave(db, first, last),
  ]);
  const ids = new Set([...current.map((u) => u.id), ...records.map((r) => r.userId), ...away]);
  return everyone.filter((u) => ids.has(u.id));
}

/** Orang yang izinnya disetujui di rentang itu. */
export async function peopleOnLeave(db: Db, first: string, last: string): Promise<Set<string>> {
  const rows = await db
    .selectDistinct({ userId: leaves.userId })
    .from(leaves)
    .where(and(eq(leaves.status, "approved"), lte(leaves.startDate, last), gte(leaves.endDate, first)));
  return new Set(rows.map((r) => r.userId));
}

export async function teamDay(ctx: Ctx, dateValue?: string): Promise<TeamDay> {
  requirePermission(ctx, "attendance.view");
  const settings = await getSettings(ctx.db);
  const date = dateValue ?? localDate(ctx.now, settings.timezone);
  const people = await peopleBetween(ctx.db, date, date);
  if (!people.length) return { date, rows: [] };
  const data = await monthData(ctx, date.slice(0, 7), people.map((p) => p.id));
  return {
    date,
    rows: people.map((user) => {
      const { rows, input } = data.forUser(user);
      const row = rows.get(date) ?? null;
      const status = dayStatus({
        ...input,
        date,
        record: row,
        leave: input.leaves.get(date) ?? null,
        holiday: input.holidays.has(date),
      });
      return { person: toPerson(user), status, record: row && recordFor(row, status) };
    }),
  };
}

export async function teamRecap(ctx: Ctx, monthValue: string): Promise<TeamRecap> {
  requirePermission(ctx, "attendance.view");
  const days = monthDays(monthValue);
  const people = await peopleBetween(ctx.db, days[0]!, days.at(-1)!);
  if (!people.length) return { month: monthValue, rows: [] };
  const data = await monthData(ctx, monthValue, people.map((p) => p.id));
  return {
    month: monthValue,
    rows: people.map((user) => ({ person: toPerson(user), recap: recap(data.forUser(user).input) })),
  };
}

export function csvCell(value: string | number): string {
  let text = String(value);
  // Yang diawali = + - @ bisa dibaca Excel sebagai rumus, juga setelah koma (pemisah Excel berbahasa Inggris) dan baris baru.
  if (typeof value === "string") text = text.replace(/(^|[,\r\n])([\s"]*)(?=[=+\-@])/g, "$1$2'");
  return /[";\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export async function recapCsv(ctx: Ctx, monthValue: string): Promise<string> {
  const { rows } = await teamRecap(ctx, monthValue);
  const header = ["Nama", "Hadir", "Terlambat", "Izin", "Sakit", "Cuti", "Tanpa kabar", "Menit terlambat", "Jam kerja (desimal)", "Lupa absen pulang"];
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
  requirePermission(ctx, "attendance.edit");
  const data = parse(correctionInput, input);
  // Pemilik tidak punya atasan yang bisa memperbaikinya.
  if (data.userId === ctx.user.id && ctx.user.role !== OWNER) throw forbidden("Absensimu sendiri harus diperbaiki orang lain");
  const user = await loadUser(ctx.db, data.userId);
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

  const [before] = await ctx.db
    .select()
    .from(attendance)
    .where(and(eq(attendance.userId, data.userId), eq(attendance.date, data.date)));
  // Jam masuknya tidak diubah: keterlambatannya tetap memakai aturan yang berlaku hari itu.
  const sameStart = before && localTime(before.checkInAt, settings.timezone) === data.checkIn;
  const late = async () => ((await canBeLate(ctx.db, settings, data.userId, data.date)) ? lateMinutes(checkInAt, settings) : 0);
  const values = {
    mode: data.mode,
    checkInAt: sameStart ? before.checkInAt : checkInAt,
    checkOutAt,
    lateMin: sameStart ? before.lateMin : await late(),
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
