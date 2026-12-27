import { addDays, type Column, type Priority, type TaskCard } from "@karsa/shared";

export const LAYOUTS = ["papan", "daftar", "kalender", "gantt"] as const;
export type Layout = (typeof LAYOUTS)[number];
export type SortBy = "manual" | "priority" | "due" | "title";

export interface Filters {
  assignees: string[];
  priorities: Priority[];
  labels: string[];
  due: "all" | "late" | "week" | "none";
  /** Hanya yang menunggu tugas lain. Tidak ada untuk klien. */
  blocked?: boolean;
  /** Hanya di layar yang memuat beberapa proyek. */
  projects?: string[];
}
export interface ViewOptions extends Filters {
  layout: Layout;
  subtasks: boolean;
  sort: SortBy;
}

export const DEFAULT_VIEW: ViewOptions = {
  layout: "papan",
  subtasks: true,
  sort: "manual",
  assignees: [],
  priorities: [],
  labels: [],
  due: "all",
};

/** Penanda "belum ada penanggung jawab" di saringan. */
export const NOBODY = "-";

const RANK: Record<Priority, number> = { urgent: 0, high: 1, medium: 2, low: 3, none: 4 };

export function visibleTasks<T extends TaskCard>(tasks: T[], view: Filters & Pick<ViewOptions, "subtasks" | "sort">, query: string, today: string): T[] {
  const term = query.trim().toLowerCase();
  const weekEnd = addDays(today, 7);
  const shown = tasks.filter((t) => {
    if (t.parentId && !view.subtasks) return false;
    if (view.blocked && !t.blocked) return false;
    if (view.projects?.length && !view.projects.includes(t.projectId)) return false;
    if (term && !t.title.toLowerCase().includes(term) && !t.code.toLowerCase().includes(term)) return false;
    if (view.assignees.length) {
      const match = t.assigneeIds.some((id) => view.assignees.includes(id));
      if (!match && !(view.assignees.includes(NOBODY) && !t.assigneeIds.length)) return false;
    }
    if (view.priorities.length && !view.priorities.includes(t.priority)) return false;
    if (view.labels.length && !t.labelIds.some((id) => view.labels.includes(id))) return false;
    if (view.due === "none" && t.dueDate) return false;
    if (view.due === "late" && (t.done || !t.dueDate || t.dueDate >= today)) return false;
    if (view.due === "week" && (t.done || !t.dueDate || t.dueDate > weekEnd)) return false;
    return true;
  });
  if (view.sort === "priority") return shown.sort((a, b) => RANK[a.priority] - RANK[b.priority] || a.position - b.position);
  if (view.sort === "due")
    return shown.sort((a, b) => (a.dueDate ?? "9999").localeCompare(b.dueDate ?? "9999") || a.position - b.position);
  if (view.sort === "title") return shown.sort((a, b) => a.title.localeCompare(b.title, "id"));
  return shown.sort((a, b) => a.position - b.position);
}

/** Urut dibuatnya. Posisinya milik kolom, jadi berubah tiap subtugasnya dicentang. */
export const inOrder = <T extends Pick<TaskCard, "code">>(subtasks: T[]): T[] => {
  const number = (t: T) => Number(t.code.split("-").at(-1)) || Number.MAX_SAFE_INTEGER;
  return subtasks.toSorted((a, b) => number(a) - number(b));
};

/** Kolom subtugas yang perlu disebut. Belum mulai dan selesai sudah terbaca dari centangnya. */
export const stage = <C extends Pick<Column, "id">>(subtask: Pick<TaskCard, "columnId" | "done">, columns: C[]): C | undefined =>
  subtask.done ? undefined : columns.slice(1).find((c) => c.id === subtask.columnId);

export interface Family<T> {
  task: T;
  subtasks: T[];
}
/** Tugas utama beserta subtugasnya, urutannya tetap. Subtugas yang induknya tidak ikut tampil berdiri sendiri. */
export function families<T extends TaskCard>(tasks: T[]): Family<T>[] {
  const all = new Map(tasks.map((task) => [task.id, { task, subtasks: [] as T[] }]));
  const parentOf = (task: T) => (task.parentId ? all.get(task.parentId) : undefined);
  for (const task of inOrder(tasks)) parentOf(task)?.subtasks.push(task);
  return tasks.filter((task) => !parentOf(task)).map((task) => all.get(task.id)!);
}

/** Enam minggu kalender, mulai Senin. */
export function calendarDays(month: string): string[] {
  const first = `${month}-01`;
  const offset = (new Date(`${first}T00:00:00Z`).getUTCDay() + 6) % 7;
  return Array.from({ length: 42 }, (_, i) => addDays(first, i - offset));
}
