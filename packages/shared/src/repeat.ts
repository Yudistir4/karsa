import type { RepeatUnit } from "./options.ts";
import { addDays, diffDays, weekday } from "./time.ts";

export interface RepeatRule {
  /** Setiap berapa hari, minggu, atau bulan. */
  every: number;
  unit: RepeatUnit;
  /** Hanya untuk mingguan: hari apa saja, 0 = Minggu … 6 = Sabtu. Kosong = hari yang sama dengan tenggatnya. */
  weekdays?: number[] | undefined;
  /** Hanya untuk bulanan: tanggal asalnya, supaya tanggal 31 kembali ke 31 setelah melewati bulan yang pendek. */
  monthDay?: number | undefined;
  /** Tidak ada tugas baru dengan tenggat setelah tanggal ini. */
  until?: string | undefined;
}

const DAY_NAMES = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"];

/** Senin dari minggu yang memuat tanggal ini. */
const mondayOf = (date: string) => addDays(date, -((weekday(date) + 6) % 7));

function step(rule: RepeatRule, from: string): string {
  if (rule.unit === "day") return addDays(from, rule.every);
  if (rule.unit === "week") {
    const days = rule.weekdays?.length ? rule.weekdays : [weekday(from)];
    const monday = mondayOf(from);
    for (let next = addDays(from, 1); ; next = addDays(next, 1)) {
      const weeks = diffDays(monday, mondayOf(next)) / 7;
      if (weeks % rule.every === 0 && days.includes(weekday(next))) return next;
    }
  }
  const [year = 0, month = 1, day = 1] = from.split("-").map(Number);
  const first = new Date(Date.UTC(year, month - 1 + rule.every, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  first.setUTCDate(Math.min(rule.monthDay ?? day, last));
  return first.toISOString().slice(0, 10);
}

/**
 * Tenggat berikutnya setelah `due`. Kalau tugasnya telat diselesaikan, jadwal yang sudah terlewat dilompati,
 * jadi hasilnya tidak pernah sebelum `today`. null = sudah melewati batas akhirnya.
 */
export function nextRepeat(rule: RepeatRule, due: string, today: string): string | null {
  // Tahun sejauh ini pasti salah ketik, dan setelah 9999 tanggal tidak bisa lagi dibandingkan sebagai teks.
  if (due >= "9000") return null;
  // Yang telat lama langsung lompat ke putaran terakhir sebelum hari ini, tidak dihitung satu per satu dari awal.
  const round = { day: rule.every, week: rule.every * 7, month: 0 }[rule.unit];
  const missed = round ? Math.max(0, Math.floor((diffDays(due, today) - 1) / round)) : 0;
  let next = step(rule, addDays(due, missed * round));
  while (next < today) next = step(rule, next);
  return rule.until && next > rule.until ? null : next;
}

/** "Setiap 2 minggu, Senin dan Kamis" */
export function describeRepeat(rule: RepeatRule): string {
  const unit = { day: "hari", week: "minggu", month: "bulan" }[rule.unit];
  let text = rule.every === 1 ? `Setiap ${unit}` : `Setiap ${rule.every} ${unit}`;
  if (rule.unit === "week" && rule.weekdays?.length) {
    // Senin lebih dulu, seperti kalender.
    const names = [...rule.weekdays].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)).map((d) => DAY_NAMES[d]);
    text += `, ${names.length > 1 ? `${names.slice(0, -1).join(", ")} dan ${names.at(-1)}` : names[0]}`;
  }
  if (rule.unit === "month" && rule.monthDay) text += `, tanggal ${rule.monthDay}`;
  return text;
}
