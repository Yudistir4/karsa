import { addDays, diffDays, hoursOverlap, toClock, toMinutes, type WorkBlock } from "@karsa/shared";

/** Jam digeser per seperempat jam. */
export const SNAP = 15;
export const DAY_END = 1440;
/** Lama sebuah jadwal baru kalau perkiraan waktunya belum diisi. */
export const DEFAULT_LENGTH = 60;

export interface Slot {
  start: string;
  end: string;
}
export const snap = (minutes: number) => Math.round(minutes / SNAP) * SNAP;
export const minutesOf = ({ start, end }: Slot) => toMinutes(end) - toMinutes(start);
const slot = (start: number, end: number): Slot => ({ start: toClock(start), end: toClock(end) });

/** Jadwal setelah digeser `by` menit: seluruhnya, atau salah satu ujungnya. Tidak pernah keluar dari harinya. */
export function dragSlot(from: Slot, part: "move" | "start" | "end", by: number): Slot {
  const [start, end] = [toMinutes(from.start), toMinutes(from.end)];
  if (part === "start") return slot(Math.max(0, Math.min(end - SNAP, snap(start + by))), end);
  if (part === "end") return slot(start, Math.min(DAY_END, Math.max(start + SNAP, snap(end + by))));
  const at = Math.max(0, Math.min(DAY_END - (end - start), snap(start + by)));
  return slot(at, at + end - start);
}

/** Jadwal baru yang ditarik dari satu titik ke titik lain. */
export function drawSlot(from: number, to: number): Slot {
  const [first, last] = from <= to ? [from, to] : [to, from];
  const start = Math.min(DAY_END - SNAP, Math.max(0, Math.floor(first / SNAP) * SNAP));
  return slot(start, Math.min(DAY_END, Math.max(start + SNAP, Math.ceil(last / SNAP) * SNAP)));
}
/** Jadwal kalau titik itu diklik: satu jam, mulai di setengah jam terdekat sebelumnya. */
export function clickSlot(at: number, length = DEFAULT_LENGTH): Slot {
  const start = Math.max(0, Math.min(DAY_END - length, Math.floor(at / 30) * 30));
  return slot(start, start + length);
}

export interface Lane {
  lane: number;
  /** Berapa lajur di kelompoknya. */
  of: number;
}
/** Yang bertumpuk ditaruh bersebelahan. */
export function lanes<T extends Slot>(blocks: T[]): Map<T, Lane> {
  const sorted = blocks.toSorted((a, b) => a.start.localeCompare(b.start) || b.end.localeCompare(a.end));
  const out = new Map<T, Lane>();
  let group: T[] = [];
  let ends: string[] = [];
  const close = () => {
    for (const b of group) out.get(b)!.of = ends.length;
    group = [];
    ends = [];
  };
  for (const block of sorted) {
    if (ends.length && ends.every((end) => end <= block.start)) close();
    const free = ends.findIndex((end) => end <= block.start);
    const lane = free < 0 ? ends.length : free;
    ends[lane] = block.end;
    group.push(block);
    out.set(block, { lane, of: 1 });
  }
  close();
  return out;
}

/** Jam yang terisi. Yang bertumpuk dihitung sekali. */
export function busyMinutes(blocks: Slot[]): number {
  let total = 0;
  let until = 0;
  for (const b of blocks.toSorted((x, y) => x.start.localeCompare(y.start))) {
    const [start, end] = [Math.max(until, toMinutes(b.start)), toMinutes(b.end)];
    if (end > start) total += end - start;
    until = Math.max(until, end);
  }
  return total;
}

/** Jam kosong pertama yang cukup, mulai `from`. Kalau sampai `to` tidak ada yang cukup, setelah jadwal terakhir. */
export function freeSlot(blocks: Slot[], length: number, from: number, to: number): Slot {
  const sorted = blocks.toSorted((a, b) => a.start.localeCompare(b.start));
  let at = Math.ceil(from / SNAP) * SNAP;
  for (const b of sorted) {
    if (toMinutes(b.start) >= at + length) break;
    at = Math.max(at, Math.ceil(toMinutes(b.end) / SNAP) * SNAP);
  }
  if (at + length > to) at = Math.max(at, ...sorted.map((b) => toMinutes(b.end)));
  at = Math.min(at, DAY_END - length);
  return slot(at, at + length);
}

export interface Moment {
  date: string;
  minutes: number;
}
type Session = Pick<WorkBlock, "date" | "start" | "end">;
export const hasEnded = (b: Session, now: Moment) => b.date < now.date || (b.date === now.date && toMinutes(b.end) <= now.minutes);
/** Tenggat tugasnya, kalau tanggal ini sudah melewatinya dan tugasnya belum selesai. */
export const dueBefore = (task: Pick<NonNullable<WorkBlock["task"]>, "done" | "dueDate"> | null | undefined, date: string): string | null =>
  task && !task.done && task.dueDate && task.dueDate < date ? task.dueDate : null;
/** Tenggat yang dilewati sesi ini, untuk ditandai. Yang sudah ada lanjutannya tinggal catatan, jadi tidak ditandai lagi. */
export const lateSession = (b: WorkBlock, now: Moment): string | null => (b.next && hasEnded(b, now) ? null : dueBefore(b.task, b.date));
/** Beberapa menit pertama belum dihitung: orang masih sering menggesernya karena belum jadi mulai. */
export const hasBegun = (b: Session, now: Moment) => b.date < now.date || (b.date === now.date && toMinutes(b.start) + SNAP <= now.minutes);

/**
 * Jamnya sudah dijalani tapi tugasnya belum selesai, dan `to` ada sesudahnya. Kalau yang lama sengaja ditinggal di tempatnya
 * (Ctrl ditahan), artinya melanjutkan, bukan menyalin. Geseran biasa selalu memindahkan.
 */
export function isContinuing(block: WorkBlock, to: Session, now: Moment): boolean {
  if (!block.task || block.task.done || !hasBegun(block, now) || hasEnded(to, now)) return false;
  return to.date > block.date || (to.date === block.date && to.start >= block.end);
}

/** Jam kosong pertama hari itu untuk melanjutkannya, selama sesi yang ini. null = sudah tidak muat. `list`: semua jam hari itu. */
export function nextSession(list: WorkBlock[], block: WorkBlock, day: string, work: { workStart: string; workEnd: string }, now: Moment): Slot | null {
  const own = list.filter((b) => b.userId === block.userId && b.date === day);
  const isToday = day === now.date;
  const from = isToday ? Math.max(now.minutes, toMinutes(work.workStart)) : toMinutes(work.workStart);
  const found = freeSlot(own, minutesOf(block), from, isToday ? DAY_END : toMinutes(work.workEnd));
  return toMinutes(found.start) < from || overlapping(own, found).length ? null : found;
}
/** Sekian hari setelahnya, tapi tidak pernah di hari yang sudah lewat atau hari ini. */
export const laterDate = (date: string, days: number, now: string) => {
  const next = addDays(date, days);
  return next > now ? next : addDays(now, 1);
};

type Work = WorkBlock & { task: NonNullable<WorkBlock["task"]> };
export interface Focus {
  /** Yang seharusnya sedang dikerjakan. */
  current: Work | null;
  /** Jamnya baru saja habis dan tugasnya belum dicentang. */
  over: Work | null;
  next: Work | null;
  /** Yang lewat hari ini dan masih menunggu dicentang. */
  left: Work[];
}
/** Lebih lama dari ini, jam yang sudah habis tidak lagi jadi yang utama. */
const RECENT = 30;
/** Isi jendela kecil: sedang apa, lalu apa. `list`: jam satu orang, mulai hari ini. */
export function focusAt(list: WorkBlock[], now: Moment): Focus {
  const open = list.filter((b): b is Work => b.task?.done === false).toSorted((a, b) => `${a.date} ${a.start}`.localeCompare(`${b.date} ${b.start}`));
  const today = open.filter((b) => b.date === now.date);
  // Kalau bertumpuk, yang mulai belakangan yang sedang dikerjakan.
  const current = today.findLast((b) => toMinutes(b.start) <= now.minutes && !hasEnded(b, now)) ?? null;
  const waiting = today.filter((b) => hasEnded(b, now) && !b.next && b.task.id !== current?.task.id).toSorted((a, b) => a.end.localeCompare(b.end));
  const last = waiting.at(-1);
  const over = !current && last && now.minutes - toMinutes(last.end) < RECENT ? last : null;
  const next = open.find((b) => b.date > now.date || toMinutes(b.start) > now.minutes) ?? null;
  return { current, over, next, left: waiting.filter((b) => b !== over) };
}

export const overlapping = <T extends Slot>(blocks: T[], block: Slot): T[] => blocks.filter((b) => b !== block && hoursOverlap(b, block));

/** Tanggal pertama dan terakhir yang dimuat sebuah daftar. null = semua jam satu tugas. */
export type Range = readonly [from: string, to: string] | null;
/** Daftar setelah satu jam berubah atau ditambahkan. Kalau pindah ke minggu lain, hilang di sini dan muncul di sana. */
export function withBlock(list: WorkBlock[], range: Range, block: WorkBlock): WorkBlock[] {
  const known = list.some((b) => b.id === block.id);
  if (range ? block.date < range[0] || block.date > range[1] : !known) return known ? list.filter((b) => b.id !== block.id) : list;
  return known ? list.map((b) => (b.id === block.id ? block : b)) : [...list, block];
}

/** "Minggu depan", "2 hari lalu": seberapa jauh dari sekarang. */
export function distance(from: string, now: string, unit: "hari" | "minggu"): string {
  const away = diffDays(now, from) / (unit === "hari" ? 1 : 7);
  if (unit === "hari" && Math.abs(away) <= 1) return ["Kemarin", "Hari ini", "Besok"][away + 1]!;
  if (Math.abs(away) <= 1) return ["Minggu lalu", "Minggu ini", "Minggu depan"][away + 1]!;
  return away > 0 ? `${away} ${unit} lagi` : `${-away} ${unit} lalu`;
}
