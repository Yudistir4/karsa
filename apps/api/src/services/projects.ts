import {
  columnInput,
  labelInput,
  localDate,
  projectInput,
  updateColumnInput,
  updateProjectInput,
  type Board,
  type Column,
  type Label,
  type Project,
  type PublicTimeline,
} from "@karsa/shared";
import { and, asc, count, eq, inArray, isNotNull, isNull, max, sql } from "drizzle-orm";
import {
  can,
  canManageProject,
  getSettings,
  isStaff,
  projectScope,
  requireManagedProject,
  requirePermission,
  requireProject,
  workCalendar,
  type Ctx,
  type ProjectRow,
  type User,
} from "../context.ts";
import type { Db } from "../db.ts";
import { AppError, notFound, parse } from "../lib/errors.ts";
import { publish } from "../lib/events.ts";
import { newSecret } from "../lib/ids.ts";
import { columns, labels, projectMembers, projectPins, projects, taskLabels, tasks } from "../schema.ts";
import { logActivity } from "./feed.ts";
import { projectLinks } from "./relations.ts";
import { assignableIds, finish, loadCards, lockProject, tellOutcome } from "./tasks.ts";

type ColumnRow = typeof columns.$inferSelect;

const DEFAULT_COLUMNS = [
  { name: "Belum mulai", icon: "todo", isDone: false },
  { name: "Dikerjakan", icon: "progress", isDone: false },
  { name: "Diperiksa", icon: "review", isDone: false },
  { name: "Selesai", icon: "done", isDone: true },
] as const;

const toColumn = (c: ColumnRow): Column => ({
  id: c.id,
  name: c.name,
  icon: c.icon,
  isDone: c.isDone,
  position: c.position,
});

type Totals = Pick<Project, "total" | "done" | "late">;

function toProject(p: ProjectRow, totals: Totals | undefined, pins: Set<string>, user: User): Project {
  const canPublish = can(user, "projects.manage");
  return {
    id: p.id,
    name: p.name,
    key: p.key,
    description: p.description,
    color: p.color,
    archived: p.archived,
    isPublic: p.publicToken !== null,
    publicToken: canPublish ? p.publicToken : null,
    pinned: pins.has(p.id),
    canManage: canManageProject(user, p),
    canPublish,
    total: totals?.total ?? 0,
    done: totals?.done ?? 0,
    late: totals?.late ?? 0,
  };
}

/** Kemajuan dihitung dari tugas utama di papan; backlog dan subtugas tidak ikut. */
async function progress(ctx: Ctx, projectId?: string) {
  const { db } = ctx;
  const today = localDate(ctx.now, (await getSettings(db)).timezone);
  const rows = await db
    .select({
      projectId: tasks.projectId,
      isDone: columns.isDone,
      n: count(),
      past: sql<number>`(count(*) filter (where ${tasks.dueDate} < ${today}))::int`,
    })
    .from(tasks)
    .innerJoin(columns, eq(columns.id, tasks.columnId))
    .where(and(isNull(tasks.parentId), projectId ? eq(tasks.projectId, projectId) : undefined))
    .groupBy(tasks.projectId, columns.isDone);
  const out = new Map<string, Totals>();
  for (const row of rows) {
    const entry = out.get(row.projectId) ?? { total: 0, done: 0, late: 0 };
    entry.total += row.n;
    if (row.isDone) entry.done += row.n;
    else entry.late += row.past;
    out.set(row.projectId, entry);
  }
  return out;
}

async function pinsOf({ db, user }: Ctx): Promise<Set<string>> {
  const rows = await db.select({ id: projectPins.projectId }).from(projectPins).where(eq(projectPins.userId, user.id));
  return new Set(rows.map((r) => r.id));
}

/** Hanya mengubah urutan di menu orang itu sendiri. */
export async function pinProject(ctx: Ctx, projectId: string, pinned: boolean): Promise<void> {
  await requireProject(ctx, projectId);
  const pin = { projectId, userId: ctx.user.id };
  if (pinned) await ctx.db.insert(projectPins).values(pin).onConflictDoNothing();
  else await ctx.db.delete(projectPins).where(and(eq(projectPins.projectId, projectId), eq(projectPins.userId, ctx.user.id)));
}

/** Yang disematkan di atas, lalu menurut kapan dibuatnya. */
export async function listProjects(ctx: Ctx): Promise<Project[]> {
  const [rows, scope, pins, totals] = await Promise.all([
    ctx.db.select().from(projects).orderBy(asc(projects.createdAt)),
    projectScope(ctx.db, ctx.user),
    pinsOf(ctx),
    progress(ctx),
  ]);
  return rows
    .filter((p) => !scope || scope.has(p.id))
    .map((p) => toProject(p, totals.get(p.id), pins, ctx.user))
    .sort((a, b) => Number(b.pinned) - Number(a.pinned));
}

export async function listColumns(db: Db, projectId: string): Promise<ColumnRow[]> {
  return db.select().from(columns).where(eq(columns.projectId, projectId)).orderBy(asc(columns.position));
}

export async function getBoard(ctx: Ctx, projectId: string): Promise<Board> {
  const project = await requireProject(ctx, projectId);
  const staff = isStaff(ctx.user);
  const [cols, cards, totals, pins, links, assignable, calendar] = await Promise.all([
    listColumns(ctx.db, projectId),
    loadCards(ctx, eq(tasks.projectId, projectId)),
    progress(ctx, projectId),
    pinsOf(ctx),
    // Kaitan antar tugas urusan dalam tim, sama seperti di panel tugasnya.
    staff ? projectLinks(ctx.db, projectId) : [],
    staff ? assignableIds(ctx.db, projectId) : [],
    workCalendar(ctx.db),
  ]);
  return {
    project: toProject(project, totals.get(projectId), pins, ctx.user),
    columns: cols.map(toColumn),
    tasks: cards,
    links,
    assignableIds: assignable,
    calendar,
  };
}

/** "Website Klien" jadi WK, "Gudang" jadi GUD. Kalau sudah dipakai, ditambah angka. */
function suggestKey(name: string, taken: Set<string>): string {
  const words = name.toUpperCase().replace(/[^A-Z0-9 ]/g, "").split(/\s+/).filter(Boolean);
  let base = words.length > 1 ? words.map((w) => w[0]).join("").slice(0, 4) : (words[0] ?? "").slice(0, 3);
  if (!/^[A-Z]/.test(base)) base = `P${base}`;
  if (base.length < 2) base = `${base}R`;
  if (!taken.has(base)) return base;
  for (let i = 2; ; i++) if (!taken.has(`${base}${i}`)) return `${base}${i}`;
}

export async function createProject(ctx: Ctx, input: unknown): Promise<{ id: string }> {
  requirePermission(ctx, "projects.create");
  const { columns: wanted = DEFAULT_COLUMNS, ...data } = parse(projectInput, input);
  const id = await ctx.db.transaction(async (tx) => {
    // Antre, supaya dua proyek yang dibuat bersamaan tidak memilih kode yang sama.
    await tx.execute(sql`select pg_advisory_xact_lock(20260105)`);
    const taken = new Set((await tx.select({ key: projects.key }).from(projects)).map((p) => p.key));
    if (data.key && taken.has(data.key)) throw new AppError(409, `Kode ${data.key} sudah dipakai proyek lain`);
    const [project] = await tx
      .insert(projects)
      .values({ ...data, key: data.key ?? suggestKey(data.name, taken), createdBy: ctx.user.id })
      .returning({ id: projects.id });
    const projectId = project!.id;
    await tx.insert(columns).values(wanted.map((c, position) => ({ ...c, projectId, position })));
    // Anggota yang aksesnya terbatas tetap bisa membuka proyek buatannya sendiri.
    if ((await projectScope(tx, ctx.user)) !== null)
      await tx.insert(projectMembers).values({ projectId, userId: ctx.user.id });
    await logActivity(tx, ctx, { projectId, text: "membuat proyek ini" });
    return projectId;
  });
  publish({ type: "projects" });
  return { id };
}

export async function updateProject(ctx: Ctx, projectId: string, input: unknown): Promise<void> {
  const project = await requireManagedProject(ctx, projectId);
  const { isPublic, ...patch }: Partial<ProjectRow> & { isPublic?: boolean | undefined } = parse(updateProjectInput, input);
  if (isPublic !== undefined) {
    requirePermission(ctx, "projects.manage");
    // Mematikan link membuang kuncinya, jadi link lama tidak hidup lagi saat dinyalakan ulang.
    patch.publicToken = isPublic ? (project.publicToken ?? newSecret()) : null;
  }
  if (Object.keys(patch).length) await ctx.db.update(projects).set(patch).where(eq(projects.id, projectId));
  publish({ type: "projects" });
  publish({ type: "project", projectId });
}

export async function createColumn(ctx: Ctx, projectId: string, input: unknown): Promise<Column> {
  requireActive(await requireManagedProject(ctx, projectId));
  const data = parse(columnInput, input);
  const row = await ctx.db.transaction(async (tx) => {
    await lockProject(tx, projectId);
    const [last] = await tx.select({ at: max(columns.position) }).from(columns).where(eq(columns.projectId, projectId));
    const [created] = await tx
      .insert(columns)
      .values({ ...data, projectId, position: (last?.at ?? -1) + 1 })
      .returning();
    return created!;
  });
  publish({ type: "project", projectId });
  return toColumn(row);
}

function requireActive(project: ProjectRow): void {
  if (project.archived) throw new AppError(409, "Proyek ini sudah diarsipkan");
}

async function requireColumn(ctx: Ctx, columnId: string): Promise<{ column: ColumnRow; project: ProjectRow }> {
  const [column] = await ctx.db.select().from(columns).where(eq(columns.id, columnId));
  if (!column) throw notFound("Kolom");
  const project = await requireManagedProject(ctx, column.projectId);
  requireActive(project);
  return { column, project };
}

/** Semua kolom proyek, setelah perubahan lain di proyek itu selesai. */
async function lockColumns(tx: Db, { projectId, id }: ColumnRow): Promise<ColumnRow[]> {
  await lockProject(tx, projectId);
  const all = await listColumns(tx, projectId);
  if (!all.some((c) => c.id === id)) throw notFound("Kolom");
  return all;
}

export async function updateColumn(ctx: Ctx, columnId: string, input: unknown): Promise<void> {
  const { column, project } = await requireColumn(ctx, columnId);
  const { index, ...patch } = parse(updateColumnInput, input);
  const outcomes = await ctx.db.transaction(async (tx) => {
    const all = await lockColumns(tx, column);
    const current = all.find((c) => c.id === columnId)!;
    if (Object.keys(patch).length) await tx.update(columns).set(patch).where(eq(columns.id, columnId));
    if (index !== undefined) {
      const order = all.filter((c) => c.id !== columnId);
      order.splice(index, 0, current);
      for (const [position, c] of order.entries())
        if (c.position !== position) await tx.update(columns).set({ position }).where(eq(columns.id, c.id));
    }
    if (!patch.isDone || current.isDone) return [];
    // Isinya ikut jadi selesai, jadi akibatnya sama dengan memindahkan tugasnya satu per satu.
    const inside = await tx.select().from(tasks).where(eq(tasks.columnId, columnId)).orderBy(asc(tasks.id)).for("no key update");
    const done = [];
    for (const task of inside) done.push(await finish(tx, ctx, project, task));
    return done;
  });
  publish({ type: "project", projectId: column.projectId });
  for (const outcome of outcomes) await tellOutcome(ctx, project, outcome);
}

export async function deleteColumn(ctx: Ctx, columnId: string): Promise<void> {
  const { column } = await requireColumn(ctx, columnId);
  await ctx.db.transaction(async (tx) => {
    const all = await lockColumns(tx, column);
    const [used] = await tx.select({ n: count() }).from(tasks).where(eq(tasks.columnId, columnId));
    if (used?.n) throw new AppError(409, `Pindahkan dulu ${used.n} tugas di kolom ini`);
    if (all.length <= 1) throw new AppError(409, "Proyek butuh minimal satu kolom");
    await tx.delete(columns).where(eq(columns.id, columnId));
  });
  publish({ type: "project", projectId: column.projectId });
}

export async function listLabels(ctx: Ctx): Promise<Label[]> {
  const rows = await ctx.db.select().from(labels).orderBy(asc(labels.name));
  const scope = isStaff(ctx.user) ? null : await projectScope(ctx.db, ctx.user);
  if (!scope) return rows;
  // Orang luar hanya menerima label yang menempel di tugas yang bisa dia buka; nama label lain urusan tim.
  const used = await ctx.db
    .selectDistinct({ id: taskLabels.labelId })
    .from(taskLabels)
    .innerJoin(tasks, eq(tasks.id, taskLabels.taskId))
    .where(inArray(tasks.projectId, [...scope]));
  return rows.filter((label) => used.some((u) => u.id === label.id));
}

/** Dibuat sambil mengisi tugas, atau dari pengaturan tim. */
export async function createLabel(ctx: Ctx, input: unknown): Promise<Label> {
  if (!can(ctx.user, "workspace.manage")) requirePermission(ctx, "tasks.edit");
  const [row] = await ctx.db.insert(labels).values(parse(labelInput, input)).onConflictDoNothing().returning();
  if (!row) throw new AppError(409, "Label dengan nama itu sudah ada");
  publish({ type: "workspace" });
  return row;
}

export async function deleteLabel(ctx: Ctx, id: string): Promise<void> {
  requirePermission(ctx, "workspace.manage");
  await ctx.db.delete(labels).where(eq(labels.id, id));
  publish({ type: "workspace" });
}

/** Isi halaman link klien. Sengaja tidak memuat nama anggota, komentar, deskripsi tugas, dan backlog. */
export async function publicTimeline(db: Db, token: string, now: Date): Promise<PublicTimeline> {
  const [project] = await db
    .select()
    .from(projects)
    .where(and(eq(projects.publicToken, token), eq(projects.archived, false)));
  if (!project) throw new AppError(404, "Link ini sudah tidak aktif");
  const [settings, calendar, cols, rows] = await Promise.all([
    getSettings(db),
    workCalendar(db),
    listColumns(db, project.id),
    db
      .select()
      .from(tasks)
      .where(and(eq(tasks.projectId, project.id), isNull(tasks.parentId), isNotNull(tasks.columnId)))
      .orderBy(asc(tasks.position)),
  ]);
  const doneColumns = new Set(cols.filter((c) => c.isDone).map((c) => c.id));
  const items = rows.map((t) => ({
    id: t.id,
    title: t.title,
    columnId: t.columnId!,
    startDate: t.startDate,
    dueDate: t.dueDate,
    done: doneColumns.has(t.columnId!),
  }));
  return {
    workspaceName: settings.workspaceName,
    projectName: project.name,
    description: project.description,
    color: project.color,
    today: localDate(now, settings.timezone),
    total: items.length,
    done: items.filter((t) => t.done).length,
    columns: cols.map(toColumn),
    tasks: items,
    calendar,
  };
}
