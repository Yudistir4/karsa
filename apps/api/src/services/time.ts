import {
  diffDays,
  formatDuration,
  localDate,
  readableDate,
  timeEntryInput,
  timerInput,
  updateTimeEntryInput,
  type TimeEntry,
  type TimeReport,
  type timeReportQuery,
} from "@karsa/shared";
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lte, ne, sql, type SQL } from "drizzle-orm";
import type { z } from "zod";
import {
  can,
  getSettings,
  loadUser,
  loadUsers,
  projectScope,
  requirePermission,
  requireProject,
  requireStaff,
  type Ctx,
} from "../context.ts";
import type { Db } from "../db.ts";
import { AppError, forbidden, notFound, parse } from "../lib/errors.ts";
import { publish } from "../lib/events.ts";
import { projects, tasks, timeEntries, users } from "../schema.ts";
import { csvCell } from "./attendance.ts";
import { findTask } from "./tasks.ts";

const DAY_MINUTES = 1440;
const MAX_RANGE_DAYS = 366;
const MAX_ENTRIES = 2000;
const ENTRY = "Catatan waktu";
const ARCHIVED = "Proyek ini sudah diarsipkan, jadi waktunya tidak bisa diubah";

/** Yang terbaru di atas. */
const entryRows = (db: Db, where: SQL | undefined) =>
  db
    .select({ entry: timeEntries, task: { id: tasks.id, number: tasks.number, title: tasks.title }, project: projects })
    .from(timeEntries)
    .innerJoin(tasks, eq(tasks.id, timeEntries.taskId))
    .innerJoin(projects, eq(projects.id, tasks.projectId))
    .where(where)
    .orderBy(desc(timeEntries.date), desc(timeEntries.createdAt));
type EntryRow = Awaited<ReturnType<typeof entryRows>>[number];

const toEntry = ({ entry, task, project }: EntryRow): TimeEntry => ({
  id: entry.id,
  taskId: task.id,
  taskCode: `${project.key}-${task.number}`,
  taskTitle: task.title,
  projectId: project.id,
  projectName: project.name,
  projectColor: project.color,
  userId: entry.userId,
  date: entry.date,
  minutes: entry.minutes,
  startedAt: entry.startedAt?.toISOString() ?? null,
  note: entry.note,
});

/**
 * Perubahan waktu milik satu orang antre di baris orangnya, supaya klik dobel, dua perangkat, atau pekerjaan
 * terjadwal tidak saling mendahului dan batas 24 jam sehari tidak kebobolan.
 */
export const inTurn = <T>(db: Db, userId: string, run: (tx: Db) => Promise<T>): Promise<T> =>
  db.transaction(async (tx) => {
    await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for("no key update");
    return run(tx);
  });

export async function runningOf(db: Db, userId: string): Promise<TimeEntry | null> {
  const [row] = await entryRows(db, and(eq(timeEntries.userId, userId), isNull(timeEntries.minutes)));
  return row ? toEntry(row) : null;
}

async function loggedOn(db: Db, userId: string, date: string, exceptId?: string): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`coalesce(sum(${timeEntries.minutes}), 0)::int` })
    .from(timeEntries)
    .where(
      and(eq(timeEntries.userId, userId), eq(timeEntries.date, date), exceptId ? ne(timeEntries.id, exceptId) : undefined),
    );
  return row!.n;
}

/** Tutup penghitung dan simpan waktunya sampai `until`. Kurang dari semenit dibuang, dan hasilnya null. */
export async function finishTimer(tx: Db, running: TimeEntry, until: Date): Promise<TimeEntry | null> {
  const elapsed = (until.getTime() - Date.parse(running.startedAt!)) / 60_000;
  // Menghentikan harus selalu berhasil, jadi yang melewati 24 jam sehari dipotong, bukan ditolak.
  const minutes = Math.min(Math.round(elapsed), DAY_MINUTES - (await loggedOn(tx, running.userId, running.date)));
  if (elapsed < 1 || minutes < 1) {
    await tx.delete(timeEntries).where(eq(timeEntries.id, running.id));
    return null;
  }
  await tx.update(timeEntries).set({ minutes }).where(eq(timeEntries.id, running.id));
  return { ...running, minutes };
}

async function requireLoggableTask(ctx: Ctx, taskId: string): Promise<void> {
  const { project } = await findTask(ctx, taskId);
  if (project.archived) throw new AppError(409, ARCHIVED);
}

/** Tugasnya bisa saja sudah dipindah ke proyek yang tidak boleh dibuka. Penghitungnya tetap terlihat, isinya tidak. */
async function withoutClosed(ctx: Ctx, entry: TimeEntry | null): Promise<TimeEntry | null> {
  const scope = entry && (await projectScope(ctx.db, ctx.user));
  if (!entry || !scope || scope.has(entry.projectId)) return entry;
  return { ...entry, taskCode: "", taskTitle: "Tugas yang sudah tidak bisa kamu buka", projectId: "", projectName: "", projectColor: "gray" };
}

export async function runningTimer(ctx: Ctx): Promise<TimeEntry | null> {
  requireStaff(ctx);
  return withoutClosed(ctx, await runningOf(ctx.db, ctx.user.id));
}

export async function startTimer(ctx: Ctx, input: unknown): Promise<TimeEntry> {
  requireStaff(ctx);
  const { taskId } = parse(timerInput, input);
  await requireLoggableTask(ctx, taskId);
  const { timezone } = await getSettings(ctx.db);
  const userId = ctx.user.id;
  const { running, stopped } = await inTurn(ctx.db, userId, async (tx) => {
    const before = await runningOf(tx, userId);
    if (before?.taskId === taskId) return { running: before, stopped: null };
    const stopped = before && (await finishTimer(tx, before, ctx.now));
    await tx
      .insert(timeEntries)
      .values({ taskId, userId, date: localDate(ctx.now, timezone), startedAt: ctx.now, createdAt: ctx.now });
    return { running: (await runningOf(tx, userId))!, stopped };
  });
  publish({ type: "timer", userId });
  if (stopped) publish({ type: "project", projectId: stopped.projectId });
  return running;
}

/** Hentikan penghitung yang sedang jalan milik orang ini, kalau ada. Dipanggil juga saat absen pulang. */
export async function stopTimer(ctx: Ctx): Promise<TimeEntry | null> {
  requireStaff(ctx);
  const { running, stopped } = await inTurn(ctx.db, ctx.user.id, async (tx) => {
    const running = await runningOf(tx, ctx.user.id);
    return { running, stopped: running && (await finishTimer(tx, running, ctx.now)) };
  });
  if (running) publish({ type: "timer", userId: ctx.user.id });
  if (stopped) publish({ type: "project", projectId: stopped.projectId });
  return withoutClosed(ctx, stopped);
}

export async function taskTime(ctx: Ctx, taskId: string): Promise<TimeEntry[]> {
  requireStaff(ctx);
  await findTask(ctx, taskId);
  return (await entryRows(ctx.db, eq(timeEntries.taskId, taskId))).map(toEntry);
}

async function checkDate(ctx: Ctx, date: string): Promise<void> {
  if (date > localDate(ctx.now, (await getSettings(ctx.db)).timezone)) throw new AppError(400, "Tanggalnya belum terjadi");
}

async function checkDailyMax(tx: Db, entry: { userId: string; date: string; minutes: number }, exceptId?: string): Promise<void> {
  const left = DAY_MINUTES - (await loggedOn(tx, entry.userId, entry.date, exceptId));
  if (entry.minutes <= left) return;
  const room = left > 0 ? `sisanya tinggal ${formatDuration(left)}` : "sudah penuh";
  throw new AppError(400, `Sehari paling banyak 24 jam. Untuk ${readableDate(entry.date)}, ${room}.`);
}

export async function logTime(ctx: Ctx, input: unknown): Promise<TimeEntry> {
  requireStaff(ctx);
  const data = parse(timeEntryInput, input);
  await requireLoggableTask(ctx, data.taskId);
  await checkDate(ctx, data.date);
  const values = { ...data, userId: ctx.user.id, createdAt: ctx.now };
  const saved = await inTurn(ctx.db, ctx.user.id, async (tx) => {
    await checkDailyMax(tx, values);
    const [row] = await tx.insert(timeEntries).values(values).returning({ id: timeEntries.id });
    return toEntry((await entryRows(tx, eq(timeEntries.id, row!.id)))[0]!);
  });
  publish({ type: "project", projectId: saved.projectId });
  return saved;
}

/** Catatan sendiri, atau catatan siapa pun kalau boleh mengatur waktu tim. */
async function findManagedEntry(ctx: Ctx, id: string): Promise<TimeEntry> {
  requireStaff(ctx);
  const [[row], scope] = await Promise.all([entryRows(ctx.db, eq(timeEntries.id, id)), projectScope(ctx.db, ctx.user)]);
  if (!row || (scope && !scope.has(row.project.id))) throw notFound(ENTRY);
  if (row.entry.userId !== ctx.user.id && !can(ctx.user, "time.team"))
    throw forbidden("Hanya pemilik catatan ini yang bisa mengubahnya");
  if (row.project.archived) throw new AppError(409, ARCHIVED);
  return toEntry(row);
}

export async function updateTime(ctx: Ctx, id: string, input: unknown): Promise<TimeEntry> {
  const { userId, projectId } = await findManagedEntry(ctx, id);
  const data = parse(updateTimeEntryInput, input);
  if (data.date) await checkDate(ctx, data.date);
  const saved = await inTurn(ctx.db, userId, async (tx) => {
    const [row] = await entryRows(tx, eq(timeEntries.id, id));
    if (!row) throw notFound(ENTRY);
    const { entry } = row;
    if (entry.minutes === null) throw new AppError(409, "Penghitungnya masih jalan. Hentikan dulu, baru ubah catatannya.");
    const next = {
      date: data.date ?? entry.date,
      minutes: data.minutes ?? entry.minutes,
      // Skema mengisi note yang tidak dikirim dengan "", jadi catatan lama harus dijaga di sini.
      note: "note" in (input as object) ? (data.note ?? "") : entry.note,
    };
    await checkDailyMax(tx, { userId, ...next }, id);
    await tx.update(timeEntries).set(next).where(eq(timeEntries.id, id));
    return toEntry({ ...row, entry: { ...entry, ...next } });
  });
  publish({ type: "project", projectId });
  return saved;
}

export async function deleteTime(ctx: Ctx, id: string): Promise<void> {
  const { userId, projectId } = await findManagedEntry(ctx, id);
  const [deleted] = await inTurn(ctx.db, userId, (tx) => tx.delete(timeEntries).where(eq(timeEntries.id, id)).returning());
  if (!deleted) throw notFound(ENTRY);
  publish(deleted.minutes === null ? { type: "timer", userId } : { type: "project", projectId });
}

type ReportQuery = z.output<typeof timeReportQuery>;

/** Catatan yang boleh dilihat peminta: miliknya sendiri, atau milik semua orang kalau boleh mengatur waktu tim. */
async function reportFilter(ctx: Ctx, query: ReportQuery): Promise<SQL | undefined> {
  requireStaff(ctx);
  if (diffDays(query.from, query.to) >= MAX_RANGE_DAYS)
    throw new AppError(400, `Rentang tanggalnya paling panjang ${MAX_RANGE_DAYS} hari`);
  let userId = query.userId;
  if (userId && userId !== ctx.user.id) {
    requirePermission(ctx, "time.team");
    if (!(await loadUser(ctx.db, userId))) throw notFound("Anggota");
  } else if (!can(ctx.user, "time.team")) userId = ctx.user.id;
  if (query.projectId) await requireProject(ctx, query.projectId);
  const scope = await projectScope(ctx.db, ctx.user);
  return and(
    isNotNull(timeEntries.minutes),
    gte(timeEntries.date, query.from),
    lte(timeEntries.date, query.to),
    userId ? eq(timeEntries.userId, userId) : undefined,
    query.projectId ? eq(tasks.projectId, query.projectId) : undefined,
    scope ? inArray(tasks.projectId, [...scope]) : undefined,
  );
}

export async function report(ctx: Ctx, query: ReportQuery): Promise<TimeReport> {
  const where = await reportFilter(ctx, query);
  const minutes = sql<number>`sum(${timeEntries.minutes})::int`;
  // Jumlahnya dihitung dari semua catatan, bukan hanya yang ikut dikirim di `entries`.
  const [byPerson, byProject, rows] = await Promise.all([
    ctx.db
      .select({ userId: timeEntries.userId, minutes })
      .from(timeEntries)
      .innerJoin(tasks, eq(tasks.id, timeEntries.taskId))
      .where(where)
      .groupBy(timeEntries.userId)
      .orderBy(desc(minutes), asc(timeEntries.userId)),
    ctx.db
      .select({ projectId: projects.id, name: projects.name, color: projects.color, minutes })
      .from(timeEntries)
      .innerJoin(tasks, eq(tasks.id, timeEntries.taskId))
      .innerJoin(projects, eq(projects.id, tasks.projectId))
      .where(where)
      .groupBy(projects.id)
      .orderBy(desc(minutes), asc(projects.name)),
    entryRows(ctx.db, where).limit(MAX_ENTRIES),
  ]);
  return {
    from: query.from,
    to: query.to,
    totalMinutes: byPerson.reduce((sum, p) => sum + p.minutes, 0),
    byPerson,
    byProject,
    entries: rows.map(toEntry),
  };
}

/** Semua catatan di rentang itu, tanpa batas jumlah. */
export async function reportCsv(ctx: Ctx, query: ReportQuery): Promise<string> {
  const where = await reportFilter(ctx, query);
  const [rows, people] = await Promise.all([entryRows(ctx.db, where), loadUsers(ctx.db)]);
  const names = new Map(people.map((p) => [p.id, p.name]));
  const header = ["Tanggal", "Nama", "Proyek", "Kode", "Tugas", "Catatan", "Menit", "Jam"];
  const body = rows.map(toEntry).map((e) => [
    e.date,
    names.get(e.userId) ?? "",
    e.projectName,
    e.taskCode,
    e.taskTitle,
    e.note,
    e.minutes ?? 0,
    ((e.minutes ?? 0) / 60).toFixed(2).replace(".", ","),
  ]);
  // Titik koma dan BOM supaya langsung rapi saat dibuka di Excel Indonesia.
  return `\uFEFF${[header, ...body].map((line) => line.map(csvCell).join(";")).join("\r\n")}\r\n`;
}
