/** Tanggal ditulis "YYYY-MM-DD", bulan "YYYY-MM", jam "HH:MM". Semuanya menurut zona waktu tim. */

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone: string) {
  let found = formatters.get(timeZone);
  if (!found) {
    found = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
    formatters.set(timeZone, found);
  }
  return found;
}

function parts(at: Date, timeZone: string) {
  const out: Record<string, string> = {};
  for (const part of formatter(timeZone).formatToParts(at)) out[part.type] = part.value;
  return out;
}

export function localDate(at: Date, timeZone: string): string {
  const p = parts(at, timeZone);
  return `${p.year}-${p.month}-${p.day}`;
}

export function localTime(at: Date, timeZone: string): string {
  const p = parts(at, timeZone);
  return `${p.hour}:${p.minute}`;
}

export function toMinutes(time: string): number {
  const [h = "0", m = "0"] = time.split(":");
  return Number(h) * 60 + Number(m);
}

/** Senin di minggu yang sama. */
export const weekStart = (date: string) => addDays(date, -((weekday(date) + 6) % 7));

/** Kebalikan `toMinutes`. Tengah malam di ujung hari ditulis "24:00". */
export const toClock = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

/** Ubah tanggal + jam setempat jadi waktu sebenarnya. */
export function zonedToDate(date: string, time: string, timeZone: string): Date {
  const wanted = Date.parse(`${date}T${time}:00Z`);
  let guess = wanted;
  // Dua putaran cukup untuk mengoreksi selisih zona, termasuk saat pergantian jam musim panas.
  for (let i = 0; i < 2; i++) {
    const at = new Date(guess);
    const seen = Date.parse(`${localDate(at, timeZone)}T${localTime(at, timeZone)}:00Z`);
    guess += wanted - seen;
  }
  return new Date(guess);
}

export function addDays(date: string, days: number): string {
  const at = new Date(`${date}T00:00:00Z`);
  at.setUTCDate(at.getUTCDate() + days);
  return at.toISOString().slice(0, 10);
}

export function diffDays(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** 0 = Minggu … 6 = Sabtu. */
export function weekday(date: string): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay();
}

export function monthDays(month: string): string[] {
  const [y = 1970, m = 1] = month.split("-").map(Number);
  const total = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return Array.from({ length: total }, (_, i) => `${month}-${String(i + 1).padStart(2, "0")}`);
}

export function isDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const at = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(at.getTime()) && at.toISOString().slice(0, 10) === value;
}

const readable = new Intl.DateTimeFormat("id-ID", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });
/** "2026-12-25" menjadi "25 Des 2026". */
export const readableDate = (date: string) => readable.format(new Date(`${date}T00:00:00Z`));
/** Satu tanggal, atau "24 Des 2026 s.d. 25 Des 2026". */
export const readableRange = (start: string, end: string) =>
  start === end ? readableDate(start) : `${readableDate(start)} s.d. ${readableDate(end)}`;
