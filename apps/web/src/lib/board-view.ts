import { addDays, diffDays, type Priority, type TaskCard } from "@karsa/shared";

export const LAYOUTS = ["papan", "daftar", "kalender", "gantt"] as const;
export type Layout = (typeof LAYOUTS)[number];
export type SortBy = "manual" | "priority" | "due" | "title";

export interface ViewOptions {
  layout: Layout;
  subtasks: boolean;
  sort: SortBy;
  assignees: string[];
  priorities: Priority[];
  labels: string[];
  due: "all" | "late" | "week" | "none";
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

export const activeFilters = (v: ViewOptions) =>
  v.assignees.length + v.priorities.length + v.labels.length + (v.due === "all" ? 0 : 1);

const RANK: Record<Priority, number> = { urgent: 0, high: 1, medium: 2, low: 3, none: 4 };

export function visibleTasks(tasks: TaskCard[], view: ViewOptions, query: string, today: string): TaskCard[] {
  const term = query.trim().toLowerCase();
  const weekEnd = addDays(today, 7);
  const shown = tasks.filter((t) => {
    if (t.parentId && !view.subtasks) return false;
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

export interface Dated {
  startDate: string | null;
  dueDate: string | null;
}

/** Rentang satu tugas. Kalau hanya punya satu tanggal, dianggap satu hari. */
export function span(task: Dated): { start: string; end: string } | null {
  const start = task.startDate ?? task.dueDate;
  const end = task.dueDate ?? task.startDate;
  return start && end ? { start, end } : null;
}

/** Rentang hari yang ditampilkan Gantt: semua tugas dan hari ini, dengan sedikit ruang di kanan-kiri. */
export function ganttRange(tasks: Dated[], today: string, minDays: number): { start: string; days: number } {
  let start = today;
  let end = today;
  for (const task of tasks) {
    const s = span(task);
    if (!s) continue;
    if (s.start < start) start = s.start;
    if (s.end > end) end = s.end;
  }
  start = addDays(start, -4);
  return { start, days: Math.max(diffDays(start, end) + 10, minDays) };
}

/** Hasil menggeser balok: seluruhnya, ujung kiri, atau ujung kanan. */
export function dragSpan(
  original: { start: string; end: string },
  part: "move" | "start" | "end",
  days: number,
): { start: string; end: string } {
  if (part === "move") return { start: addDays(original.start, days), end: addDays(original.end, days) };
  if (part === "start") {
    const start = addDays(original.start, days);
    return { start: start > original.end ? original.end : start, end: original.end };
  }
  const end = addDays(original.end, days);
  return { start: original.start, end: end < original.start ? original.start : end };
}

/** Enam minggu kalender, mulai Senin. */
export function calendarDays(month: string): string[] {
  const first = `${month}-01`;
  const offset = (new Date(`${first}T00:00:00Z`).getUTCDay() + 6) % 7;
  return Array.from({ length: 42 }, (_, i) => addDays(first, i - offset));
}
