import { type Workdays } from "./calendar.ts";
import { addDays, diffDays, toMinutes } from "./time.ts";

export interface Span {
  start: string;
  end: string;
}
export interface TaskDates {
  startDate: string | null;
  dueDate: string | null;
}

/** Rentang satu tugas. Kalau hanya punya satu tanggal, dianggap satu hari. */
export function taskSpan(task: TaskDates): Span | null {
  const start = task.startDate ?? task.dueDate;
  const end = task.dueDate ?? task.startDate;
  return start && end ? { start, end } : null;
}

/** Jam yang bertumpuk di hari yang sama. Yang selesai tepat saat yang lain mulai tidak bertumpuk. */
export const hoursOverlap = (a: { start: string; end: string }, b: { start: string; end: string }) => a.start < b.end && b.start < a.end;

export interface ClashTask extends TaskDates {
  id: string;
  title: string;
  parentId?: string | null;
  done: boolean;
  assigneeIds?: string[];
  /** Dalam menit. */
  estimateMin?: number | null;
}
/** Jam yang sudah disisihkan seseorang untuk sebuah tugas. */
export interface PlannedHours {
  taskId: string;
  userId: string;
  date: string;
  start: string;
  end: string;
}

/** Satu orang memegang beberapa tugas di hari-hari yang sama. */
export interface Overlap {
  userId: string;
  start: string;
  end: string;
  taskIds: string[];
  /** Paling banyak berapa tugas dalam sehari. */
  most: number;
  /** Yang bertumpuk di tiap harinya. Akhir pekan di tengahnya tidak ikut. */
  days: { date: string; taskIds: string[] }[];
}

export interface OverlapOptions<T> {
  workdays: Workdays;
  /** Yang sudah lewat tidak bisa diatur lagi, jadi dihitung mulai hari ini. */
  today: string;
  hours?: PlannedHours[];
  /** Lama kerja sehari. */
  dayMinutes?: number;
  /** Pemilik tugas yang belum ada orangnya, kalau timnya hanya satu orang. */
  alone?: string | undefined;
  /** Jadwal yang sedang digeser, sebelum disimpan. */
  spanOf?: (task: T) => Span | null;
}

/** Pekerjaan satu orang di satu hari. */
export interface DayLoad {
  date: string;
  taskIds: string[];
  /** Yang bertumpuk, atau null kalau harinya masih muat. */
  crowded: string[] | null;
}

/**
 * Pekerjaan tiap orang per hari, mulai hari ini. Dua tugas di hari yang sama tidak dianggap bertumpuk kalau lamanya
 * diketahui (dari jam yang disisihkan, atau perkiraannya dibagi rata) dan jumlahnya masih muat sehari.
 */
export function dailyLoad<T extends ClashTask>(tasks: T[], options: OverlapOptions<T>): Map<string, DayLoad[]> {
  const { workdays, today, hours = [], dayMinutes = 480, alone, spanOf = taskSpan } = options;
  interface Work {
    task: T;
    span: Span;
    days: number;
  }
  const byPerson = new Map<string, Work[]>();
  const open = new Set<string>();
  for (const task of tasks) {
    if (task.done) continue;
    open.add(task.id);
    const span = spanOf(task);
    if (!span || span.end < today) continue;
    const people = task.assigneeIds?.length ? task.assigneeIds : alone ? [alone] : [];
    const work = { task, span, days: workdays.count(span.start, span.end) };
    for (const id of people) byPerson.set(id, [...(byPerson.get(id) ?? []), work]);
  }
  const planned = new Map<string, PlannedHours[]>();
  const lastDay = new Map<string, string>();
  for (const h of hours) {
    if (h.date < today || !open.has(h.taskId)) continue;
    const key = `${h.userId}|${h.date}`;
    planned.set(key, [...(planned.get(key) ?? []), h]);
    if (!byPerson.has(h.userId)) byPerson.set(h.userId, []);
    if (h.date > (lastDay.get(h.userId) ?? "")) lastDay.set(h.userId, h.date);
  }

  const loadOn = (userId: string, works: Work[], date: string): DayLoad => {
    const mine = planned.get(`${userId}|${date}`) ?? [];
    const crowded = new Set(mine.flatMap((a) => (mine.some((b) => b !== a && hoursOverlap(a, b)) ? [a.taskId] : [])));
    let active = works.filter(({ span, days }) => span.start <= date && date <= span.end && (workdays.works(date) || days === 0));
    // Induk hanya wadah: yang dikerjakan subtugasnya.
    const parents = new Set(active.map((w) => w.task.parentId));
    active = active.filter((w) => !parents.has(w.task.id));
    if (active.length >= 2) {
      let total = 0;
      for (const { task, days } of active) {
        const set = mine.filter((h) => h.taskId === task.id).reduce((sum, h) => sum + toMinutes(h.end) - toMinutes(h.start), 0);
        total += set || (task.estimateMin ? task.estimateMin / Math.max(1, days) : Infinity);
      }
      if (total > dayMinutes) for (const { task } of active) crowded.add(task.id);
    }
    return { date, taskIds: [...new Set([...active.map((w) => w.task.id), ...mine.map((h) => h.taskId)])], crowded: crowded.size ? [...crowded] : null };
  };

  const out = new Map<string, DayLoad[]>();
  for (const [userId, works] of byPerson) {
    const last = works.reduce((max, w) => (w.span.end > max ? w.span.end : max), lastDay.get(userId) ?? today);
    const days: DayLoad[] = [];
    for (let day = today; day <= last; day = addDays(day, 1)) {
      const load = loadOn(userId, works, day);
      if (load.taskIds.length) days.push(load);
    }
    out.set(userId, days);
  }
  return out;
}

/** Hari-hari bertumpuk yang bersambung dijadikan satu. Akhir pekan di tengah tidak memutus: Jumat dan Senin tetap satu tumpukan. */
export function joinOverlaps(loads: Map<string, DayLoad[]>, workdays: Workdays): Overlap[] {
  const out: Overlap[] = [];
  for (const [userId, days] of loads) {
    let run: Overlap | null = null;
    for (const { date, crowded } of days) {
      if (!crowded) continue;
      const between: number = run && diffDays(run.end, date) > 1 ? workdays.count(addDays(run.end, 1), addDays(date, -1)) : 0;
      if (run && !between) {
        run.end = date;
        run.taskIds = [...new Set([...run.taskIds, ...crowded])];
        run.most = Math.max(run.most, crowded.length);
        run.days.push({ date, taskIds: crowded });
      } else {
        run = { userId, start: date, end: date, taskIds: crowded, most: crowded.length, days: [{ date, taskIds: crowded }] };
        out.push(run);
      }
    }
  }
  return out.sort((a, b) => a.start.localeCompare(b.start) || b.most - a.most);
}

export const findOverlaps = <T extends ClashTask>(tasks: T[], options: OverlapOptions<T>): Overlap[] => joinOverlaps(dailyLoad(tasks, options), options.workdays);

/** Tugas yang tenggatnya, atau seluruh hari kerjanya, jatuh saat orangnya tidak masuk. */
export interface AwayClash {
  taskId: string;
  userId: string;
  away: Span;
}
export function findAwayClashes(
  tasks: ClashTask[],
  away: { userId: string; startDate: string; endDate: string; pending: boolean }[],
  { workdays, today }: { workdays: Workdays; today: string },
): AwayClash[] {
  return tasks.flatMap((task) => {
    const span = task.done ? null : taskSpan(task);
    if (!span || span.end < today) return [];
    const start = span.start > today ? span.start : today;
    return away.flatMap((a) => {
      if (a.pending || !task.assigneeIds?.includes(a.userId) || a.endDate < start || a.startDate > span.end) return [];
      const dueInside = task.dueDate !== null && a.startDate <= task.dueDate && task.dueDate <= a.endDate;
      const inside = { start: a.startDate > start ? a.startDate : start, end: a.endDate < span.end ? a.endDate : span.end };
      if (!dueInside && workdays.count(inside.start, inside.end) < workdays.count(start, span.end)) return [];
      return [{ taskId: task.id, userId: a.userId, away: { start: a.startDate, end: a.endDate } }];
    });
  });
}

/** Apa yang ditunggu sebuah tugas, dan apakah jadwalnya mendahului yang ditunggu. */
export interface Wait {
  /** Judul semua tugas yang belum selesai. */
  titles: string[];
  /** Yang paling akhir selesai di antara yang didahului. */
  clash: { id: string; title: string; end: string } | null;
}

/** Per tugas yang menunggu. `links` dibaca "from menghalangi to". */
export function findWaits<T extends ClashTask>(tasks: T[], links: { from: string; to: string }[], spanOf: (task: T) => Span | null = taskSpan): Map<string, Wait> {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const out = new Map<string, Wait>();
  for (const { from, to } of links) {
    const [blocker, waiting] = [byId.get(from), byId.get(to)];
    if (!blocker || !waiting || blocker.done || waiting.done) continue;
    const wait = out.get(to) ?? { titles: [], clash: null };
    wait.titles.push(blocker.title);
    const [first, second] = [spanOf(blocker), spanOf(waiting)];
    if (first && second && second.start < first.end && (!wait.clash || first.end > wait.clash.end)) wait.clash = { id: from, title: blocker.title, end: first.end };
    out.set(to, wait);
  }
  return out;
}

/** Tanggal baru supaya tugas-tugas ini dikerjakan bergantian. Yang mulai lebih dulu tetap di tempatnya, lamanya tidak berubah. */
export function takeTurns<T extends ClashTask>(tasks: T[], workdays: Workdays): { task: T; span: Span }[] {
  const queue = tasks
    .flatMap((task) => {
      const span = taskSpan(task);
      return span ? [{ task, span }] : [];
    })
    .sort((a, b) => a.span.start.localeCompare(b.span.start) || a.span.end.localeCompare(b.span.end));
  const moves: { task: T; span: Span }[] = [];
  let free = "";
  for (const { task, span } of queue) {
    let next = span;
    if (span.start < free) {
      let start = free;
      while (!workdays.works(start)) start = addDays(start, 1);
      next = { start, end: workdays.finish(start, Math.max(1, workdays.count(span.start, span.end))) };
      moves.push({ task, span: next });
    }
    const after = addDays(next.end, 1);
    if (after > free) free = after;
  }
  return moves;
}
