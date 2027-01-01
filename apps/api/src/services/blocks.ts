import {
  addDays,
  blockInput,
  diffDays,
  findAwayClashes,
  findOverlaps,
  findWaits,
  localDate,
  rangeQuery,
  readCalendar,
  RECENT_DAYS,
  toClock,
  toMinutes,
  updateBlockInput,
  type AllTasks,
  type ProjectColumn,
  type WorkBlock,
} from "@karsa/shared";
import { and, asc, eq, gte, inArray, lte, sql, type SQL } from "drizzle-orm";
import { can, getSettings, loadUser, loadUsers, isStaff, projectScope, requireStaff, workCalendar, type Ctx } from "../context.ts";
import type { Db } from "../db.ts";
import { AppError, forbidden, notFound, parse } from "../lib/errors.ts";
import { publish } from "../lib/events.ts";
import { columns, projects, tasks, workBlocks } from "../schema.ts";
import { listAway } from "./leaves.ts";
import { linksAmong } from "./relations.ts";
import { canBeAssigned, findTask, listTasks, recentlyDone, withFinish } from "./tasks.ts";

const MAX_RANGE_DAYS = 62;
const MAX_PER_DAY = 40;
const BLOCK = "Jadwal";
const ARCHIVED = "Proyek ini sudah diarsipkan";

/** Jam lain setelah ini, untuk tugas dan orang yang sama: "2027-01-04 540". */
const nextSession = sql<string | null>`(
  select later.date::text || ' ' || later.start_min from work_blocks later
  where later.task_id = ${workBlocks.taskId} and later.user_id = ${workBlocks.userId}
    and (later.date, later.start_min) > (${workBlocks.date}, ${workBlocks.startMin})
  order by later.date, later.start_min limit 1
)`;
const sessionAt = (text: string): NonNullable<WorkBlock["next"]> => {
  const [date, start] = text.split(" ");
  return { date: date!, start: toClock(Number(start)) };
};

const blockRows = (db: Db, where: SQL | undefined) =>
  db
    .select({ block: workBlocks, next: nextSession, task: { id: tasks.id, number: tasks.number, title: tasks.title, dueDate: tasks.dueDate }, done: columns.isDone, project: projects })
    .from(workBlocks)
    .innerJoin(tasks, eq(tasks.id, workBlocks.taskId))
    .innerJoin(projects, eq(projects.id, tasks.projectId))
    .leftJoin(columns, eq(columns.id, tasks.columnId))
    .where(where)
    .orderBy(asc(workBlocks.date), asc(workBlocks.startMin), asc(workBlocks.createdAt));
type BlockRow = Awaited<ReturnType<typeof blockRows>>[number];

/** Yang proyeknya tidak boleh dibuka tetap ikut, tanpa isinya: jamnya memang terisi. */
const toBlock = ({ block, next, task, done, project }: BlockRow, scope: Set<string> | null): WorkBlock => ({
  id: block.id,
  userId: block.userId,
  date: block.date,
  start: toClock(block.startMin),
  end: toClock(block.endMin),
  task:
    scope && !scope.has(project.id)
      ? null
      : {
          id: task.id,
          code: `${project.key}-${task.number}`,
          title: task.title,
          done: done === true,
          dueDate: task.dueDate,
          projectId: project.id,
          projectName: project.name,
          projectColor: project.color,
        },
  ...(next && !(scope && !scope.has(project.id)) && { next: sessionAt(next) }),
});

/** Jadwal per jam satu tim di sebuah rentang. */
export async function listBlocks(ctx: Ctx, input: unknown): Promise<WorkBlock[]> {
  requireStaff(ctx);
  const { from, to } = parse(rangeQuery, input);
  if (diffDays(from, to) >= MAX_RANGE_DAYS) throw new AppError(400, `Maksimal ${MAX_RANGE_DAYS} hari sekali lihat`);
  const [rows, scope] = await Promise.all([
    blockRows(ctx.db, and(gte(workBlocks.date, from), lte(workBlocks.date, to), eq(projects.archived, false))),
    projectScope(ctx.db, ctx.user),
  ]);
  return rows.map((row) => toBlock(row, scope));
}

export async function taskBlocks(ctx: Ctx, taskId: string): Promise<WorkBlock[]> {
  requireStaff(ctx);
  await findTask(ctx, taskId);
  return (await blockRows(ctx.db, eq(workBlocks.taskId, taskId))).map((row) => toBlock(row, null));
}

/** Jadwal sendiri boleh diatur siapa pun di tim. Jadwal orang lain mengikuti hak mengubah tugas. */
async function requirePlanner(ctx: Ctx, userId: string, projectId: string): Promise<void> {
  if (userId === ctx.user.id) return;
  if (!can(ctx.user, "tasks.edit")) throw forbidden("Peranmu hanya bisa mengatur jadwalmu sendiri");
  const person = await loadUser(ctx.db, userId);
  if (!person) throw notFound("Anggota");
  if (!(await canBeAssigned(ctx.db, person, projectId))) throw new AppError(400, `${person.name} tidak bisa membuka proyek ini`);
}

async function checkRoom(ctx: Ctx, userId: string, date: string): Promise<void> {
  const count = await ctx.db.$count(workBlocks, and(eq(workBlocks.userId, userId), eq(workBlocks.date, date)));
  if (count >= MAX_PER_DAY) throw new AppError(400, `Maksimal ${MAX_PER_DAY} jadwal per orang dalam sehari`);
}

export async function createBlock(ctx: Ctx, input: unknown): Promise<WorkBlock> {
  requireStaff(ctx);
  const { taskId, date, start, end, userId = ctx.user.id } = parse(blockInput, input);
  const { project } = await findTask(ctx, taskId);
  if (project.archived) throw new AppError(409, ARCHIVED);
  await requirePlanner(ctx, userId, project.id);
  await checkRoom(ctx, userId, date);
  const [row] = await ctx.db
    .insert(workBlocks)
    .values({ taskId, userId, date, startMin: toMinutes(start), endMin: toMinutes(end), createdAt: ctx.now })
    .returning({ id: workBlocks.id });
  publish({ type: "plan" });
  return toBlock((await blockRows(ctx.db, eq(workBlocks.id, row!.id)))[0]!, null);
}

/** Milik sendiri selalu ketemu, juga setelah proyeknya tidak bisa dibuka lagi, supaya masih bisa dihapus. */
async function findBlock(ctx: Ctx, id: string): Promise<BlockRow> {
  requireStaff(ctx);
  const [[row], scope] = await Promise.all([blockRows(ctx.db, eq(workBlocks.id, id)), projectScope(ctx.db, ctx.user)]);
  if (!row) throw notFound(BLOCK);
  if (row.block.userId === ctx.user.id) return row;
  if (scope && !scope.has(row.project.id)) throw notFound(BLOCK);
  if (!can(ctx.user, "tasks.edit")) throw forbidden("Peranmu hanya bisa mengatur jadwalmu sendiri");
  return row;
}

export async function updateBlock(ctx: Ctx, id: string, input: unknown): Promise<WorkBlock> {
  const { block, project } = await findBlock(ctx, id);
  const data = parse(updateBlockInput, input);
  await findTask(ctx, block.taskId);
  if (project.archived) throw new AppError(409, ARCHIVED);
  const userId = data.userId ?? block.userId;
  if (userId !== block.userId) await requirePlanner(ctx, userId, project.id);
  const next = {
    userId,
    date: data.date ?? block.date,
    startMin: data.start ? toMinutes(data.start) : block.startMin,
    endMin: data.end ? toMinutes(data.end) : block.endMin,
  };
  if (next.endMin <= next.startMin) throw new AppError(400, "Jam selesai harus setelah jam mulai");
  if (next.userId !== block.userId || next.date !== block.date) await checkRoom(ctx, next.userId, next.date);
  await ctx.db.update(workBlocks).set(next).where(eq(workBlocks.id, id));
  publish({ type: "plan" });
  return toBlock((await blockRows(ctx.db, eq(workBlocks.id, id)))[0]!, null);
}

export async function deleteBlock(ctx: Ctx, id: string): Promise<void> {
  await findBlock(ctx, id);
  await ctx.db.delete(workBlocks).where(eq(workBlocks.id, id));
  publish({ type: "plan" });
}

const MAX_DONE = 200;

/** Semua tugas yang belum selesai, atau yang terakhir selesai. */
export async function allTasks(ctx: Ctx, done: boolean): Promise<AllTasks> {
  requireStaff(ctx);
  const [found, calendar, columns] = await Promise.all([listTasks(ctx, { done }), workCalendar(ctx.db), allColumns(ctx)]);
  if (done) return { tasks: (await withFinish(ctx, found)).slice(0, MAX_DONE), links: [], columns, calendar };
  return { tasks: found, links: await linksAmong(ctx.db, found.map((t) => t.id)), columns, calendar };
}

/** Isi papan semua proyek: yang belum selesai dan yang baru selesai. Subtugas yang sudah lama selesai ikut, untuk kartu induknya. */
export async function boardTasks(ctx: Ctx): Promise<AllTasks> {
  const since = new Date(ctx.now.getTime() - (RECENT_DAYS + 1) * 86_400_000);
  const [open, done] = await Promise.all([allTasks(ctx, false), recentlyDone(ctx, since)]);
  return { ...open, tasks: [...open.tasks, ...done] };
}

async function allColumns(ctx: Ctx): Promise<ProjectColumn[]> {
  const scope = await projectScope(ctx.db, ctx.user);
  if (scope && !scope.size) return [];
  const rows = await ctx.db
    .select({ column: columns })
    .from(columns)
    .innerJoin(projects, eq(projects.id, columns.projectId))
    .where(and(eq(projects.archived, false), scope ? inArray(projects.id, [...scope]) : undefined))
    .orderBy(asc(projects.createdAt), asc(columns.projectId), asc(columns.position));
  return rows.map(({ column: { id, projectId, name, icon, isDone, position } }) => ({ id, projectId, name, icon, isDone, position }));
}

/** Sejauh apa ke depan bentrok jam dan cuti diperiksa. */
const LOOK_AHEAD = MAX_RANGE_DAYS - 1;

/** Satu orang di tim berarti tugas yang belum ada orangnya pasti dikerjakan dia. */
export async function onlyPerson(db: Db): Promise<string | undefined> {
  const staff = (await loadUsers(db)).filter((u) => u.active && isStaff(u));
  return staff.length === 1 ? staff[0]!.id : undefined;
}

/** Jadwal yang bentrok mulai hari ini, dari semua proyek yang bisa dibuka. */
export async function clashes(ctx: Ctx) {
  const today = localDate(ctx.now, (await getSettings(ctx.db)).timezone);
  const range = { from: today, to: addDays(today, LOOK_AHEAD) };
  const [{ tasks: open, links, calendar }, away, blocks, alone] = await Promise.all([
    allTasks(ctx, false),
    listAway(ctx, range),
    listBlocks(ctx, range),
    onlyPerson(ctx.db),
  ]);
  const workdays = readCalendar(calendar);
  const hours = blocks.flatMap(({ task, ...b }) => (task ? [{ ...b, taskId: task.id }] : []));
  const byId = new Map(open.map((t) => [t.id, t]));
  const brief = (id: string) => {
    const { code, title, projectName, startDate, dueDate, priority, estimateMin } = byId.get(id)!;
    return { code, title, projectName, startDate, dueDate, priority, estimateMin };
  };
  return {
    overlaps: findOverlaps(open, { workdays, today, hours, alone }).map(({ taskIds, days: _, ...o }) => ({ ...o, tasks: taskIds.map(brief) })),
    away: findAwayClashes(open, away, { workdays, today }).map(({ taskId, ...a }) => ({ ...a, task: brief(taskId) })),
    order: [...findWaits(open, links)].flatMap(([id, { clash }]) => (clash ? [{ task: brief(id), startsBefore: brief(clash.id) }] : [])),
  };
}
