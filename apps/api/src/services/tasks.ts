import {
  commentInput,
  HISTORY_LIMIT,
  localDate,
  moveTaskInput,
  readableDate,
  taskFilterQuery,
  taskInput,
  updateTaskInput,
  type Comment,
  type MyTask,
  type SearchResult,
  type TaskCard,
  type TaskDetail,
} from "@karsa/shared";
import { and, asc, eq, getTableColumns, gte, ilike, inArray, isNotNull, isNull, lte, max, ne, or, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import {
  can,
  getSettings,
  isStaff,
  loadUsers,
  projectScope,
  requireEditableProject,
  requirePermission,
  requireProject,
  requireStaff,
  usersWith,
  type Ctx,
  type ProjectRow,
  type User,
} from "../context.ts";
import { anyOf, type Db } from "../db.ts";
import { AppError, forbidden, notFound, parse } from "../lib/errors.ts";
import { publish } from "../lib/events.ts";
import {
  activities,
  attachments,
  columns,
  comments,
  labels,
  projectMembers,
  projects,
  taskAssignees,
  taskLabels,
  taskOrigins,
  tasks,
  timeEntries,
  users,
} from "../schema.ts";
import { listAttachments } from "./attachments.ts";
import { loadActivities, logActivity, notify, notifySystem, quietly } from "./feed.ts";
import { announceUnblocked, blockedTasks, listLinks, unblockedBy } from "./relations.ts";
import { cleanRepeat, createNext, repeatText, type NextTask } from "./repeat.ts";

type TaskRow = typeof tasks.$inferSelect;
/** Deskripsi bisa panjang dan tidak tampil di kartu, jadi tidak ikut dibaca untuk satu papan penuh. */
const { description: _, ...cardColumns } = getTableColumns(tasks);

const PRIORITY_NAMES = { none: "tanpa prioritas", low: "rendah", medium: "sedang", high: "tinggi", urgent: "mendesak" };

function group<T, K, V>(rows: T[], key: (row: T) => K, value: (row: T) => V): Map<K, V[]> {
  const out = new Map<K, V[]>();
  for (const row of rows) {
    const list = out.get(key(row));
    if (list) list.push(value(row));
    else out.set(key(row), [value(row)]);
  }
  return out;
}

export async function loadCards(ctx: Ctx, where: SQL | undefined): Promise<TaskCard[]> {
  const { db } = ctx;
  const rows = await db
    .select({ task: cardColumns, key: projects.key, done: columns.isDone })
    .from(tasks)
    .innerJoin(projects, eq(projects.id, tasks.projectId))
    .leftJoin(columns, eq(columns.id, tasks.columnId))
    .where(where)
    .orderBy(asc(tasks.position), asc(tasks.number));
  if (!rows.length) return [];

  const ids = rows.map((r) => r.task.id);
  const staff = isStaff(ctx.user);
  const [people, tags, notes, children, files, blocked, logged] = await Promise.all([
    db.select().from(taskAssignees).where(anyOf(taskAssignees.taskId, ids)),
    db.select().from(taskLabels).where(anyOf(taskLabels.taskId, ids)),
    db
      .select({ taskId: comments.taskId, n: sql<number>`count(*)::int` })
      .from(comments)
      .where(and(anyOf(comments.taskId, ids), staff ? undefined : eq(comments.visibleToClient, true)))
      .groupBy(comments.taskId),
    db
      .select({ parentId: tasks.parentId, done: columns.isDone })
      .from(tasks)
      .leftJoin(columns, eq(columns.id, tasks.columnId))
      .where(anyOf(tasks.parentId, ids)),
    db
      .select({ taskId: attachments.taskId, n: sql<number>`count(*)::int` })
      .from(attachments)
      .where(
        and(
          anyOf(attachments.taskId, ids),
          isNotNull(attachments.readyAt),
          staff ? undefined : eq(attachments.visibleToClient, true),
        ),
      )
      .groupBy(attachments.taskId),
    staff ? blockedTasks(db, ids) : new Set<string>(),
    staff
      ? db
          .select({ taskId: timeEntries.taskId, n: sql<number>`coalesce(sum(${timeEntries.minutes}), 0)::int` })
          .from(timeEntries)
          .where(anyOf(timeEntries.taskId, ids))
          .groupBy(timeEntries.taskId)
      : [],
  ]);
  const assignees = group(people, (r) => r.taskId, (r) => r.userId);
  const labelIds = group(tags, (r) => r.taskId, (r) => r.labelId);
  const commentCounts = new Map(notes.map((r) => [r.taskId, r.n]));
  const subtasks = group(children, (r) => r.parentId, (r) => r.done === true);
  const fileCounts = new Map(files.map((r) => [r.taskId, r.n]));
  const minutes = new Map(logged.map((r) => [r.taskId, r.n]));

  return rows.map(({ task: t, key, done }) => ({
    id: t.id,
    projectId: t.projectId,
    columnId: t.columnId,
    parentId: t.parentId,
    code: `${key}-${t.number}`,
    title: t.title,
    priority: t.priority,
    startDate: t.startDate,
    dueDate: t.dueDate,
    position: t.position,
    done: done === true,
    assigneeIds: assignees.get(t.id) ?? [],
    labelIds: labelIds.get(t.id) ?? [],
    commentCount: commentCounts.get(t.id) ?? 0,
    subtaskTotal: subtasks.get(t.id)?.length ?? 0,
    subtaskDone: subtasks.get(t.id)?.filter(Boolean).length ?? 0,
    attachmentCount: fileCounts.get(t.id) ?? 0,
    blocked: done !== true && blocked.has(t.id),
    repeats: t.repeat !== null,
    createdBy: t.createdBy,
    estimateMin: staff ? t.estimateMin : null,
    loggedMin: minutes.get(t.id) ?? 0,
  }));
}

export async function findTask(ctx: Ctx, taskId: string): Promise<{ task: TaskRow; project: ProjectRow }> {
  const [task] = await ctx.db.select().from(tasks).where(eq(tasks.id, taskId));
  if (!task) throw notFound("Tugas");
  try {
    return { task, project: await requireProject(ctx, task.projectId) };
  } catch {
    throw notFound("Tugas");
  }
}

export async function findEditableTask(ctx: Ctx, taskId: string) {
  const found = await findTask(ctx, taskId);
  await requireEditableProject(ctx, found.project.id);
  return found;
}

export async function getTask(ctx: Ctx, taskId: string): Promise<TaskDetail> {
  const { task, project } = await findTask(ctx, taskId);
  const staff = isStaff(ctx.user);
  const [[card], subtasks, notes, log, [parent], links, files] = await Promise.all([
    loadCards(ctx, eq(tasks.id, taskId)),
    loadCards(ctx, eq(tasks.parentId, taskId)),
    ctx.db
      .select()
      .from(comments)
      .where(and(eq(comments.taskId, taskId), staff ? undefined : eq(comments.visibleToClient, true)))
      .orderBy(asc(comments.createdAt)),
    staff ? loadActivities(ctx, eq(activities.taskId, taskId), HISTORY_LIMIT) : [],
    task.parentId ? ctx.db.select().from(tasks).where(eq(tasks.id, task.parentId)) : [],
    listLinks(ctx, taskId),
    listAttachments(ctx, { taskId }),
  ]);
  return {
    ...card!,
    description: task.description,
    createdAt: task.createdAt.toISOString(),
    parent: parent ? { id: parent.id, code: `${project.key}-${parent.number}`, title: parent.title } : null,
    repeat: task.repeat,
    links,
    attachments: files,
    subtasks,
    comments: notes.map(toComment),
    activities: log,
  };
}

const toComment = (c: typeof comments.$inferSelect): Comment => ({
  id: c.id,
  userId: c.userId,
  body: c.body,
  visibleToClient: c.visibleToClient,
  createdAt: c.createdAt.toISOString(),
});

async function checkColumn(db: Db, projectId: string, columnId: string) {
  const [column] = await db
    .select()
    .from(columns)
    .where(and(eq(columns.id, columnId), eq(columns.projectId, projectId)));
  if (!column) throw new AppError(400, "Kolom itu tidak ada di proyek ini");
  return column;
}

/** Dikunci dulu, supaya orang yang sedang dinonaktifkan atau dikeluarkan dari proyek tidak ikut terpasang. */
export const holdPeople = (tx: Db, ids: string[]) =>
  tx.select({ id: users.id }).from(users).where(inArray(users.id, ids)).orderBy(asc(users.id)).for("share");

async function checkAssignees(db: Db, projectId: string, ids: string[]): Promise<string[]> {
  const unique = [...new Set(ids)];
  if (!unique.length) return [];
  await holdPeople(db, unique);
  const rows = await loadUsers(db, inArray(users.id, unique));
  const allowed = await Promise.all(rows.map((u) => canBeAssigned(db, u, projectId)));
  if (rows.length !== unique.length || allowed.includes(false))
    throw new AppError(400, "Ada orang yang tidak punya akses ke proyek ini");
  return unique;
}

/** Semua yang lolos canBeAssigned, untuk pilihan di layar. */
export async function assignableIds(db: Db, projectId: string): Promise<string[]> {
  const [people, members] = await Promise.all([
    loadUsers(db, eq(users.active, true)),
    db.select({ id: projectMembers.userId }).from(projectMembers).where(eq(projectMembers.projectId, projectId)),
  ]);
  const inside = new Set(members.map((m) => m.id));
  return people.filter((u) => isStaff(u) && (u.allProjects || can(u, "projects.all") || inside.has(u.id))).map((u) => u.id);
}

export async function canBeAssigned(db: Db, user: User, projectId: string): Promise<boolean> {
  if (!user.active || !isStaff(user)) return false;
  const scope = await projectScope(db, user);
  return !scope || scope.has(projectId);
}

async function checkLabels(db: Db, ids: string[]): Promise<string[]> {
  const unique = [...new Set(ids)];
  if (!unique.length) return [];
  const rows = await db.select({ id: labels.id }).from(labels).where(inArray(labels.id, unique));
  if (rows.length !== unique.length) throw new AppError(400, "Ada label yang sudah dihapus");
  return unique;
}

function checkDates(start: string | null | undefined, due: string | null | undefined): void {
  if (start && due && due < start) throw new AppError(400, "Tenggat tidak boleh sebelum tanggal mulai");
}

const inColumn = (projectId: string, columnId: string | null) =>
  and(eq(tasks.projectId, projectId), columnId ? eq(tasks.columnId, columnId) : isNull(tasks.columnId));

export async function bottomPosition(db: Db, projectId: string, columnId: string | null): Promise<number> {
  const [last] = await db.select({ at: max(tasks.position) }).from(tasks).where(inColumn(projectId, columnId));
  return (last?.at ?? 0) + 1024;
}

/** Ambil `count` nomor berurutan. Lewat UPDATE supaya dua tugas yang dibuat bersamaan tidak bernomor sama. */
export async function takeNumbers(db: Db, projectId: string, count = 1): Promise<number> {
  const [row] = await db
    .update(projects)
    .set({ nextNumber: sql`${projects.nextNumber} + ${count}::int` })
    .where(eq(projects.id, projectId))
    .returning({ next: projects.nextNumber });
  return row!.next - count;
}

export async function createTask(ctx: Ctx, projectId: string, input: unknown): Promise<{ id: string; code: string }> {
  const { key } = await requireEditableProject(ctx, projectId);
  const data = parse(taskInput, input);
  checkDates(data.startDate, data.dueDate);
  const repeat = data.repeat ? cleanRepeat(data.repeat, { parentId: data.parentId ?? null, dueDate: data.dueDate ?? null }) : null;

  const created = await ctx.db.transaction(async (tx) => {
    if (data.parentId) {
      // Dikunci, supaya subtugasnya tidak tertinggal kalau tugas utamanya sedang dipindah ke proyek lain.
      await lockProject(tx, projectId);
      const [parent] = await tx
        .select()
        .from(tasks)
        .where(and(eq(tasks.id, data.parentId), eq(tasks.projectId, projectId)))
        .for("key share");
      if (!parent) throw new AppError(400, "Tugas utamanya tidak ditemukan");
      if (parent.parentId) throw new AppError(400, "Subtugas tidak bisa punya subtugas lagi");
    }
    let columnId = data.columnId;
    if (columnId) await checkColumn(tx, projectId, columnId);
    else if (columnId === undefined) {
      const [first] = await tx
        .select({ id: columns.id })
        .from(columns)
        .where(eq(columns.projectId, projectId))
        .orderBy(asc(columns.position))
        .limit(1);
      columnId = first?.id ?? null;
    }
    const assigneeIds = await checkAssignees(tx, projectId, data.assigneeIds ?? []);
    const labelIds = await checkLabels(tx, data.labelIds ?? []);
    const number = await takeNumbers(tx, projectId);
    const [task] = await tx
      .insert(tasks)
      .values({
        projectId,
        columnId,
        parentId: data.parentId ?? null,
        number,
        title: data.title,
        description: data.description ?? "",
        priority: data.priority ?? "none",
        startDate: data.startDate ?? null,
        dueDate: data.dueDate ?? null,
        estimateMin: data.estimateMin ?? null,
        repeat,
        position: await bottomPosition(tx, projectId, columnId),
        createdBy: ctx.user.id,
        createdAt: ctx.now,
        updatedAt: ctx.now,
      })
      .returning();
    const taskId = task!.id;
    if (assigneeIds.length) await tx.insert(taskAssignees).values(assigneeIds.map((userId) => ({ taskId, userId })));
    if (labelIds.length) await tx.insert(taskLabels).values(labelIds.map((labelId) => ({ taskId, labelId })));
    await logActivity(tx, ctx, { projectId, taskId, text: "membuat tugas ini" });
    return { task: task!, assigneeIds };
  });

  publish({ type: "project", projectId });
  await notify(ctx, created.assigneeIds, {
    text: `menugaskan kamu ke "${created.task.title}"`,
    taskId: created.task.id,
    projectId,
  });
  return { id: created.task.id, code: `${key}-${created.task.number}` };
}

export interface TaskSaved {
  ok: true;
  /** Diisi kalau perubahannya menyelesaikan tugas berulang, sehingga penggantinya langsung dibuat. */
  next?: NextTask;
}

/** Pemindahan tugas dan perubahan kolom di satu proyek antre, karena satu pemindahan bisa memberi nomor ulang satu kolom. */
export const lockProject = (tx: Db, projectId: string) =>
  tx.select({ id: projects.id }).from(projects).where(eq(projects.id, projectId)).for("no key update");

/** Baca ulang dan kunci barisnya, supaya dua orang yang mengubah tugas yang sama di saat bersamaan antre. */
async function lockTask(tx: Db, taskId: string, projectId: string): Promise<TaskRow> {
  const [task] = await tx.select().from(tasks).where(eq(tasks.id, taskId)).for("no key update");
  if (!task) throw notFound("Tugas");
  if (task.projectId !== projectId) throw new AppError(409, "Tugas ini baru saja dipindah ke proyek lain. Coba sekali lagi.");
  return task;
}

const changed = (before: string[], { add, remove }: { add: string[]; remove: string[] }) => [
  ...before.filter((id) => !remove.includes(id)),
  ...add,
];

export async function updateTask(ctx: Ctx, taskId: string, input: unknown): Promise<TaskSaved> {
  const { project } = await findEditableTask(ctx, taskId);
  const { assigneeIds, labelIds, assignees, labels: labelChange, columnId, ...patch } = parse(updateTaskInput, input);

  const saved = await ctx.db.transaction(async (tx) => {
    if (columnId !== undefined) await lockProject(tx, project.id);
    const task = await lockTask(tx, taskId, project.id);
    const log = (text: string) => logActivity(tx, ctx, { projectId: project.id, taskId, text });
    const dueDate = patch.dueDate === undefined ? task.dueDate : patch.dueDate;
    checkDates(patch.startDate === undefined ? task.startDate : patch.startDate, dueDate);
    // Tanpa tenggat tidak ada yang bisa diulang, jadi menghapus tenggat ikut mematikan pengulangannya.
    // Menggeser tenggatnya hanya berlaku untuk yang ini. Jadwal berikutnya tetap dari tanggal aslinya.
    const same = dueDate && task.repeat ? { ...task.repeat, slot: task.repeat.slot ?? task.dueDate ?? undefined } : null;
    const wanted = patch.repeat === undefined ? same : patch.repeat;
    const repeat = wanted && cleanRepeat(wanted, { parentId: task.parentId, dueDate }, task);

    if (Object.keys(patch).length)
      await tx.update(tasks).set({ ...patch, repeat, updatedAt: ctx.now }).where(eq(tasks.id, taskId));
    if (patch.title && patch.title !== task.title) await log("mengganti judul");
    if (patch.priority && patch.priority !== task.priority) await log(`mengubah prioritas jadi ${PRIORITY_NAMES[patch.priority]}`);
    const moved = patch.startDate && dueDate && patch.startDate !== task.startDate && dueDate !== task.dueDate;
    // Sekali menggeser di Gantt mengubah dua tanggal, tapi bagi yang membaca riwayatnya itu satu kejadian.
    if (moved) await log(`menjadwalkan ${readableDate(patch.startDate!)} sampai ${readableDate(dueDate)}`);
    if (!moved && patch.startDate !== undefined && patch.startDate !== task.startDate)
      await log(patch.startDate ? `mengatur tanggal mulai ${readableDate(patch.startDate)}` : "menghapus tanggal mulai");
    if (!moved && dueDate !== task.dueDate) {
      const stopped = task.repeat && !repeat ? ", jadi tugas ini tidak berulang lagi" : "";
      await log(dueDate ? `mengatur tenggat ${readableDate(dueDate)}` : `menghapus tenggat${stopped}`);
    }
    if (patch.repeat !== undefined && repeatText(repeat) !== repeatText(task.repeat) && (repeat || dueDate))
      await log(repeat ? `membuat tugas ini berulang ${repeatText(repeat)}` : "mematikan pengulangan");

    let added: string[] = [];
    if (assigneeIds || assignees) {
      const before = (await tx.select().from(taskAssignees).where(eq(taskAssignees.taskId, taskId))).map((r) => r.userId);
      const next = await checkAssignees(tx, project.id, assigneeIds ?? changed(before, assignees!));
      added = next.filter((id) => !before.includes(id));
      const removed = before.filter((id) => !next.includes(id));
      if (added.length || removed.length) {
        await tx.delete(taskAssignees).where(eq(taskAssignees.taskId, taskId));
        if (next.length) await tx.insert(taskAssignees).values(next.map((userId) => ({ taskId, userId })));
        const people = await loadUsers(tx, inArray(users.id, [...added, ...removed]));
        const names = (ids: string[]) => people.filter((p) => ids.includes(p.id)).map((p) => p.name).join(", ");
        await log([added.length && `menugaskan ${names(added)}`, removed.length && `melepas ${names(removed)}`].filter(Boolean).join(" dan "));
      }
    }
    if (labelIds || labelChange) {
      const before = (await tx.select().from(taskLabels).where(eq(taskLabels.taskId, taskId))).map((r) => r.labelId);
      const next = await checkLabels(tx, labelIds ?? changed(before, labelChange!));
      await tx.delete(taskLabels).where(eq(taskLabels.taskId, taskId));
      if (next.length) await tx.insert(taskLabels).values(next.map((labelId) => ({ taskId, labelId })));
    }
    const finished =
      columnId !== undefined && columnId !== task.columnId && (await place(tx, ctx, task, columnId, await firstIfDone(tx, project.id, columnId)));
    return { title: patch.title ?? task.title, added, outcome: finished ? await finish(tx, ctx, project, task) : null };
  });

  publish({ type: "project", projectId: project.id });
  await notify(ctx, saved.added, { text: `menugaskan kamu ke "${saved.title}"`, taskId, projectId: project.id });
  return tellOutcome(ctx, project, saved.outcome);
}

/** Akibat sebuah tugas selesai: yang menunggunya bisa jalan, dan kalau berulang, tugas berikutnya dibuat. */
export async function finish(tx: Db, ctx: Ctx, project: ProjectRow, task: TaskRow) {
  return { task, unblocked: await unblockedBy(tx, task.id), repeated: await createNext(tx, ctx, project, task.id) };
}

/** Dipanggil setelah transaksinya selesai, supaya tidak ada kabar tentang perubahan yang batal. */
export async function tellOutcome(
  ctx: Ctx,
  project: ProjectRow,
  outcome: Awaited<ReturnType<typeof finish>> | null,
): Promise<TaskSaved> {
  if (!outcome) return { ok: true };
  await quietly(() => announceUnblocked(ctx, { task: outcome.task, project }, outcome.unblocked));
  if (!outcome.repeated) return { ok: true };
  const { next, title, assigneeIds } = outcome.repeated;
  await quietly(() =>
    notifySystem(
      ctx.db,
      ctx.now,
      assigneeIds.filter((id) => id !== ctx.user.id),
      { text: `Tugas berulang "${title}" dibuat lagi, tenggatnya ${readableDate(next.dueDate)}`, taskId: next.id, projectId: project.id },
    ),
  );
  return { ok: true, next };
}

/** Yang baru selesai ditaruh paling atas, supaya tidak perlu dicari di bawah semua yang sudah lama selesai. */
async function firstIfDone(db: Db, projectId: string, columnId: string | null): Promise<string | null> {
  if (!columnId || !(await checkColumn(db, projectId, columnId)).isDone) return null;
  const [first] = await db
    .select({ id: tasks.id })
    .from(tasks)
    .where(inColumn(projectId, columnId))
    .orderBy(asc(tasks.position), asc(tasks.number))
    .limit(1);
  return first?.id ?? null;
}

/** Awal catatan tiap kali tugas pindah kolom. Dari sini juga diketahui kapan sebuah tugas selesai. */
const MOVED = "memindahkan ke ";
/** `table` = nama tabel tugasnya di kueri itu. Ditulis mentah, karena di dalam subkueri "id" saja menunjuk tabel yang lain. */
const finishedAt = (table: "tasks" | "parent") => {
  const own = sql.raw(table);
  return sql<string>`coalesce((select max(moved.created_at) from activities moved where moved.task_id = ${own}.id and moved.text like ${`${MOVED}%`}), ${own}.created_at)`;
};

/** Letakkan tugas di atas `beforeId`, atau paling bawah. true = tugasnya baru saja selesai karenanya. */
async function place(db: Db, ctx: Ctx, task: TaskRow, columnId: string | null, beforeId: string | null): Promise<boolean> {
  const column = columnId ? await checkColumn(db, task.projectId, columnId) : null;
  let position: number;
  if (!beforeId || beforeId === task.id) position = await bottomPosition(db, task.projectId, columnId);
  else {
    const siblings = await db
      .select({ id: tasks.id, position: tasks.position })
      .from(tasks)
      .where(and(inColumn(task.projectId, columnId), ne(tasks.id, task.id)))
      .orderBy(asc(tasks.position), asc(tasks.number));
    const index = siblings.findIndex((s) => s.id === beforeId);
    if (index < 0) position = (siblings.at(-1)?.position ?? 0) + 1024;
    else {
      const below = siblings[index]!.position;
      const above = siblings[index - 1]?.position ?? below - 2048;
      position = (above + below) / 2;
      if (below - above < 1e-6) {
        // Celahnya habis setelah sangat sering digeser; beri nomor ulang satu kolom.
        for (const [i, s] of siblings.entries())
          await db.update(tasks).set({ position: (i + 1) * 1024 }).where(eq(tasks.id, s.id));
        position = (index + 1) * 1024 - 512;
      }
    }
  }
  await db.update(tasks).set({ columnId, position, updatedAt: ctx.now }).where(eq(tasks.id, task.id));
  if (columnId === task.columnId) return false;
  await logActivity(db, ctx, {
    projectId: task.projectId,
    taskId: task.id,
    text: `${MOVED}${column?.name ?? "Backlog"}`,
  });
  const wasDone = task.columnId !== null && (await checkColumn(db, task.projectId, task.columnId)).isDone;
  return column?.isDone === true && !wasDone;
}

export async function moveTask(ctx: Ctx, taskId: string, input: unknown): Promise<TaskSaved> {
  const { project } = await findEditableTask(ctx, taskId);
  const { columnId, beforeId } = parse(moveTaskInput, input);
  const outcome = await ctx.db.transaction(async (tx) => {
    await lockProject(tx, project.id);
    const task = await lockTask(tx, taskId, project.id);
    return (await place(tx, ctx, task, columnId, beforeId)) ? finish(tx, ctx, project, task) : null;
  });
  publish({ type: "project", projectId: project.id });
  return tellOutcome(ctx, project, outcome);
}

export async function addComment(ctx: Ctx, taskId: string, input: unknown): Promise<Comment> {
  const { task, project } = await findTask(ctx, taskId);
  requirePermission(ctx, "comments.write");
  if (project.archived) throw new AppError(409, "Proyek ini sudah diarsipkan");
  const data = parse(commentInput, input);
  const [row] = await ctx.db
    .insert(comments)
    .values({
      taskId,
      userId: ctx.user.id,
      body: data.body,
      // Komentar klien pasti terbaca klien; komentar tim internal kecuali sengaja dibuka.
      visibleToClient: !isStaff(ctx.user) || data.visibleToClient,
      createdAt: ctx.now,
    })
    .returning();

  const [assignees, earlier] = await Promise.all([
    ctx.db.select({ id: taskAssignees.userId }).from(taskAssignees).where(eq(taskAssignees.taskId, taskId)),
    ctx.db.selectDistinct({ id: comments.userId }).from(comments).where(eq(comments.taskId, taskId)),
  ]);
  // Pertanyaan klien juga sampai ke pengurus proyeknya, supaya tidak menunggu di tugas yang belum dipegang siapa pun.
  const managers = isStaff(ctx.user) ? [] : [project.createdBy, ...(await usersWith(ctx.db, "projects.manage")).map((u) => u.id)];
  const candidates = [...new Set([task.createdBy, ...assignees.map((r) => r.id), ...earlier.map((r) => r.id), ...managers])];
  const people = await loadUsers(ctx.db, inArray(users.id, candidates));
  const targets: string[] = [];
  for (const person of people) {
    if (!person.active || (!isStaff(person) && !row!.visibleToClient)) continue;
    const scope = await projectScope(ctx.db, person);
    if (!scope || scope.has(project.id)) targets.push(person.id);
  }
  publish({ type: "project", projectId: project.id });
  await notify(ctx, targets, { text: `berkomentar di "${task.title}"`, taskId, projectId: project.id });
  return toComment(row!);
}

export async function deleteComment(ctx: Ctx, commentId: string): Promise<void> {
  const [comment] = await ctx.db.select().from(comments).where(eq(comments.id, commentId));
  if (!comment) throw notFound("Komentar");
  const { project } = await findTask(ctx, comment.taskId);
  if (comment.userId !== ctx.user.id && !can(ctx.user, "comments.moderate"))
    throw forbidden("Hanya penulisnya yang bisa menghapus");
  if (project.archived) throw new AppError(409, "Proyek ini sudah diarsipkan");
  await ctx.db.delete(comments).where(eq(comments.id, commentId));
  publish({ type: "project", projectId: project.id });
}

export async function myTasks(ctx: Ctx): Promise<MyTask[]> {
  requireStaff(ctx);
  const mine = ctx.db.select({ id: taskAssignees.taskId }).from(taskAssignees).where(eq(taskAssignees.userId, ctx.user.id));
  const [cards, scope] = await Promise.all([
    loadCards(ctx, and(inArray(tasks.id, mine), eq(projects.archived, false))),
    projectScope(ctx.db, ctx.user),
  ]);
  return withPlaces(ctx, cards.filter((t) => !scope || scope.has(t.projectId)));
}

/** Di luar papannya, sebuah tugas perlu menyebut proyek dan kolomnya. */
async function withPlaces(ctx: Ctx, cards: TaskCard[]): Promise<MyTask[]> {
  const [projectRows, columnRows] = await Promise.all([ctx.db.select().from(projects), ctx.db.select().from(columns)]);
  const projectById = new Map(projectRows.map((p) => [p.id, p]));
  const columnById = new Map(columnRows.map((c) => [c.id, c]));
  return cards.map((t) => ({
    ...t,
    projectName: projectById.get(t.projectId)!.name,
    projectColor: projectById.get(t.projectId)!.color,
    columnName: columnById.get(t.columnId ?? "")?.name ?? null,
    columnIcon: columnById.get(t.columnId ?? "")?.icon ?? null,
  }));
}

/** Tugas dari semua proyek yang bisa dibuka, yang tenggatnya paling dekat di atas. Proyek yang diarsipkan hanya ikut kalau disebut. */
export async function listTasks(ctx: Ctx, input: unknown, only?: SQL): Promise<MyTask[]> {
  const { projectId, assigneeId, labelId, done, dueFrom, dueTo } = parse(taskFilterQuery, input);
  if (projectId) await requireProject(ctx, projectId);
  const scope = await projectScope(ctx.db, ctx.user);
  if (scope && !scope.size) return [];
  const { db } = ctx;
  const cards = await loadCards(
    ctx,
    and(
      projectId ? eq(tasks.projectId, projectId) : eq(projects.archived, false),
      scope ? inArray(tasks.projectId, [...scope]) : undefined,
      done === undefined ? undefined : sql`coalesce(${columns.isDone}, false) = ${done}`,
      dueFrom ? gte(tasks.dueDate, dueFrom) : undefined,
      dueTo ? lte(tasks.dueDate, dueTo) : undefined,
      assigneeId
        ? inArray(tasks.id, db.select({ id: taskAssignees.taskId }).from(taskAssignees).where(eq(taskAssignees.userId, assigneeId)))
        : undefined,
      labelId ? inArray(tasks.id, db.select({ id: taskLabels.taskId }).from(taskLabels).where(eq(taskLabels.labelId, labelId))) : undefined,
      only,
    ),
  );
  const due = (t: TaskCard) => t.dueDate ?? "9999";
  return withPlaces(ctx, cards.sort((a, b) => due(a).localeCompare(due(b))));
}

/** Tambahkan tanggal selesainya, yang terakhir selesai di atas. */
export async function withFinish(ctx: Ctx, cards: MyTask[]): Promise<MyTask[]> {
  if (!cards.length) return [];
  const { timezone } = await getSettings(ctx.db);
  const rows = await ctx.db
    .select({ id: tasks.id, at: finishedAt("tasks") })
    .from(tasks)
    .where(anyOf(tasks.id, cards.map((t) => t.id)));
  const at = new Map(rows.map((r) => [r.id, new Date(r.at)]));
  return cards
    .sort((a, b) => at.get(b.id)!.getTime() - at.get(a.id)!.getTime())
    .map((t) => ({ ...t, finishedOn: localDate(at.get(t.id)!, timezone) }));
}

/** Yang selesai sesudah `since`, beserta subtugas selesai milik tugas yang belum atau baru saja selesai. */
export async function recentlyDone(ctx: Ctx, since: Date): Promise<MyTask[]> {
  const fresh = (table: "tasks" | "parent") => sql`${finishedAt(table)} >= ${since.toISOString()}::timestamptz`;
  const found = await listTasks(
    ctx,
    { done: true },
    sql`(${fresh("tasks")} or exists (
      select 1 from tasks parent left join columns place on place.id = parent.column_id
      where parent.id = tasks.parent_id and (coalesce(place.is_done, false) = false or ${fresh("parent")})
    ))`,
  );
  return withFinish(ctx, found);
}

export async function search(ctx: Ctx, query: string): Promise<SearchResult> {
  const term = query.trim().slice(0, 100);
  if (!term) return { projects: [], tasks: [] };
  const like = `%${term.replace(/[\\%_]/g, "\\$&")}%`;
  const scope = await projectScope(ctx.db, ctx.user);
  if (scope && !scope.size) return { projects: [], tasks: [] };
  const allowed = and(eq(projects.archived, false), scope ? inArray(projects.id, [...scope]) : undefined);
  /** Yang dulu berkode ini, sebelum dipindah dari proyek lain. Proyek lamanya harus bisa dibuka, supaya kodenya tidak bisa ditebak-tebak. */
  const former = alias(projects, "former");
  const formerly = ctx.db
    .select({ id: taskOrigins.taskId })
    .from(taskOrigins)
    .innerJoin(former, eq(former.id, taskOrigins.projectId))
    .where(and(scope ? inArray(former.id, [...scope]) : undefined, ilike(sql`${former.key} || '-' || ${taskOrigins.number}`, like)));
  const [foundProjects, foundTasks] = await Promise.all([
    ctx.db
      .select({ id: projects.id, name: projects.name, key: projects.key })
      .from(projects)
      .where(and(allowed, or(ilike(projects.name, like), ilike(projects.key, like))))
      .limit(6),
    ctx.db
      .select({ id: tasks.id, projectId: tasks.projectId, number: tasks.number, title: tasks.title, key: projects.key, projectName: projects.name })
      .from(tasks)
      .innerJoin(projects, eq(projects.id, tasks.projectId))
      .where(
        and(
          allowed,
          or(
            ilike(tasks.title, like),
            ilike(tasks.description, like),
            ilike(sql`${projects.key} || '-' || ${tasks.number}`, like),
            inArray(tasks.id, formerly),
          ),
        ),
      )
      .orderBy(asc(tasks.title))
      .limit(12),
  ]);
  return {
    projects: foundProjects,
    tasks: foundTasks.map(({ key, number, ...t }) => ({ ...t, code: `${key}-${number}` })),
  };
}
