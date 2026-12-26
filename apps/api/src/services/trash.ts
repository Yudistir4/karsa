import { TRASH_DAYS, type TrashedTask } from "@karsa/shared";
import { and, asc, desc, eq, getTableColumns, getTableName, inArray, isNull, lt, ne, or, sql, type SQL } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import { can, requireEditableProject, requirePermission, requireStaff, type Ctx } from "../context.ts";
import type { Db } from "../db.ts";
import { AppError, forbidden, notFound } from "../lib/errors.ts";
import { publish } from "../lib/events.ts";
import {
  activities,
  attachments,
  columns,
  comments,
  labels,
  notifications,
  projects,
  taskAssignees,
  taskLabels,
  taskOrigins,
  taskRelations,
  tasks,
  timeEntries,
  trash,
  users,
  workBlocks,
  type TrashRows,
} from "../schema.ts";
import { logActivity } from "./feed.ts";
import { leadsTo, lockLinks } from "./relations.ts";
import { assignableIds, findEditableTask, lockProject } from "./tasks.ts";
import { runningOf } from "./time.ts";

type Row = Record<string, unknown>;
/** Selama ini penghitung waktu yang ikut terhapus dianggap masih jalan. Sesudahnya, berhenti saat tugasnya dihapus. */
const JUST_NOW_MS = 10 * 60_000;
const MINUTE = 60_000;

const missing = () => new AppError(404, "Tugas itu sudah tidak ada di tempat sampah");

/** Baris-baris yang cocok, persis seperti yang tersimpan. */
async function copy(tx: Db, table: PgTable, where: SQL | undefined): Promise<Row[]> {
  const [out] = await tx
    .select({ rows: sql<Row[]>`coalesce(jsonb_agg(to_jsonb(${table})), '[]'::jsonb)` })
    .from(table)
    .where(where);
  return out!.rows;
}

/**
 * Kebalikan dari copy. Kolom yang dihapus sejak itu dilewati, dan kolom yang baru ditambahkan memakai nilai bawaannya,
 * jadi isi tempat sampah tetap bisa dikembalikan setelah aplikasinya diperbarui.
 */
async function putBack(tx: Db, table: PgTable, rows: Row[] = []): Promise<void> {
  if (!rows.length) return;
  const names = Object.values(getTableColumns(table))
    .filter((c) => c.name in rows[0]!)
    .map((c) => sql.identifier(c.name));
  const list = sql.join(names, sql`, `);
  await tx.execute(sql`insert into ${table} (${list}) select ${list} from jsonb_populate_recordset(null::${table}, ${JSON.stringify(rows)}::text::jsonb)`);
}

/** Yang jumlahnya ikut hilang dari laporan. Yang tidak boleh mengubah waktu orang lain juga tidak boleh membuangnya. */
async function requireOwnTime(tx: Db, userId: string, ids: string[]): Promise<void> {
  const [other] = await tx
    .select({ id: timeEntries.id })
    .from(timeEntries)
    .where(and(inArray(timeEntries.taskId, ids), ne(timeEntries.userId, userId)))
    .limit(1);
  if (other)
    throw new AppError(409, "Ada catatan waktu orang lain di tugas ini. Pindahkan ke kolom selesai, atau minta pengelola menghapusnya.");
}

const stillRunning = (rows: TrashRows) => (rows.time_entries ?? []).filter((r) => r.minutes === null);
function announce(projectId: string, rows: TrashRows): void {
  publish({ type: "project", projectId });
  for (const { user_id } of stillRunning(rows)) publish({ type: "timer", userId: String(user_id) });
}

/** Pindahkan tugas dan semua isinya ke tempat sampah. */
export async function deleteTask(ctx: Ctx, taskId: string): Promise<void> {
  const { task, project } = await findEditableTask(ctx, taskId);
  if (!can(ctx.user, "tasks.delete") && task.createdBy !== ctx.user.id)
    throw forbidden("Peranmu hanya bisa menghapus tugas buatanmu sendiri");
  const rows = await ctx.db.transaction(async (tx) => {
    // Dikunci dari tugas utamanya dulu. Komentar atau subtugas yang sedang dibuat menunggu di sini, jadi tidak ada yang hilang tanpa tersalin.
    const [alive] = await tx.select({ id: tasks.id }).from(tasks).where(and(eq(tasks.id, taskId), eq(tasks.projectId, project.id))).for("update");
    if (!alive) throw notFound("Tugas");
    const children = await tx.select({ id: tasks.id }).from(tasks).where(eq(tasks.parentId, taskId)).orderBy(asc(tasks.id)).for("update");
    const ids = [taskId, ...children.map((t) => t.id)];
    if (!can(ctx.user, "time.team")) await requireOwnTime(tx, ctx.user.id, ids);

    const saved: TrashRows = { [getTableName(tasks)]: await copy(tx, tasks, inArray(tasks.id, ids)) };
    for (const table of [taskAssignees, taskLabels, comments, activities, notifications, timeEntries, workBlocks, taskOrigins])
      saved[getTableName(table)] = await copy(tx, table, inArray(table.taskId, ids));
    saved[getTableName(taskRelations)] = await copy(tx, taskRelations, or(inArray(taskRelations.fromId, ids), inArray(taskRelations.toId, ids)));
    const files = await tx.select({ id: attachments.id, task_id: attachments.taskId }).from(attachments).where(inArray(attachments.taskId, ids));
    saved[getTableName(attachments)] = files;

    await tx.insert(trash).values({
      id: taskId,
      projectId: project.id,
      number: task.number,
      title: task.title,
      subtasks: children.length,
      rows: saved,
      deletedBy: ctx.user.id,
      deletedAt: ctx.now,
    });
    await tx.update(attachments).set({ trashId: taskId }).where(inArray(attachments.taskId, ids));
    await tx.delete(tasks).where(eq(tasks.id, taskId));
    await logActivity(tx, ctx, { projectId: project.id, text: `menghapus tugas ${project.key}-${task.number} ${task.title}` });
    return saved;
  });
  announce(project.id, rows);
}

/** Kembalikan tugas dari tempat sampah. Yang tujuannya sudah tidak ada (label, kolom, tugas terkait) disesuaikan atau dilewati. */
export async function restoreTask(ctx: Ctx, taskId: string): Promise<{ id: string; projectId: string }> {
  const [found] = await ctx.db.select({ projectId: trash.projectId, deletedBy: trash.deletedBy }).from(trash).where(eq(trash.id, taskId));
  if (!found) throw missing();
  const project = await requireEditableProject(ctx, found.projectId).catch((err: unknown) => {
    throw err instanceof AppError && err.status === 404 ? missing() : err;
  });
  if (!can(ctx.user, "tasks.delete") && found.deletedBy !== ctx.user.id)
    throw forbidden("Peranmu hanya bisa mengembalikan tugas yang kamu hapus sendiri");

  const rows = await ctx.db.transaction(async (tx) => {
    await lockProject(tx, project.id);
    const [item] = await tx.select().from(trash).where(eq(trash.id, taskId)).for("update");
    if (!item) throw missing();
    const saved = item.rows;
    const of = (table: PgTable): Row[] => saved[getTableName(table)] ?? [];
    const exists = async (table: typeof labels | typeof tasks | typeof projects, ids: unknown[]) => {
      const rows = ids.length ? await tx.select({ id: table.id }).from(table).where(inArray(table.id, ids as string[])) : [];
      return new Set<unknown>(rows.map((r) => r.id));
    };

    const lanes = await tx.select({ id: columns.id }).from(columns).where(eq(columns.projectId, project.id)).orderBy(asc(columns.position));
    const laneOf = (id: unknown) => (id === null || lanes.some((c) => c.id === id) ? id : (lanes[0]?.id ?? null));
    const parentId = of(tasks).find((t) => t.id === taskId)?.parent_id;
    // Tugas utamanya bisa saja sudah dihapus. Subtugasnya lalu berdiri sendiri, daripada tidak bisa kembali.
    const [parent] = parentId
      ? await tx
          .select({ id: tasks.id })
          .from(tasks)
          .where(and(eq(tasks.id, String(parentId)), eq(tasks.projectId, project.id), isNull(tasks.parentId)))
          .for("key share")
      : [];
    await putBack(
      tx,
      tasks,
      of(tasks).map((t) => ({ ...t, column_id: laneOf(t.column_id), parent_id: t.id === taskId ? (parent?.id ?? null) : t.parent_id })),
    );

    const [people, tags] = [new Set<unknown>(await assignableIds(tx, project.id)), await exists(labels, of(taskLabels).map((r) => r.label_id))];
    await putBack(tx, taskAssignees, of(taskAssignees).filter((r) => people.has(r.user_id)));
    await putBack(tx, taskLabels, of(taskLabels).filter((r) => tags.has(r.label_id)));
    for (const table of [comments, activities, notifications, workBlocks]) await putBack(tx, table, of(table));
    const places = await exists(projects, of(taskOrigins).map((r) => r.project_id));
    await putBack(tx, taskOrigins, of(taskOrigins).filter((r) => places.has(r.project_id)));
    await putBack(tx, timeEntries, await closeTimers(tx, of(timeEntries), item.deletedAt, ctx.now));
    for (const file of of(attachments))
      await tx
        .update(attachments)
        .set({ taskId: String(file.task_id), trashId: null })
        .where(and(eq(attachments.id, String(file.id)), eq(attachments.trashId, taskId)));

    const links = of(taskRelations);
    if (links.length) {
      await lockLinks(tx);
      const ends = await exists(tasks, links.flatMap((l) => [l.from_id, l.to_id]));
      for (const link of links) {
        if (!ends.has(link.from_id) || !ends.has(link.to_id)) continue;
        // Selama tugas ini hilang, urutannya bisa dibalik lewat tugas lain. Dua tugas yang saling menunggu tidak pernah boleh terjadi.
        if (link.type === "blocks" && (await leadsTo(tx, String(link.to_id), String(link.from_id)))) continue;
        await putBack(tx, taskRelations, [link]);
      }
    }
    await tx.delete(trash).where(eq(trash.id, taskId));
    await logActivity(tx, ctx, { projectId: project.id, taskId, text: "mengembalikan tugas ini dari tempat sampah" });
    return saved;
  });
  announce(project.id, rows);
  return { id: taskId, projectId: project.id };
}

/** Penghitung yang sedang jalan saat tugasnya dihapus: diteruskan kalau baru saja, selain itu ditutup di saat penghapusannya. */
async function closeTimers(tx: Db, entries: Row[], deletedAt: Date, now: Date): Promise<Row[]> {
  const out: Row[] = [];
  for (const entry of entries) {
    if (entry.minutes !== null) {
      out.push(entry);
      continue;
    }
    const userId = String(entry.user_id);
    await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for("no key update");
    if (now.getTime() - deletedAt.getTime() < JUST_NOW_MS && !(await runningOf(tx, userId))) {
      out.push(entry);
      continue;
    }
    const minutes = Math.round((deletedAt.getTime() - Date.parse(String(entry.started_at))) / MINUTE);
    if (minutes >= 1) out.push({ ...entry, minutes: Math.min(minutes, 24 * 60) });
  }
  return out;
}

/** Isi tempat sampah satu proyek. Yang tidak boleh menghapus tugas orang lain hanya melihat yang dihapusnya sendiri. */
export async function listTrash(ctx: Ctx, projectId: string): Promise<TrashedTask[]> {
  requireStaff(ctx);
  const project = await requireEditableProject(ctx, projectId);
  const { rows: _, ...brief } = getTableColumns(trash);
  const items = await ctx.db
    .select(brief)
    .from(trash)
    .where(and(eq(trash.projectId, projectId), can(ctx.user, "tasks.delete") ? undefined : eq(trash.deletedBy, ctx.user.id)))
    .orderBy(desc(trash.deletedAt), asc(trash.id));
  return items.map((t) => ({
    id: t.id,
    code: `${project.key}-${t.number}`,
    title: t.title,
    subtasks: t.subtasks,
    deletedBy: t.deletedBy,
    deletedAt: t.deletedAt.toISOString(),
  }));
}

/** Buang isinya selamanya. Berkasnya dihapus dari penyimpanan oleh penyapu terjadwal. */
export async function emptyTrash(ctx: Ctx, projectId: string): Promise<void> {
  requireStaff(ctx);
  await requireEditableProject(ctx, projectId);
  requirePermission(ctx, "tasks.delete");
  await ctx.db.delete(trash).where(eq(trash.projectId, projectId));
}

export async function purgeTrash(db: Db, now: Date): Promise<void> {
  await db.delete(trash).where(lt(trash.deletedAt, new Date(now.getTime() - TRASH_DAYS * 24 * 60 * MINUTE)));
}
