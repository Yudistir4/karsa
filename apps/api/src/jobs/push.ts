import { addDays, localDate, localTime, toClock, toMinutes } from "@karsa/shared";
import { and, between, eq, inArray, isNull, lte, or } from "drizzle-orm";
import { isStaff, loadUsers, projectScope } from "../context.ts";
import type { Db } from "../db.ts";
import type { PushMessage } from "../lib/push.ts";
import { columns, projects, settings, taskAssignees, tasks, users, workBlocks } from "../schema.ts";
import { peopleOnLeave } from "../services/attendance.ts";
import { activeDevices, pushTo, type Device } from "../services/push.ts";
import type { JobOptions } from "./index.ts";
import { once } from "./once.ts";
import { CATCH_UP_MIN, DUE_AT } from "./reminders.ts";

/** Sesi diingatkan segini menit sebelum mulai. */
const LEAD_MIN = 5;
const DUE_TTL = 4 * 3600;
const MAX_TITLE = 60;
const clip = (title: string) => (title.length > MAX_TITLE ? `${title.slice(0, MAX_TITLE - 1).trimEnd()}…` : title);
const taskLink = (task: { id: string; projectId: string }) => `/proyek/${task.projectId}?tugas=${task.id}`;

interface Receiver {
  id: string;
  devices: Device[];
  /** null = semua proyek. */
  scope: Set<string> | null;
}

/** Pengingat ke perangkat yang menyalakannya: sesi yang sebentar lagi mulai, dan tenggat hari ini di pagi hari. */
export async function sendReminders({ db, now, push }: JobOptions): Promise<void> {
  const devices = push ? await activeDevices(db, now) : [];
  const [config] = await db.select().from(settings);
  if (!push || !config || !devices.length) return;
  const today = localDate(now, config.timezone);
  const minute = toMinutes(localTime(now, config.timezone));

  const ids = [...new Set(devices.map((d) => d.userId))];
  const away = await peopleOnLeave(db, today, today);
  const receivers: Receiver[] = [];
  for (const user of await loadUsers(db, and(eq(users.active, true), inArray(users.id, ids))))
    if (isStaff(user) && !away.has(user.id))
      receivers.push({ id: user.id, devices: devices.filter((d) => d.userId === user.id), scope: await projectScope(db, user) });
  if (!receivers.length) return;
  const send = (to: Receiver, message: PushMessage, ttl: number) => pushTo(db, push, to.devices, message, ttl);

  for (const { block, task } of await startingSoon(db, today, minute)) {
    const to = receivers.find((r) => r.id === block.userId);
    if (!to || (to.scope && !to.scope.has(task.projectId))) continue;
    const left = block.startMin - minute + (block.date === today ? 0 : 1440);
    const message = {
      title: `${clip(task.title)} ${left ? `mulai ${left} menit lagi` : "mulai sekarang"}`,
      body: `${toClock(block.startMin)}–${toClock(block.endMin)}`,
      link: taskLink(task),
      tag: `sesi-${block.id}`,
    };
    // Jamnya ikut jadi penanda, jadi sesi yang dipindah diingatkan lagi di jam barunya.
    await once(db, now, `sesi:${block.id}:${block.date}:${block.startMin}`, () => send(to, message, Math.max(left, 1) * 60));
  }

  if (minute < DUE_AT || minute > DUE_AT + CATCH_UP_MIN) return;
  await once(db, now, `tenggat-perangkat:${today}`, async () => {
    const due = await dueOn(db, today);
    for (const to of receivers) {
      const mine = due.filter((t) => t.people.has(to.id) && (!to.scope || to.scope.has(t.projectId)));
      const message = dueMessage(mine);
      if (message) await send(to, { ...message, tag: `tenggat-${today}` }, DUE_TTL);
    }
  });
}

const open = and(eq(projects.archived, false), or(isNull(tasks.columnId), eq(columns.isDone, false)));
const taskFields = { id: tasks.id, title: tasks.title, projectId: tasks.projectId, projectName: projects.name };
type TaskInfo = { id: string; title: string; projectId: string; projectName: string };

const startingSoon = (db: Db, today: string, minute: number) =>
  db
    .select({ block: workBlocks, task: taskFields })
    .from(workBlocks)
    .innerJoin(tasks, eq(tasks.id, workBlocks.taskId))
    .innerJoin(projects, eq(projects.id, tasks.projectId))
    .leftJoin(columns, eq(columns.id, tasks.columnId))
    .where(
      and(
        open,
        or(
          and(eq(workBlocks.date, today), between(workBlocks.startMin, minute, minute + LEAD_MIN)),
          // Menjelang tengah malam, sesi yang dekat sudah bertanggal besok.
          and(eq(workBlocks.date, addDays(today, 1)), lte(workBlocks.startMin, minute + LEAD_MIN - 1440)),
        ),
      ),
    );

/** Tugas yang tenggatnya hari itu beserta orangnya: yang ditugasi, dan yang menjadwalkan jam untuk mengerjakannya. */
async function dueOn(db: Db, date: string): Promise<(TaskInfo & { people: Set<string> })[]> {
  const rows = await db
    .select(taskFields)
    .from(tasks)
    .innerJoin(projects, eq(projects.id, tasks.projectId))
    .leftJoin(columns, eq(columns.id, tasks.columnId))
    .where(and(open, eq(tasks.dueDate, date)))
    .orderBy(tasks.createdAt);
  const ids = rows.map((t) => t.id);
  if (!ids.length) return [];
  const [assigned, planned] = await Promise.all([
    db.select({ taskId: taskAssignees.taskId, userId: taskAssignees.userId }).from(taskAssignees).where(inArray(taskAssignees.taskId, ids)),
    db.selectDistinct({ taskId: workBlocks.taskId, userId: workBlocks.userId }).from(workBlocks).where(inArray(workBlocks.taskId, ids)),
  ]);
  const links = [...assigned, ...planned];
  return rows.map((t) => ({ ...t, people: new Set(links.filter((l) => l.taskId === t.id).map((l) => l.userId)) }));
}

function dueMessage(due: TaskInfo[]): Omit<PushMessage, "tag"> | null {
  const [first, second, ...rest] = due;
  if (!first) return null;
  if (!second) return { title: `${clip(first.title)} tenggatnya hari ini`, body: first.projectName, link: taskLink(first) };
  const names = rest.length ? `${clip(first.title)}, ${clip(second.title)}, dan ${rest.length} lainnya` : `${clip(first.title)} dan ${clip(second.title)}`;
  return { title: `${due.length} tugas tenggatnya hari ini`, body: names, link: "/tugas-saya" };
}
