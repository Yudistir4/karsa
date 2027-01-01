import { addDays, RECENT_DAYS, type Column, type ColumnIcon, type MyTask, type ProjectColumn } from "@karsa/shared";

const NAMES: Record<ColumnIcon, string> = { todo: "Belum mulai", progress: "Dikerjakan", pause: "Ditunda", review: "Diperiksa", flag: "Penting", done: "Selesai" };
const ORDER = Object.keys(NAMES) as ColumnIcon[];

/**
 * Lajur tempat sebuah kolom ditaruh di papan semua proyek. Nama kolom tiap proyek bisa berbeda, jadi yang dipakai
 * jenisnya. Yang menentukan selesai atau belum adalah isDone; gambarnya hanya hiasan.
 */
export const laneOf = ({ icon, isDone }: Pick<Column, "icon" | "isDone">): ColumnIcon => (isDone ? "done" : icon === "done" ? "review" : icon);

/** Lajur yang dipakai sedikitnya satu proyek. Namanya ikut nama yang paling banyak dipakai. */
export function boardLanes(columns: Column[]): Column[] {
  return ORDER.flatMap((icon, position) => {
    const names = columns.filter((c) => laneOf(c) === icon).map((c) => c.name);
    if (!names.length) return [];
    const count = (name: string) => names.filter((n) => n === name).length;
    const name = [NAMES[icon], ...names].reduce((best, n) => (count(n) > count(best) ? n : best));
    return [{ id: icon, name, icon, isDone: icon === "done", position }];
  });
}

/** Kolom pertama proyek itu di sebuah lajur. undefined = proyeknya tidak punya kolom sejenis. */
export const columnIn = <C extends Column>(columns: C[], lane: string): C | undefined => columns.find((c) => laneOf(c) === lane);

export function columnsByProject(columns: ProjectColumn[]): Map<string, ProjectColumn[]> {
  const out = new Map<string, ProjectColumn[]>();
  for (const column of columns) out.set(column.projectId, [...(out.get(column.projectId) ?? []), column]);
  return out;
}

/** Yang tampil di papan: tanpa backlog dan yang sudah lama selesai. Yang terakhir selesai di atas; `tasks` sudah urut tenggat. */
export function boardCards(tasks: MyTask[], today: string): MyTask[] {
  const since = addDays(today, -RECENT_DAYS);
  const placed = tasks.filter((t) => t.columnId !== null);
  // Yang baru saja dicentang belum dapat tanggal dari server.
  const at = (t: MyTask) => t.finishedOn ?? "9";
  return [...placed.filter((t) => !t.done), ...placed.filter((t) => t.done && at(t) >= since).sort((a, b) => at(b).localeCompare(at(a)))];
}
