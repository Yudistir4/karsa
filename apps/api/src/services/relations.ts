import type { TaskLink } from "@karsa/shared";
import { and, eq, inArray, isNull, or } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { Ctx } from "../context.ts";
import type { Db } from "../db.ts";
import { columns, taskRelations, tasks } from "../schema.ts";

/** Dari `ids`, mana yang masih menunggu tugas lain yang belum selesai. */
export async function blockedTasks(db: Db, ids: string[]): Promise<Set<string>> {
  if (!ids.length) return new Set();
  const rows = await db
    .selectDistinct({ id: taskRelations.toId })
    .from(taskRelations)
    .innerJoin(tasks, eq(tasks.id, taskRelations.fromId))
    .leftJoin(columns, eq(columns.id, tasks.columnId))
    .where(and(eq(taskRelations.type, "blocks"), inArray(taskRelations.toId, ids), or(isNull(columns.id), eq(columns.isDone, false))));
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

export async function listLinks(_ctx: Ctx, _taskId: string): Promise<TaskLink[]> {
  return [];
}
