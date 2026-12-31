import type { RepeatUnit } from "./options.ts";
import { addDays, diffDays, weekday, weekStart } from "./time.ts";

export interface RepeatRule {
  /** Setiap berapa hari, minggu, atau bulan. */
  every: number;
  unit: RepeatUnit;
  /** Hanya untuk mingguan: hari apa saja, 0 = Minggu … 6 = Sabtu. Kosong = hari yang sama dengan tenggatnya. */
  weekdays?: number[] | undefined;
  /** Hanya untuk bulanan: tanggal berapa saja. Di bulan yang lebih pendek, tanggal 31 jatuh di hari terakhirnya. */
  monthDays?: number[] | undefined;
  /** Bentuk lama dari `monthDays`, masih ada di tugas yang belum diubah sejak 2026. */
  monthDay?: number | undefined;
  /** Tidak ada tugas baru dengan tenggat setelah tanggal ini. */
  until?: string | undefined;
  /** Tanggal aslinya, kalau tenggat yang ini digeser kali ini saja. Jadwal berikutnya dihitung dari sini. */
  slot?: string | undefined;
}

const DAY_NAMES = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"];

const dayOf = (date: string) => Number(date.slice(8));
/** Tanggal berapa saja setiap bulannya. `from`: tenggat yang diikuti kalau aturannya tidak menyebutkan. */
export const daysOfMonth = (rule: RepeatRule, from: string): number[] =>
  rule.monthDays?.length ? rule.monthDays : [rule.monthDay ?? dayOf(from)];
/** Tanggal-tanggal itu di satu bulan, berurutan. */
function datesIn(year: number, month: number, days: number[]): string[] {
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return days
    .map((day) => new Date(Date.UTC(year, month - 1, Math.min(day, last))).toISOString().slice(0, 10))
    .sort();
}

function step(rule: RepeatRule, from: string): string {
  if (rule.unit === "day") return addDays(from, rule.every);
  if (rule.unit === "week") {
    const days = rule.weekdays?.length ? rule.weekdays : [weekday(from)];
    const monday = weekStart(from);
    for (let next = addDays(from, 1); ; next = addDays(next, 1)) {
      const weeks = diffDays(monday, weekStart(next)) / 7;
      if (weeks % rule.every === 0 && days.includes(weekday(next))) return next;
    }
  }
  const [year = 0, month = 1] = from.split("-").map(Number);
  // Tanggal lain di bulan yang sama dihabiskan dulu, seperti hari di minggu yang sama.
  for (let ahead = 0; ; ahead += rule.every) {
    const next = datesIn(year, month + ahead, daysOfMonth(rule, from)).find((date) => date > from);
    if (next) return next;
  }
}

/** Tanggal asli yang tetap berlaku setelah aturannya diganti dari `before`. undefined = dihitung dari tenggatnya. */
export function keptSlot(rule: RepeatRule, before: { rule: RepeatRule; due: string }, due: string): string | undefined {
  const slot = before.rule.slot ?? before.due;
  const [year = 0, month = 1] = slot.split("-").map(Number);
  const covered = {
    day: before.rule.unit === "day" && before.rule.every === rule.every,
    week: rule.weekdays?.includes(weekday(slot)) === true,
    month: datesIn(year, month, daysOfMonth(rule, due)).includes(slot),
  }[rule.unit];
  return covered && slot !== due ? slot : undefined;
}

/** Tenggat yang tadinya digeser kali ini saja jadi berlaku seterusnya. */
export function followDue(rule: RepeatRule, due: string): RepeatRule {
  const { slot = due } = rule;
  const swap = (days: number[], from: number, to: number) => [...new Set([...days.filter((day) => day !== from), to])].sort((a, b) => a - b);
  // Tanggal 31 yang sedang jatuh di 28 Feb tetap ditemukan sebagai 31.
  const [year = 0, month = 1] = slot.split("-").map(Number);
  const old = daysOfMonth(rule, slot).find((day) => datesIn(year, month, [day])[0] === slot) ?? dayOf(slot);
  return {
    ...rule,
    ...(rule.unit === "week" && rule.weekdays?.length ? { weekdays: swap(rule.weekdays, weekday(slot), weekday(due)) } : {}),
    ...(rule.unit === "month" && slot !== due ? { monthDays: swap(daysOfMonth(rule, slot), old, dayOf(due)) } : {}),
    slot: due,
  };
}

/**
 * Tenggat berikutnya setelah `due`, atau setelah tanggal aslinya kalau yang ini digeser.
 * Kalau tugasnya telat diselesaikan, jadwal yang sudah terlewat dilompati, jadi hasilnya tidak pernah sebelum `today`. null = sudah melewati batas akhirnya.
 */
export function nextRepeat(rule: RepeatRule, due: string, today: string): string | null {
  // Tahun sejauh ini pasti salah ketik, dan setelah 9999 tanggal tidak bisa lagi dibandingkan sebagai teks.
  const from = rule.slot ?? due;
  if (due >= "9000" || from >= "9000") return null;
  // Yang telat lama langsung lompat ke putaran terakhir sebelum hari ini, tidak dihitung satu per satu dari awal.
  const round = { day: rule.every, week: rule.every * 7, month: 0 }[rule.unit];
  const missed = round ? Math.max(0, Math.floor((diffDays(from, today) - 1) / round)) : 0;
  let next = step(rule, addDays(from, missed * round));
  while (next < today) next = step(rule, next);
  return rule.until && next > rule.until ? null : next;
}

const listed = (items: (string | number)[]) => (items.length > 1 ? `${items.slice(0, -1).join(", ")} dan ${items.at(-1)}` : String(items[0]));

/** "Setiap 2 minggu, Senin dan Kamis" */
export function describeRepeat(rule: RepeatRule): string {
  const unit = { day: "hari", week: "minggu", month: "bulan" }[rule.unit];
  let text = rule.every === 1 ? `Setiap ${unit}` : `Setiap ${rule.every} ${unit}`;
  if (rule.unit === "week" && rule.weekdays?.length) {
    // Senin lebih dulu, seperti kalender.
    text += `, ${listed([...rule.weekdays].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)).map((d) => DAY_NAMES[d]!))}`;
  }
  const days = rule.monthDays ?? (rule.monthDay ? [rule.monthDay] : []);
  if (rule.unit === "month" && days.length) text += `, tanggal ${listed(days)}`;
  return text;
}
