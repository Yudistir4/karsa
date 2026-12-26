import { addDays, diffDays, findWaits, taskSpan as span, type DayLoad, type Overlap, type Span, type Workdays } from "@karsa/shared";

export { findWaits, span, type Span };

export interface GanttTask {
  id: string;
  title: string;
  code?: string;
  columnId?: string | null;
  parentId?: string | null;
  startDate: string | null;
  dueDate: string | null;
  done: boolean;
  blocked?: boolean;
  assigneeIds?: string[];
  subtaskDone?: number;
  subtaskTotal?: number;
  /** Dalam menit. Dipakai menebak lamanya saat tugas pertama kali dijadwalkan. */
  estimateMin?: number | null;
  /** Hanya diisi di layar yang memuat beberapa proyek. */
  projectId?: string;
  projectName?: string;
}
export type Dates = Pick<GanttTask, "startDate" | "dueDate">;

export type Part = "move" | "start" | "end" | "new";

/** Hasil menggeser balok (seluruhnya atau salah satu ujungnya), atau menarik balok baru dari hari `start`. */
export function dragSpan({ start, end }: Span, part: Part, days: number): Span {
  if (part === "move") return { start: addDays(start, days), end: addDays(end, days) };
  if (part === "new") {
    const other = addDays(start, days);
    return days < 0 ? { start: other, end: start } : { start, end: other };
  }
  if (part === "start") {
    const next = addDays(start, days);
    return { start: next > end ? end : next, end };
  }
  const next = addDays(end, days);
  return { start, end: next < start ? start : next };
}

/** Tanggal yang disimpan. Tugas yang tadinya hanya punya satu tanggal tetap begitu selama lamanya tidak diubah. */
export function toDates(before: Dates, part: Part, { start, end }: Span): Dates {
  if (part === "move" && !before.startDate) return { startDate: null, dueDate: end };
  if (part === "move" && !before.dueDate) return { startDate: start, dueDate: null };
  return { startDate: start, dueDate: end };
}

/** Rentang yang ditampilkan: semua tugas dan hari ini, dengan ruang di kanan-kiri untuk menggeser. */
export function ganttRange(tasks: Dates[], today: string): Span {
  let [start, end] = [today, today];
  for (const task of tasks) {
    const s = span(task);
    if (!s) continue;
    if (s.start < start) start = s.start;
    if (s.end > end) end = s.end;
  }
  return { start: addDays(start, -7), end: addDays(end, 21) };
}

/**
 * Hari per detik saat bergulir sendiri di tepi. `depth` 0 di batas dalam, 1 di tepi layar.
 * Sengaja pelan: kalau tidak, jadwalnya terlanjur lewat sebelum sempat dilepas.
 */
export const edgeSpeed = (depth: number) => 2.5 + 5 * Math.min(1, Math.max(0, depth));

export interface RowOrder {
  dated: string[];
  /** Belum bertanggal saat pertama terlihat. Tetap di sini setelah dijadwalkan, supaya barisnya tidak lari dari bawah kursor. */
  undated: string[];
}

/**
 * Tugas yang sudah selesai dan jadwalnya sudah lewat. Karena urutannya menurut tanggal, tanpa dilipat semuanya
 * menumpuk di atas yang sedang dikerjakan. Induk dan subtugasnya selalu bersama: dilipat hanya kalau semuanya beres.
 */
export function pastTasks(tasks: GanttTask[], today: string): Set<string> {
  const ids = new Set(tasks.map((t) => t.id));
  const families = new Map<string, GanttTask[]>();
  for (const task of tasks) {
    const root = task.parentId && ids.has(task.parentId) ? task.parentId : task.id;
    families.set(root, [...(families.get(root) ?? []), task]);
  }
  const past = (t: GanttTask) => t.done && (span(t)?.end ?? "") < today;
  const found = [...families.values()].filter((family) => family.some((t) => span(t)) && family.every(past));
  return new Set(found.flat().map((t) => t.id));
}
/** Dua atau tiga baris belum mengganggu, jadi dibiarkan. */
export const PAST_LIMIT = 3;

/** Baris lama tidak berpindah; yang baru disisipkan setelah tetangganya menurut urutan `natural`. */
function keep(before: string[], natural: string[]): string[] {
  const present = new Set(natural);
  const out = before.filter((id) => present.has(id));
  const known = new Set(out);
  natural.forEach((id, i) => {
    if (known.has(id)) return;
    known.add(id);
    out.splice(i ? out.indexOf(natural[i - 1]!) + 1 : 0, 0, id);
  });
  return out;
}

/** Urut tanggal mulai, dengan subtugas tepat di bawah induknya. */
export function rowOrder(tasks: GanttTask[], before: RowOrder = { dated: [], undated: [] }): RowOrder {
  const placed = new Map([...before.dated.map((id) => [id, true] as const), ...before.undated.map((id) => [id, false] as const)]);
  const isDated = (t: GanttTask) => placed.get(t.id) ?? span(t) !== null;
  const sort = (section: GanttTask[], byDate: boolean) => {
    const ids = new Set(section.map((t) => t.id));
    const sorted = byDate
      ? section.toSorted((a, b) => {
          const [x, y] = [span(a), span(b)];
          return (x?.start ?? "9").localeCompare(y?.start ?? "9") || (x?.end ?? "9").localeCompare(y?.end ?? "9");
        })
      : section;
    const childOf = (t: GanttTask) => (t.parentId && ids.has(t.parentId) ? t.parentId : null);
    return sorted.flatMap((t) => (childOf(t) ? [] : [t.id, ...sorted.filter((c) => childOf(c) === t.id).map((c) => c.id)]));
  };
  return {
    dated: keep(before.dated, sort(tasks.filter(isDated), true)),
    undated: keep(before.undated, sort(tasks.filter((t) => !isDated(t)), false)),
  };
}

export interface Bar {
  row: number;
  left: number;
  right: number;
}
type Point = [x: number, y: number];
const STUB = 8;
const CORNER = 4;

/**
 * Garis dari ujung kanan `from` ke ujung kiri `to`, hanya mendatar dan tegak. Kalau `to` mulai sebelum `from` berakhir,
 * garisnya memutar lewat celah di antara baris.
 */
export function linkPath(from: Bar, to: Bar, rowHeight: number): string {
  const [x1, y1] = [from.right, (from.row + 0.5) * rowHeight];
  const [x2, y2] = [to.left, (to.row + 0.5) * rowHeight];
  const gap = y2 + (y2 > y1 ? -0.45 : 0.45) * rowHeight;
  const bends: Point[] =
    x2 - x1 >= STUB * 2
      ? [[x1 + STUB, y1], [x1 + STUB, y2]]
      : [[x1 + STUB, y1], [x1 + STUB, gap], [x2 - STUB, gap], [x2 - STUB, y2]];
  const points: Point[] = [[x1, y1], ...bends, [x2 - 2, y2]];
  const towards = ([x, y]: Point, [tx, ty]: Point, by: number): Point => [x + Math.sign(tx - x) * by, y + Math.sign(ty - y) * by];
  const length = (a: Point, b: Point) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]);
  const corners = bends.map((point, i) => {
    const [before, after] = [points[i]!, points[i + 2]!];
    const radius = Math.min(CORNER, length(before, point) / 2, length(point, after) / 2);
    return `L${towards(point, before, radius)}Q${point} ${towards(point, after, radius)}`;
  });
  return `M${points[0]}${corners.join("")}L${points.at(-1)}`;
}
export const arrowHead = ({ left, row }: Bar, rowHeight: number) => `M${left - 5},${(row + 0.5) * rowHeight - 3.5}l5,3.5l-5,3.5z`;

/** Sepotong deret beban: beberapa hari berurutan dengan jumlah tugas yang sama. */
export interface LoadPart extends Span {
  taskIds: string[];
  crowded: boolean;
}
export function loadParts(days: DayLoad[]): LoadPart[] {
  const out: LoadPart[] = [];
  for (const { date, taskIds, crowded } of days) {
    const last = out.at(-1);
    if (last && addDays(last.end, 1) === date && last.crowded === (crowded !== null) && last.taskIds.join() === taskIds.join()) last.end = date;
    else out.push({ start: date, end: date, taskIds, crowded: crowded !== null });
  }
  return out;
}

/** Hari-hari sebuah tugas ikut bertumpuk, sebagai rentang. */
export function crowdedSpans(id: string, overlaps: Overlap[]): Span[] {
  const days = [...new Set(overlaps.flatMap((o) => o.days.filter((d) => d.taskIds.includes(id)).map((d) => d.date)))].sort();
  const out: Span[] = [];
  for (const day of days) {
    const last = out.at(-1);
    if (last && addDays(last.end, 1) === day) last.end = day;
    else out.push({ start: day, end: day });
  }
  return out;
}

/** Jadwal baru untuk tugas yang mulai sebelum yang ditunggunya selesai: hari kerja sesudahnya, dengan lama yang sama. */
export function afterBlocker(now: Span, blockerEnd: string, workdays: Workdays): Span {
  const start = workdays.finish(addDays(blockerEnd, 1), 1);
  return { start, end: workdays.finish(start, workdays.count(now.start, now.end)) };
}

/** Lama satu hari kerja saat menebak panjang tugas dari perkiraan waktunya. */
const DAY_MINUTES = 8 * 60;
export const guessDays = (estimateMin: number | null | undefined) => Math.min(30, Math.max(1, Math.ceil((estimateMin ?? 0) / DAY_MINUTES)));

export const daysIn = ({ start, end }: Span) => diffDays(start, end) + 1;
