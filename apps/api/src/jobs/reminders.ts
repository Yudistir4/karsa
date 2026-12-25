import { localDate, localTime, toMinutes, weekday } from "@karsa/shared";
import { and, eq, gte, inArray, isNull, lte, or } from "drizzle-orm";
import { isStaff, loadUsers, projectScope } from "../context.ts";
import type { Db } from "../db.ts";
import { attendance, columns, holidays, jobRuns, leaves, projects, settings, taskAssignees, tasks, users } from "../schema.ts";
import { trackedPeople } from "../services/attendance.ts";
import { notifySystem, pruneNotifications } from "../services/feed.ts";
import type { JobOptions } from "./index.ts";

const DUE_AT = toMinutes("08:00");
/** Yang belum absen diingatkan segini lama setelah batas terlambatnya lewat. */
const ATTENDANCE_DELAY_MIN = 15;
/** Kalau server sempat mati, pengingatnya masih menyusul selama ini. Setelah itu sudah tidak berguna. */
const CATCH_UP_MIN = 180;

export async function remind({ db, now }: JobOptions): Promise<void> {
  const [config] = await db.select().from(settings);
  if (!config) return;
  const today = localDate(now, config.timezone);
  await once(db, now, `rapikan-kabar:${today}`, () => pruneNotifications(db, now));

  const minute = toMinutes(localTime(now, config.timezone));
  const isTime = (at: number) => minute >= at && minute <= at + CATCH_UP_MIN;
  const dueNow = config.remindDue && isTime(DUE_AT);
  const attendanceNow =
    config.remindAttendance && isTime(toMinutes(config.workStart) + config.lateToleranceMin + ATTENDANCE_DELAY_MIN);
  if ((!dueNow && !attendanceNow) || !config.workDays.includes(weekday(today))) return;
  if ((await db.select().from(holidays).where(eq(holidays.date, today))).length) return;

  if (dueNow) await once(db, now, `pengingat-tenggat:${today}`, () => remindDue(db, now, today));
  if (attendanceNow) await once(db, now, `pengingat-absen:${today}`, () => remindAttendance(db, now, today));
}

/** Sekali saja untuk setiap `key`, walau ada dua server. Kalau gagal, penandanya dilepas supaya dicoba lagi semenit kemudian. */
async function once(db: Db, now: Date, key: string, work: () => Promise<void>): Promise<void> {
  const claimed = await db.insert(jobRuns).values({ key, ranAt: now }).onConflictDoNothing().returning({ key: jobRuns.key });
  if (!claimed.length) return;
  try {
    await work();
  } catch (err) {
    await db.delete(jobRuns).where(eq(jobRuns.key, key));
    throw err;
  }
}

function dueText(due: number, late: number): string {
  if (!late) return `${due} tugasmu jatuh tempo hari ini`;
  if (!due) return `${late} tugasmu sudah lewat tenggat`;
  return `${due} tugasmu jatuh tempo hari ini dan ${late} sudah lewat`;
}

async function remindDue(db: Db, now: Date, today: string): Promise<void> {
  const rows = await db
    .select({ userId: taskAssignees.userId, projectId: tasks.projectId, dueDate: tasks.dueDate })
    .from(taskAssignees)
    .innerJoin(tasks, eq(tasks.id, taskAssignees.taskId))
    .innerJoin(projects, eq(projects.id, tasks.projectId))
    .leftJoin(columns, eq(columns.id, tasks.columnId))
    .where(and(eq(projects.archived, false), lte(tasks.dueDate, today), or(isNull(tasks.columnId), eq(columns.isDone, false))));
  const texts = new Map<string, string>();
  for (const user of (await loadUsers(db, eq(users.active, true))).filter(isStaff)) {
    const own = rows.filter((r) => r.userId === user.id);
    if (!own.length) continue;
    const scope = await projectScope(db, user);
    const open = own.filter((r) => !scope || scope.has(r.projectId));
    const due = open.filter((r) => r.dueDate === today).length;
    if (open.length) texts.set(user.id, dueText(due, open.length - due));
  }
  await notifySystem(db, now, texts.keys(), (userId) => ({ text: texts.get(userId)!, link: "/tugas-saya" }));
}

async function remindAttendance(db: Db, now: Date, today: string): Promise<void> {
  const ids = (await trackedPeople(db)).map((u) => u.id);
  if (!ids.length) return;
  const [present, away] = await Promise.all([
    db.select({ id: attendance.userId }).from(attendance).where(and(eq(attendance.date, today), inArray(attendance.userId, ids))),
    db
      .select({ id: leaves.userId })
      .from(leaves)
      .where(and(eq(leaves.status, "approved"), lte(leaves.startDate, today), gte(leaves.endDate, today))),
  ]);
  const excused = new Set([...present, ...away].map((r) => r.id));
  await notifySystem(db, now, ids.filter((id) => !excused.has(id)), { text: "Kamu belum absen hari ini", link: "/absensi" });
}
