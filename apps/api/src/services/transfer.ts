import { transferTaskInput, type TaskTransferred } from "@karsa/shared";
import { and, asc, eq, gt, inArray, isNull } from "drizzle-orm";
import { isStaff, loadUsers, projectScope, requireEditableProject, requireStaff, type Ctx } from "../context.ts";
import type { Db } from "../db.ts";
import { AppError, parse } from "../lib/errors.ts";
import { publish } from "../lib/events.ts";
import {
  activities,
  attachments,
  columns,
  comments,
  invites,
  notifications,
  roles,
  taskAssignees,
  taskOrigins,
  tasks,
  type OriginState,
} from "../schema.ts";
import { logActivity } from "./feed.ts";
import { assignableIds, bottomPosition, findEditableTask, lockProject, takeNumbers } from "./tasks.ts";

type TaskRow = typeof tasks.$inferSelect;
type ColumnRow = typeof columns.$inferSelect;

/** Kolom yang artinya paling dekat dengan kolom lamanya. Backlog tetap di backlog. */
function matchingLane(old: ColumnRow | undefined, lanes: ColumnRow[]): string | null {
  if (!old) return null;
  const alike = lanes.filter((c) => c.isDone === old.isDone);
  const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
  const found = alike.find((c) => same(c.name, old.name)) ?? alike.find((c) => c.icon === old.icon) ?? alike[0] ?? lanes[0];
  return found?.id ?? null;
}

/**
 * Klien kedua proyeknya tidak sama. Dilihat dari dua arah, karena proyek tujuan yang belum punya klien bisa mendapat
 * klien baru nanti, dan tidak ada lagi yang ingat percakapan siapa yang ikut di dalamnya. Yang masih diundang ikut dihitung.
 */
async function clientsDiffer(tx: Db, now: Date, from: string, to: string): Promise<boolean> {
  for (const person of (await loadUsers(tx)).filter((u) => !isStaff(u))) {
    const scope = await projectScope(tx, person);
    if (scope && scope.has(to) !== scope.has(from)) return true;
  }
  const invited = await tx
    .select({ ids: invites.projectIds })
    .from(invites)
    .innerJoin(roles, eq(roles.id, invites.role))
    .where(and(eq(roles.external, true), gt(invites.expiresAt, now)));
  return invited.some(({ ids }) => ids.includes(to) !== ids.includes(from));
}

/**
 * Pindahkan tugas beserta subtugas dan semua isinya ke proyek lain. Dengan `back`, dikembalikan persis seperti
 * sebelum dipindah, termasuk nomor, urutan, dan orangnya.
 */
export async function transferTask(ctx: Ctx, taskId: string, input: unknown): Promise<TaskTransferred> {
  requireStaff(ctx);
  const { projectId, columnId, back } = parse(transferTaskInput, input);
  const { project: from } = await findEditableTask(ctx, taskId);
  const to = await requireEditableProject(ctx, projectId);
  if (from.id === to.id) throw new AppError(400, "Tugas ini sudah ada di proyek itu");

  const result = await ctx.db.transaction(async (tx) => {
    // Selalu dalam urutan yang sama, supaya dua pemindahan yang berlawanan arah tidak saling menunggu.
    for (const id of [from.id, to.id].sort()) await lockProject(tx, id);
    const [task] = await tx.select().from(tasks).where(and(eq(tasks.id, taskId), eq(tasks.projectId, from.id))).for("update");
    if (!task) throw new AppError(409, "Tugas ini baru saja dihapus atau dipindah orang lain");
    const children = await tx.select().from(tasks).where(eq(tasks.parentId, taskId)).orderBy(asc(tasks.id)).for("update");
    const moving = [task, ...children.sort((a, b) => a.number - b.number)];
    const ids = moving.map((t) => t.id);

    const allLanes = await tx.select().from(columns).where(inArray(columns.projectId, [from.id, to.id])).orderBy(asc(columns.position));
    const lanes = allLanes.filter((c) => c.projectId === to.id);
    if (columnId && !lanes.some((c) => c.id === columnId)) throw new AppError(400, "Kolom itu tidak ada di proyek tujuan");
    const known = await tx.select().from(taskOrigins).where(and(eq(taskOrigins.projectId, to.id), inArray(taskOrigins.taskId, ids)));
    const before = new Map(known.map((o) => [o.taskId, o]));

    const released = await releasePeople(tx, to.id, ids);
    const hidden = (await clientsDiffer(tx, ctx.now, from.id, to.id)) ? await hideFromClients(tx, ids) : { comments: [], files: [] };
    const mine = <T extends { taskId: string | null }>(rows: T[], id: string) => rows.filter((r) => r.taskId === id);
    const stateOf = (t: TaskRow): OriginState => ({
      columnId: t.columnId,
      parentId: t.parentId,
      position: t.position,
      assigneeIds: mine(released, t.id).map((r) => r.userId),
      commentIds: mine(hidden.comments, t.id).map((r) => r.id),
      fileIds: mine(hidden.files, t.id).map((r) => r.id),
    });

    const fresh = moving.filter((t) => !before.has(t.id));
    let next = fresh.length ? await takeNumbers(tx, to.id, fresh.length) : 0;
    const codes: string[] = [];
    for (const t of moving) {
      const origin = before.get(t.id);
      const state = back ? origin?.state : undefined;
      const kept = state && (state.columnId === null || lanes.some((c) => c.id === state.columnId));
      const lane = kept
        ? state.columnId
        : t.id === taskId && columnId !== undefined
          ? columnId
          : matchingLane(allLanes.find((c) => c.id === t.columnId), lanes);
      const number = origin?.number ?? next++;
      codes.push(`${to.key}-${number}`);
      await tx
        .update(tasks)
        .set({
          projectId: to.id,
          number,
          columnId: lane,
          position: kept ? state.position : await bottomPosition(tx, to.id, lane),
          // Subtugas yang dipindah sendirian berdiri sendiri, karena tugas utamanya tertinggal.
          ...(t.id === taskId && { parentId: children.length ? null : await parentIn(tx, to.id, state?.parentId) }),
          updatedAt: ctx.now,
        })
        .where(eq(tasks.id, t.id));
      if (state) await bringBack(tx, to.id, t.id, state);
    }
    await tx.delete(taskOrigins).where(and(eq(taskOrigins.projectId, to.id), inArray(taskOrigins.taskId, ids)));
    await tx.insert(taskOrigins).values(moving.map((t) => ({ projectId: from.id, number: t.number, taskId: t.id, state: stateOf(t) })));
    await tx.update(activities).set({ projectId: to.id }).where(inArray(activities.taskId, ids));
    await tx.update(notifications).set({ projectId: to.id }).where(inArray(notifications.taskId, ids));
    // Nama proyeknya tidak ditulis, karena yang membaca riwayatnya belum tentu boleh membuka keduanya.
    await logActivity(tx, ctx, { projectId: from.id, text: `memindahkan tugas ${from.key}-${task.number} ${task.title} ke proyek lain` });
    await logActivity(tx, ctx, { projectId: to.id, taskId, text: "memindahkan tugas ini dari proyek lain" });
    return {
      code: codes[0]!,
      released: [...new Set(released.map((r) => r.userId))],
      hidden: hidden.comments.length + hidden.files.length,
    };
  });

  for (const id of [from.id, to.id]) publish({ type: "project", projectId: id });
  return { id: taskId, projectId: to.id, ...result };
}

/** Yang tidak bisa membuka proyek tujuan dilepas dari tugasnya. */
async function releasePeople(tx: Db, projectId: string, ids: string[]) {
  const allowed = await assignableIds(tx, projectId);
  const rows = await tx.select().from(taskAssignees).where(inArray(taskAssignees.taskId, ids));
  const out = rows.filter((r) => !allowed.includes(r.userId));
  for (const { taskId, userId } of out)
    await tx.delete(taskAssignees).where(and(eq(taskAssignees.taskId, taskId), eq(taskAssignees.userId, userId)));
  return out;
}

/** Percakapan dengan klien yang satu tidak boleh terbaca klien yang lain. */
async function hideFromClients(tx: Db, ids: string[]) {
  const hide = { visibleToClient: false };
  return {
    comments: await tx
      .update(comments)
      .set(hide)
      .where(and(inArray(comments.taskId, ids), eq(comments.visibleToClient, true)))
      .returning({ id: comments.id, taskId: comments.taskId }),
    files: await tx
      .update(attachments)
      .set(hide)
      .where(and(inArray(attachments.taskId, ids), eq(attachments.visibleToClient, true)))
      .returning({ id: attachments.id, taskId: attachments.taskId }),
  };
}

async function parentIn(tx: Db, projectId: string, parentId: string | null | undefined): Promise<string | null> {
  if (!parentId) return null;
  const [parent] = await tx
    .select({ id: tasks.id })
    .from(tasks)
    .where(and(eq(tasks.id, parentId), eq(tasks.projectId, projectId), isNull(tasks.parentId)))
    .for("key share");
  return parent?.id ?? null;
}

async function bringBack(tx: Db, projectId: string, taskId: string, { assigneeIds, commentIds, fileIds }: OriginState): Promise<void> {
  if (assigneeIds.length) {
    const allowed = await assignableIds(tx, projectId);
    const again = assigneeIds.filter((id) => allowed.includes(id));
    if (again.length) await tx.insert(taskAssignees).values(again.map((userId) => ({ taskId, userId }))).onConflictDoNothing();
  }
  const show = { visibleToClient: true };
  if (commentIds.length) await tx.update(comments).set(show).where(and(eq(comments.taskId, taskId), inArray(comments.id, commentIds)));
  if (fileIds.length) await tx.update(attachments).set(show).where(and(eq(attachments.taskId, taskId), inArray(attachments.id, fileIds)));
}
