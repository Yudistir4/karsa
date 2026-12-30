import { diffDays, localDate, localTime, toMinutes, type DayStatus, type Priority, type WorkMode } from "@karsa/shared";

export const TIME_ZONE = "Asia/Jakarta";
export const today = () => localDate(new Date(), TIME_ZONE);
/** Hari dan menitnya, menurut jam tim. */
export const moment = (at = new Date()) => ({ date: localDate(at, TIME_ZONE), minutes: toMinutes(localTime(at, TIME_ZONE)) });

const dayFormat = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("id-ID", { timeZone: "UTC", ...options });
const LONG = dayFormat({ weekday: "long", day: "numeric", month: "long", year: "numeric" });
const DAY_MONTH = dayFormat({ weekday: "long", day: "numeric", month: "long" });
const MEDIUM = dayFormat({ weekday: "short", day: "numeric", month: "short" });
const SHORT = dayFormat({ day: "numeric", month: "short" });
const SHORT_YEAR = dayFormat({ day: "numeric", month: "short", year: "numeric" });
const WEEKDAY = dayFormat({ weekday: "short" });
const MONTH = dayFormat({ month: "long", year: "numeric" });
const TIME = new Intl.DateTimeFormat("id-ID", { timeZone: TIME_ZONE, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

const asDate = (date: string) => new Date(`${date}T00:00:00Z`);
export const longDate = (date: string) => LONG.format(asDate(date));
export const dayMonth = (date: string) => DAY_MONTH.format(asDate(date));
export const mediumDate = (date: string) => MEDIUM.format(asDate(date));
export const shortDate = (date: string) =>
  (date.slice(0, 4) === today().slice(0, 4) ? SHORT : SHORT_YEAR).format(asDate(date));
/** Tanggal setempat dari waktu yang dicatat server. */
export const dayOf = (iso: string) => shortDate(localDate(new Date(iso), TIME_ZONE));
export const weekdayName = (date: string) => WEEKDAY.format(asDate(date));
export const monthName = (month: string) => MONTH.format(asDate(`${month}-01`));
export const clock = (iso: string | Date) => TIME.format(new Date(iso)).replace(".", ":");

export function shiftMonth(month: string, by: number): string {
  const at = asDate(`${month}-01`);
  at.setUTCMonth(at.getUTCMonth() + by);
  return at.toISOString().slice(0, 7);
}

/** Bulan dan tahun yang sama cukup disebut sekali: "4 – 10 Jan 2027". */
export function dateRange(start: string, end: string): string {
  if (start === end) return shortDate(start);
  const [day, month] = shortDate(start).split(" ");
  const from = start.slice(0, 7) === end.slice(0, 7) ? day : start.slice(0, 4) === end.slice(0, 4) ? `${day} ${month}` : shortDate(start);
  return `${from} – ${shortDate(end)}`;
}

export function ago(iso: string): string {
  const seconds = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (seconds < 60) return "baru saja";
  if (seconds < 3600) return `${Math.floor(seconds / 60)} mnt lalu`;
  if (seconds < 86_400) return `${Math.floor(seconds / 3600)} jam lalu`;
  const days = Math.floor(seconds / 86_400);
  return days < 7 ? `${days} hari lalu` : dayOf(iso);
}

/** Tenggat dalam bahasa sehari-hari, plus seberapa gentingnya. */
export function dueLabel(due: string, done: boolean): { text: string; tone: "late" | "soon" | "normal" } {
  const days = diffDays(today(), due);
  if (done) return { text: shortDate(due), tone: "normal" };
  if (days < 0) return { text: `Lewat ${-days} hari`, tone: "late" };
  if (days === 0) return { text: "Hari ini", tone: "soon" };
  if (days === 1) return { text: "Besok", tone: "soon" };
  return { text: shortDate(due), tone: "normal" };
}

export const PRIORITY_LABEL: Record<Priority, string> = {
  none: "Tanpa prioritas",
  low: "Rendah",
  medium: "Sedang",
  high: "Tinggi",
  urgent: "Mendesak",
};
export const MODE_LABEL: Record<WorkMode, string> = { kantor: "Kantor", wfh: "WFH", luar: "Luar kantor" };
export const STATUS_LABEL: Record<DayStatus, string> = {
  hadir: "Hadir",
  terlambat: "Terlambat",
  izin: "Izin",
  sakit: "Sakit",
  cuti: "Cuti",
  alpa: "Tanpa kabar",
  libur: "Libur",
  belum: "Belum absen",
  mendatang: "Belum tiba",
  kosong: "Belum bergabung",
};

export function initials(name: string): string {
  const words = name.trim().split(/\s+/);
  return ((words[0]?.[0] ?? "?") + (words.length > 1 ? (words.at(-1)?.[0] ?? "") : (words[0]?.[1] ?? ""))).toUpperCase();
}
