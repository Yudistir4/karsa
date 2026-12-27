import type { Activity, Notification } from "@karsa/shared";
import { and, desc, eq, inArray, isNull, lt, or, type SQL } from "drizzle-orm";
import { isStaff, projectScope, type Ctx } from "../context.ts";
import type { Db } from "../db.ts";
import { safeError } from "../lib/errors.ts";
import { publish } from "../lib/events.ts";
import { activities, notifications, projects, tasks } from "../schema.ts";

export async function logActivity(
  db: Db,
  ctx: Ctx,
  entry: { projectId: string; taskId?: string | null; text: string },
): Promise<void> {
  await db.insert(activities).values({ ...entry, userId: ctx.user.id, createdAt: ctx.now });
}

/** Riwayat bisa menyebut kode tugas dari proyek lain. Yang proyeknya tidak boleh dibuka pembacanya disamarkan. */
async function hideOtherCodes(ctx: Ctx): Promise<(text: string) => string> {
  const scope = await projectScope(ctx.db, ctx.user);
  if (!scope) return (text) => text;
  const rows = await ctx.db.select({ id: projects.id, key: projects.key }).from(projects);
  const closed = new Set(rows.filter((p) => !scope.has(p.id)).map((p) => p.key));
  return (text) => text.replace(/\b([A-Z][A-Z0-9]{1,5})-\d+\b/g, (code, key: string) => (closed.has(key) ? "tugas di proyek lain" : code));
}

export async function loadActivities(ctx: Ctx, where: SQL | undefined, limit: number): Promise<Activity[]> {
  const rows = await ctx.db
    .select({ activity: activities, number: tasks.number, title: tasks.title, key: projects.key })
    .from(activities)
    .innerJoin(projects, eq(projects.id, activities.projectId))
    .leftJoin(tasks, eq(tasks.id, activities.taskId))
    .where(where)
    .orderBy(desc(activities.createdAt))
    .limit(limit);
  const masked = await hideOtherCodes(ctx);
  return rows.map(({ activity: a, number, title, key }) => ({
    id: a.id,
    userId: a.userId,
    taskId: a.taskId,
    projectId: a.projectId,
    text: masked(a.text),
    taskCode: number === null ? null : `${key}-${number}`,
    taskTitle: title,
    createdAt: a.createdAt.toISOString(),
  }));
}

export async function recentActivities(ctx: Ctx): Promise<Activity[]> {
  // Riwayat memuat kegiatan internal tim, jadi klien tidak menerimanya.
  if (!isStaff(ctx.user)) return [];
  const scope = await projectScope(ctx.db, ctx.user);
  if (scope && !scope.size) return [];
  // Dilebihkan, karena yang beruntun di satu tugas nanti digabung jadi satu baris.
  return loadActivities(ctx, scope ? inArray(activities.projectId, [...scope]) : undefined, 80);
}

export interface Notice {
  text: string;
  taskId?: string;
  projectId?: string;
  link?: string;
}

/** Kabar yang gagal dibuat, misalnya karena tugasnya baru saja dihapus, tidak membatalkan perubahan yang sudah tersimpan. */
export const quietly = (send: () => Promise<void>): Promise<void> =>
  send().catch((err: unknown) => console.error("Kabar gagal dibuat:", safeError(err)));

/** Kirim ke kotak masuk. Pelakunya sendiri tidak ikut diberi tahu. Panggil setelah transaksinya selesai. */
export async function notify(ctx: Ctx, userIds: Iterable<string>, notice: Notice): Promise<void> {
  const targets = [...new Set(userIds)].filter((id) => id !== ctx.user.id);
  if (!targets.length) return;
  await quietly(async () => {
    await ctx.db
      .insert(notifications)
      .values(targets.map((userId) => ({ ...notice, userId, actorId: ctx.user.id, createdAt: ctx.now })));
    for (const userId of targets) publish({ type: "inbox", userId });
  });
}

/** Kabar dari aplikasinya sendiri, tanpa pelaku. Isinya boleh berbeda untuk tiap orang. */
export async function notifySystem(
  db: Db,
  now: Date,
  userIds: Iterable<string>,
  notice: Notice | ((userId: string) => Notice),
): Promise<void> {
  const targets = [...new Set(userIds)];
  if (!targets.length) return;
  await db
    .insert(notifications)
    .values(targets.map((userId) => ({ ...(typeof notice === "function" ? notice(userId) : notice), userId, createdAt: now })));
  for (const userId of targets) publish({ type: "inbox", userId });
}

const KEEP_DAYS = 180;
export async function pruneNotifications(db: Db, now: Date): Promise<void> {
  await db.delete(notifications).where(lt(notifications.createdAt, new Date(now.getTime() - KEEP_DAYS * 86_400_000)));
}

export async function listNotifications(ctx: Ctx): Promise<Notification[]> {
  // Kabar dari proyek yang sudah tidak boleh dibuka ikut hilang.
  const scope = await projectScope(ctx.db, ctx.user);
  const rows = await ctx.db
    .select()
    .from(notifications)
    .where(
      and(
        eq(notifications.userId, ctx.user.id),
        scope ? or(isNull(notifications.projectId), inArray(notifications.projectId, [...scope])) : undefined,
      ),
    )
    .orderBy(desc(notifications.createdAt))
    .limit(100);
  return rows.map((n) => ({
    id: n.id,
    text: n.text,
    actorId: n.actorId,
    projectId: n.projectId,
    taskId: n.taskId,
    link: n.link,
    read: n.readAt !== null,
    createdAt: n.createdAt.toISOString(),
  }));
}

/** Tanpa id = tandai semua. */
export async function markRead(ctx: Ctx, id?: string): Promise<void> {
  await ctx.db
    .update(notifications)
    .set({ readAt: ctx.now })
    .where(
      and(eq(notifications.userId, ctx.user.id), isNull(notifications.readAt), id ? eq(notifications.id, id) : undefined),
    );
  publish({ type: "inbox", userId: ctx.user.id });
}
