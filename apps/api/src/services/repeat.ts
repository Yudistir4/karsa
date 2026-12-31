import { addDays, daysOfMonth, describeRepeat, diffDays, keptSlot, localDate, nextRepeat, readableDate, type RepeatRule } from "@karsa/shared";
import { and, asc, eq, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import { getSettings, loadUser, loadUsers, type Ctx, type ProjectRow } from "../context.ts";
import type { Db } from "../db.ts";
import { AppError } from "../lib/errors.ts";
import { publish } from "../lib/events.ts";
import { newId } from "../lib/ids.ts";
import { columns, projects, taskAssignees, taskLabels, tasks, users } from "../schema.ts";
import { logActivity } from "./feed.ts";
import { bottomPosition, canBeAssigned, holdPeople, lockProject, takeNumbers } from "./tasks.ts";

type TaskRow = typeof tasks.$inferSelect;

/** Rapikan aturan sebelum disimpan. `before` = isi tugasnya sebelum diubah, kalau tugasnya sudah ada. */
export function cleanRepeat(
  rule: RepeatRule,
  task: { parentId: string | null; dueDate: string | null },
  before?: Pick<TaskRow, "dueDate" | "repeat">,
): RepeatRule {
  if (task.parentId) throw new AppError(400, "Subtugas tidak bisa berulang sendiri. Atur di tugas utamanya.");
  if (!task.dueDate) throw new AppError(400, "Isi tenggatnya dulu supaya tugas ini bisa berulang");
  const saved = before?.repeat && before.dueDate ? { rule: before.repeat, due: before.dueDate } : null;
  // Tanggalnya tidak disebutkan: selama tenggatnya tidak dipindah, yang lama dipertahankan. Tugas tanggal 31 yang sedang jatuh di 28 Feb tetap 31.
  const from = saved?.due === task.dueDate && saved.rule.unit === "month" ? saved.rule : {};
  const tidy = (days: number[]) => [...new Set(days)].sort((a, b) => a - b);
  const clean: RepeatRule = {
    every: rule.every,
    unit: rule.unit,
    ...(rule.unit === "week" && rule.weekdays?.length ? { weekdays: tidy(rule.weekdays) } : {}),
    ...(rule.unit === "month" ? { monthDays: tidy(daysOfMonth({ ...from, ...rule }, rule.slot ?? task.dueDate)) } : {}),
    ...(rule.until ? { until: rule.until } : {}),
  };
  const slot = rule.slot ?? (saved ? keptSlot(clean, saved, task.dueDate) : undefined);
  if (rule.until && rule.until < (slot ?? task.dueDate))
    throw new AppError(400, `Pengulangannya berhenti ${readableDate(rule.until)}, sebelum tenggat tugas ini`);
  return slot && slot !== task.dueDate ? { ...clean, slot } : clean;
}

/** Untuk riwayat: "setiap minggu, Senin dan Kamis, sampai 31 Des 2026". Kosong = tidak berulang. */
export function repeatText(rule: RepeatRule | null): string {
  if (!rule) return "";
  const text = describeRepeat(rule);
  return text.charAt(0).toLowerCase() + text.slice(1) + (rule.until ? `, sampai ${readableDate(rule.until)}` : "");
}

/** Tugas pengganti yang dibuat otomatis, untuk dikabarkan ke yang menyelesaikan. */
export interface NextTask {
  id: string;
  code: string;
  dueDate: string;
}

/**
 * Buat tugas berikutnya dari tugas berulang yang baru selesai. Harus di dalam transaksi yang menyelesaikannya.
 * null = tidak berulang, atau jadwalnya sudah habis.
 */
export async function createNext(
  tx: Db,
  ctx: Ctx,
  project: ProjectRow,
  taskId: string,
): Promise<{ next: NextTask; title: string; assigneeIds: string[] } | null> {
  const [task] = await tx.select().from(tasks).where(eq(tasks.id, taskId));
  if (!task?.repeat || !task.dueDate) return null;
  // Aturannya diambil dari tugas lama, dan hanya satu yang bisa mengambilnya. Jadi menyelesaikan tugas yang sama
  // dua kali, bergantian atau bersamaan, tidak pernah membuat dua pengganti.
  const claimed = await tx
    .update(tasks)
    .set({ repeat: null })
    .where(and(eq(tasks.id, taskId), isNotNull(tasks.repeat)))
    .returning({ id: tasks.id });
  const today = localDate(ctx.now, (await getSettings(tx)).timezone);
  const dueDate = nextRepeat(task.repeat, task.dueDate, today);
  if (!claimed.length || !dueDate) return null;

  // Urut nomor, bukan posisi: mencentang subtugas mengubah posisinya, dan urutan daftarnya tidak boleh ikut teracak.
  const subtasks = await tx.select().from(tasks).where(eq(tasks.parentId, taskId)).orderBy(asc(tasks.number));
  const nextId = newId();
  const copies = [{ id: nextId, source: task }, ...subtasks.map((source) => ({ id: newId(), source }))];
  const { slot: _, ...repeat } = task.repeat;
  const sourceIds = copies.map((c) => c.source.id);
  const [column] = await tx
    .select({ id: columns.id })
    .from(columns)
    .where(and(eq(columns.projectId, project.id), eq(columns.isDone, false)))
    .orderBy(asc(columns.position))
    .limit(1);
  const columnId = column?.id ?? null;
  const number = await takeNumbers(tx, project.id, copies.length);
  const position = await bottomPosition(tx, project.id, columnId);
  const shift = diffDays(task.dueDate, dueDate);
  const shifted = (date: string | null) => date && addDays(date, shift);

  await tx.insert(tasks).values(
    copies.map(({ id, source }, i) => ({
      id,
      projectId: project.id,
      columnId,
      parentId: id === nextId ? null : nextId,
      number: number + i,
      title: source.title,
      description: source.description,
      priority: source.priority,
      startDate: shifted(source.startDate),
      dueDate: shifted(source.dueDate),
      position: position + i * 1024,
      estimateMin: source.estimateMin,
      repeat: id === nextId ? repeat : null,
      createdBy: source.createdBy,
      createdAt: ctx.now,
      updatedAt: ctx.now,
    })),
  );

  const assigned = await tx.select().from(taskAssignees).where(inArray(taskAssignees.taskId, sourceIds));
  const allowed = new Set<string>();
  const people = [...new Set(assigned.map((a) => a.userId))];
  if (people.length) await holdPeople(tx, people);
  for (const person of await loadUsers(tx, inArray(users.id, people)))
    if (await canBeAssigned(tx, person, project.id)) allowed.add(person.id);
  const labelled = await tx.select().from(taskLabels).where(inArray(taskLabels.taskId, sourceIds));
  const copyOf = new Map(copies.map((c) => [c.source.id, c.id]));
  const newAssignees = assigned.filter((a) => allowed.has(a.userId)).map((a) => ({ ...a, taskId: copyOf.get(a.taskId)! }));
  const newLabels = labelled.map((l) => ({ ...l, taskId: copyOf.get(l.taskId)! }));
  if (newAssignees.length) await tx.insert(taskAssignees).values(newAssignees);
  if (newLabels.length) await tx.insert(taskLabels).values(newLabels);

  await logActivity(tx, ctx, { projectId: project.id, taskId: nextId, text: `dibuat otomatis dari ${project.key}-${task.number}` });
  return {
    next: { id: nextId, code: `${project.key}-${number}`, dueDate },
    title: task.title,
    assigneeIds: newAssignees.map((a) => a.userId),
  };
}

/**
 * Yang bulanan tetap muncul lagi walau yang lama belum dicentang, begitu tanggal aslinya lewat. Gajian bulan ini yang lupa
 * dicentang tidak boleh membuat gajian berikutnya hilang. Yang harian dan mingguan menunggu dicentang, supaya tidak menumpuk.
 */
export async function createMissed(db: Db, now: Date): Promise<void> {
  const today = localDate(now, (await getSettings(db)).timezone);
  const late = await db
    .select({ id: tasks.id, createdBy: tasks.createdBy, project: projects })
    .from(tasks)
    .innerJoin(projects, eq(projects.id, tasks.projectId))
    .leftJoin(columns, eq(columns.id, tasks.columnId))
    .where(
      and(
        sql`${tasks.repeat} ->> 'unit' = 'month'`,
        sql`coalesce(${tasks.repeat} ->> 'slot', ${tasks.dueDate}::text) < ${today}`,
        eq(projects.archived, false),
        or(isNull(columns.id), eq(columns.isDone, false)),
      ),
    );
  for (const { id, createdBy, project } of late) {
    const user = await loadUser(db, createdBy);
    if (!user) continue;
    const made = await db.transaction(async (tx) => {
      await lockProject(tx, project.id);
      // Bisa saja baru dipindah ke proyek lain. Giliran berikutnya yang mengurusnya.
      const [here] = await tx.select({ id: tasks.id }).from(tasks).where(and(eq(tasks.id, id), eq(tasks.projectId, project.id)));
      return here ? createNext(tx, { db: tx, user, now }, project, id) : null;
    });
    if (made) publish({ type: "project", projectId: project.id });
  }
}
