import { linkInput, type TaskLink, type TaskLinkType } from "@karsa/shared";
import { and, asc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { isStaff, loadUsers, projectScope, requirePermission, type Ctx, type ProjectRow } from "../context.ts";
import { anyOf, type Db } from "../db.ts";
import { AppError, notFound, parse } from "../lib/errors.ts";
import { publish } from "../lib/events.ts";
import { columns, projects, taskAssignees, taskRelations, tasks, users } from "../schema.ts";
import { logActivity, notifySystem } from "./feed.ts";
import { findEditableTask, findTask } from "./tasks.ts";

type RelationType = typeof taskRelations.$inferSelect.type;
/** Satu sisi hubungan beserta proyeknya. */
interface Side {
  task: typeof tasks.$inferSelect;
  project: ProjectRow;
}

const codeOf = ({ task, project }: Side) => `${project.key}-${task.number}`;
/** Tugas di backlog juga belum selesai. */
const stillOpen = or(isNull(columns.id), eq(columns.isDone, false));

/** Dari `ids`, mana yang masih menunggu tugas lain yang belum selesai. */
export async function blockedTasks(db: Db, ids: string[]): Promise<Set<string>> {
  if (!ids.length) return new Set();
  const rows = await db
    .selectDistinct({ id: taskRelations.toId })
    .from(taskRelations)
    .innerJoin(tasks, eq(tasks.id, taskRelations.fromId))
    .leftJoin(columns, eq(columns.id, tasks.columnId))
    .where(and(eq(taskRelations.type, "blocks"), anyOf(taskRelations.toId, ids), stillOpen));
  return new Set(rows.map((r) => r.id));
}

export async function projectLinks(db: Db, projectId: string): Promise<{ from: string; to: string }[]> {
  const target = alias(tasks, "target");
  return db
    .select({ from: taskRelations.fromId, to: taskRelations.toId })
    .from(taskRelations)
    .innerJoin(tasks, eq(tasks.id, taskRelations.fromId))
    .innerJoin(target, eq(target.id, taskRelations.toId))
    .where(and(eq(taskRelations.type, "blocks"), eq(tasks.projectId, projectId), eq(target.projectId, projectId)));
}

/** Kaitan "menghalangi" yang kedua tugasnya ada di `ids`, walau beda proyek. */
export async function linksAmong(db: Db, ids: string[]): Promise<{ from: string; to: string }[]> {
  if (ids.length < 2) return [];
  return db
    .select({ from: taskRelations.fromId, to: taskRelations.toId })
    .from(taskRelations)
    .where(and(eq(taskRelations.type, "blocks"), anyOf(taskRelations.fromId, ids), anyOf(taskRelations.toId, ids)));
}

/** Dibaca dari sisi `from`, lalu dari sisi `to`. */
const SEEN_AS: Record<RelationType, [TaskLinkType, TaskLinkType]> = {
  blocks: ["blocks", "blocked_by"],
  relates: ["relates", "relates"],
  duplicates: ["duplicates", "duplicated_by"],
};

/** Akses ke tugasnya sudah harus diperiksa pemanggil. */
export async function listLinks(ctx: Ctx, taskId: string): Promise<TaskLink[]> {
  if (!isStaff(ctx.user)) return [];
  const [scope, rows] = await Promise.all([
    projectScope(ctx.db, ctx.user),
    ctx.db
      .select({ link: taskRelations, task: tasks, key: projects.key, done: columns.isDone })
      .from(taskRelations)
      .innerJoin(
        tasks,
        or(
          and(eq(taskRelations.fromId, taskId), eq(tasks.id, taskRelations.toId)),
          and(eq(taskRelations.toId, taskId), eq(tasks.id, taskRelations.fromId)),
        ),
      )
      .innerJoin(projects, eq(projects.id, tasks.projectId))
      .leftJoin(columns, eq(columns.id, tasks.columnId))
      .orderBy(asc(taskRelations.createdAt), asc(taskRelations.id)),
  ]);
  return rows
    .filter(({ task }) => !scope || scope.has(task.projectId))
    .map(({ link, task, key, done }) => ({
      id: link.id,
      type: SEEN_AS[link.type][link.fromId === taskId ? 0 : 1],
      task: { id: task.id, projectId: task.projectId, code: `${key}-${task.number}`, title: task.title, done: done === true, endDate: task.dueDate ?? task.startDate },
    }));
}

/** Semua perubahan yang bergantung pada rantai "menunggu" antre di sini, supaya tidak ada yang memakai rantai yang basi. */
export const lockLinks = (tx: Db) => tx.execute(sql`select pg_advisory_xact_lock(20260104)`);

/** Bisakah `goal` dicapai dari `start` dengan mengikuti "menghalangi"? */
export async function leadsTo(db: Db, start: string, goal: string): Promise<boolean> {
  const seen = new Set([start]);
  for (let edge = [start]; edge.length; ) {
    const rows = await db
      .selectDistinct({ id: taskRelations.toId })
      .from(taskRelations)
      .where(and(eq(taskRelations.type, "blocks"), inArray(taskRelations.fromId, edge)));
    edge = rows.map((r) => r.id).filter((id) => !seen.has(id));
    for (const id of edge) seen.add(id);
    if (seen.has(goal)) return true;
  }
  return false;
}

const WORDS: Record<TaskLinkType, (other: string) => string> = {
  blocks: (other) => `menandai ${other} menunggu tugas ini`,
  blocked_by: (other) => `menandai tugas ini menunggu ${other}`,
  relates: (other) => `mengaitkan tugas ini dengan ${other}`,
  duplicates: (other) => `menandai tugas ini duplikat dari ${other}`,
  duplicated_by: (other) => `menandai ${other} duplikat dari tugas ini`,
};

/** Catat di riwayat `side`. Kode tugas dari proyek lain tidak ditulis, karena pembacanya belum tentu boleh tahu. */
async function logSide(tx: Db, ctx: Ctx, side: Side, other: Side, words: (other: string) => string): Promise<void> {
  const name = side.project.id === other.project.id ? codeOf(other) : "tugas di proyek lain";
  await logActivity(tx, ctx, { projectId: side.project.id, taskId: side.task.id, text: words(name) });
}

function publishBoth(a: Side, b: Side): void {
  for (const projectId of new Set([a.project.id, b.project.id])) publish({ type: "project", projectId });
}

export async function addLink(ctx: Ctx, taskId: string, input: unknown): Promise<TaskLink> {
  const opened = await findEditableTask(ctx, taskId);
  const data = parse(linkInput, input);
  if (data.taskId === taskId) throw new AppError(400, "Tugas tidak bisa dikaitkan dengan dirinya sendiri");
  const other = await findTask(ctx, data.taskId);

  const reversed = data.type === "blocked_by" || data.type === "duplicated_by" || (data.type === "relates" && other.task.id < taskId);
  const [from, to] = reversed ? [other, opened] : [opened, other];
  const type: RelationType = data.type === "relates" ? "relates" : data.type.startsWith("block") ? "blocks" : "duplicates";
  const [fromId, toId] = [from.task.id, to.task.id];

  const linkId = await ctx.db.transaction(async (tx) => {
    await lockLinks(tx);
    if (type === "blocks" && (await leadsTo(tx, toId, fromId)))
      throw new AppError(409, `Tidak bisa, karena ${codeOf(from)} sudah menunggu ${codeOf(to)}. Keduanya jadi saling menunggu.`);
    const [same] = await tx
      .select({ id: taskRelations.id })
      .from(taskRelations)
      .where(
        and(
          eq(taskRelations.type, type),
          or(
            and(eq(taskRelations.fromId, fromId), eq(taskRelations.toId, toId)),
            and(eq(taskRelations.fromId, toId), eq(taskRelations.toId, fromId)),
          ),
        ),
      );
    if (same) throw new AppError(409, `Kaitan dengan ${codeOf(other)} itu sudah ada`);
    const [row] = await tx
      .insert(taskRelations)
      .values({ fromId, toId, type, createdAt: ctx.now })
      .returning({ id: taskRelations.id });
    await logSide(tx, ctx, from, to, WORDS[SEEN_AS[type][0]]);
    await logSide(tx, ctx, to, from, WORDS[SEEN_AS[type][1]]);
    return row!.id;
  });
  publishBoth(from, to);
  return (await listLinks(ctx, taskId)).find((l) => l.id === linkId)!;
}

export async function removeLink(ctx: Ctx, linkId: string): Promise<void> {
  requirePermission(ctx, "tasks.edit");
  const missing = () => notFound("Kaitan");
  const [row] = await ctx.db.select().from(taskRelations).where(eq(taskRelations.id, linkId));
  if (!row) throw missing();
  const [from, to] = await Promise.all([findTask(ctx, row.fromId), findTask(ctx, row.toId)]).catch(() => {
    throw missing();
  });
  if (from.project.archived && to.project.archived) throw new AppError(409, "Proyek ini sudah diarsipkan");
  await ctx.db.transaction(async (tx) => {
    // Tugasnya dikunci lebih dulu, urutannya sama dengan saat tugas dihapus, supaya keduanya tidak saling menunggu.
    const ids = [from.task.id, to.task.id];
    const alive = await tx.select({ id: tasks.id }).from(tasks).where(inArray(tasks.id, ids)).orderBy(asc(tasks.id)).for("key share");
    if (alive.length < ids.length) throw missing();
    const gone = await tx.delete(taskRelations).where(eq(taskRelations.id, linkId)).returning({ id: taskRelations.id });
    if (!gone.length) throw missing();
    const words = (other: string) => `melepas kaitan dengan ${other}`;
    await logSide(tx, ctx, from, to, words);
    await logSide(tx, ctx, to, from, words);
  });
  publishBoth(from, to);
}

export interface Unblocked {
  id: string;
  projectId: string;
  code: string;
}

/**
 * Tugas yang penghalang terakhirnya baru saja selesai. Harus di dalam transaksi yang menyelesaikannya: karena antre,
 * dua penghalang yang selesai bersamaan tidak saling mengira yang lain masih terbuka.
 */
export async function unblockedBy(tx: Db, taskId: string): Promise<Unblocked[]> {
  await lockLinks(tx);
  const waiting = await tx
    .select({ id: tasks.id, projectId: tasks.projectId, key: projects.key, number: tasks.number })
    .from(taskRelations)
    .innerJoin(tasks, eq(tasks.id, taskRelations.toId))
    .innerJoin(projects, eq(projects.id, tasks.projectId))
    .leftJoin(columns, eq(columns.id, tasks.columnId))
    .where(and(eq(taskRelations.type, "blocks"), eq(taskRelations.fromId, taskId), eq(projects.archived, false), stillOpen));
  const blocked = await blockedTasks(tx, waiting.map((t) => t.id));
  return waiting.filter((t) => !blocked.has(t.id)).map((t) => ({ id: t.id, projectId: t.projectId, code: `${t.key}-${t.number}` }));
}

/** Beri tahu penanggung jawab tugas yang sekarang bisa dikerjakan. */
export async function announceUnblocked(ctx: Ctx, finished: Side, unblocked: Unblocked[]): Promise<void> {
  for (const task of unblocked) {
    const assigned = ctx.db.select({ id: taskAssignees.userId }).from(taskAssignees).where(eq(taskAssignees.taskId, task.id));
    const seesFinished = new Map<string, boolean>();
    for (const person of await loadUsers(ctx.db, and(eq(users.active, true), inArray(users.id, assigned)))) {
      const scope = await projectScope(ctx.db, person);
      if (person.id !== ctx.user.id && (!scope || scope.has(task.projectId)))
        seesFinished.set(person.id, !scope || scope.has(finished.project.id));
    }
    await notifySystem(ctx.db, ctx.now, seesFinished.keys(), (userId) => ({
      text: `${seesFinished.get(userId) ? codeOf(finished) : "Tugas yang ditunggu"} sudah selesai, jadi ${task.code} bisa dikerjakan`,
      taskId: task.id,
      projectId: task.projectId,
    }));
    publish({ type: "project", projectId: task.projectId });
  }
}
