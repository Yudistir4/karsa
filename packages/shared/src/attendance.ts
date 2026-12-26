import { localTime, monthDays, toMinutes, weekday } from "./time.ts";

export const WORK_MODES = ["kantor", "wfh", "luar"] as const;
export type WorkMode = (typeof WORK_MODES)[number];

/** Tempat kerja tim. Kalau semuanya sama, tidak ada yang perlu memilih saat absen. */
export const WORK_PLACES = ["wfh", "kantor", "campuran"] as const;
export type WorkPlace = (typeof WORK_PLACES)[number];

export const defaultMode = (place: WorkPlace): WorkMode => (place === "campuran" ? "kantor" : place);

export const LEAVE_TYPES = ["izin", "sakit", "cuti"] as const;
export type LeaveType = (typeof LEAVE_TYPES)[number];

export type DayStatus =
  | "hadir"
  | "terlambat"
  | LeaveType
  | "alpa"
  | "libur"
  | "belum"
  | "mendatang"
  | "kosong";

/** Hari kerja yang pernah berlaku, sampai dengan tanggal `until`. */
export interface PastWorkDays {
  until: string;
  days: number[];
}
/** Masa tidak ikut absensi. `to` null = sampai sekarang. */
export interface AbsenceGap {
  from: string;
  to: string | null;
}

export interface WorkRules {
  timezone: string;
  workStart: string;
  workEnd: string;
  lateToleranceMin: number;
  /** 0 = Minggu … 6 = Sabtu */
  workDays: number[];
  /** Diurutkan dari yang terlama, supaya mengganti hari kerja tidak mengubah hitungan bulan-bulan lalu. */
  pastWorkDays?: PastWorkDays[];
}

export function isWorkday(date: string, rules: Pick<WorkRules, "workDays" | "pastWorkDays">): boolean {
  const days = rules.pastWorkDays?.find((past) => date <= past.until)?.days ?? rules.workDays;
  return days.includes(weekday(date));
}

export interface DayRecord {
  checkInAt: Date | string;
  checkOutAt: Date | string | null;
  /** Keterlambatan yang sudah disimpan saat absen, supaya ganti jam kerja tidak mengubah riwayat. */
  lateMin?: number;
}

/** Menit terlambat dihitung dari jam masuk, tapi baru dianggap terlambat setelah lewat toleransi. */
export function lateMinutes(checkInAt: Date, rules: WorkRules): number {
  const late = toMinutes(localTime(checkInAt, rules.timezone)) - toMinutes(rules.workStart);
  return late > rules.lateToleranceMin ? late : 0;
}

function lateOf(record: DayRecord, rules: WorkRules): number {
  return record.lateMin ?? lateMinutes(new Date(record.checkInAt), rules);
}

export function workedMinutes(record: DayRecord): number {
  if (!record.checkOutAt) return 0;
  // Detiknya dibuang dari kedua jam, supaya lamanya cocok dengan jam yang tampil: 17.07 sampai 17.13 selalu 6 menit.
  const minute = (at: string | Date) => Math.floor(new Date(at).getTime() / 60_000);
  return Math.max(0, minute(record.checkOutAt) - minute(record.checkInAt));
}

export interface DayInput {
  date: string;
  today: string;
  /** Tanggal bergabung; hari sebelum itu tidak dihitung. */
  since: string;
  gaps?: AbsenceGap[];
  rules: WorkRules;
  record?: DayRecord | null;
  leave?: LeaveType | null;
  holiday?: boolean;
}

export function dayStatus(input: DayInput): DayStatus {
  const { date, today, since, gaps = [], rules, record, leave, holiday } = input;
  const open = !holiday && isWorkday(date, rules);
  // Masuk di hari libur atau saat izinnya disetujui tetap tercatat hadir, tapi tidak bisa terlambat.
  if (record) return open && !leave && lateOf(record, rules) > 0 ? "terlambat" : "hadir";
  if (!open) return "libur";
  if (leave) return leave;
  if (date < since || gaps.some((gap) => date >= gap.from && (gap.to === null || date <= gap.to))) return "kosong";
  if (date > today) return "mendatang";
  if (date === today) return "belum";
  return "alpa";
}

export interface Recap {
  hadir: number;
  terlambat: number;
  izin: number;
  sakit: number;
  cuti: number;
  alpa: number;
  lateMinutes: number;
  workedMinutes: number;
  /** Hari yang masuk tapi tidak pernah absen pulang. */
  noCheckout: number;
}

export interface RecapInput {
  month: string;
  today: string;
  since: string;
  gaps?: AbsenceGap[];
  rules: WorkRules;
  records: Map<string, DayRecord>;
  leaves: Map<string, LeaveType>;
  holidays: Set<string>;
}

export function monthStatuses(input: RecapInput): { date: string; status: DayStatus }[] {
  return monthDays(input.month).map((date) => ({
    date,
    status: dayStatus({
      date,
      today: input.today,
      since: input.since,
      gaps: input.gaps ?? [],
      rules: input.rules,
      record: input.records.get(date) ?? null,
      leave: input.leaves.get(date) ?? null,
      holiday: input.holidays.has(date),
    }),
  }));
}

export function recap(input: RecapInput): Recap {
  const out: Recap = {
    hadir: 0,
    terlambat: 0,
    izin: 0,
    sakit: 0,
    cuti: 0,
    alpa: 0,
    lateMinutes: 0,
    workedMinutes: 0,
    noCheckout: 0,
  };
  for (const { date, status } of monthStatuses(input)) {
    const record = input.records.get(date);
    if (record) {
      // "hadir" memuat semua hari masuk; "terlambat" adalah bagian darinya.
      out.hadir++;
      if (status === "terlambat") {
        out.terlambat++;
        out.lateMinutes += lateOf(record, input.rules);
      }
      out.workedMinutes += workedMinutes(record);
      if (!record.checkOutAt && date < input.today) out.noCheckout++;
    } else if (status === "izin" || status === "sakit" || status === "cuti" || status === "alpa") {
      out[status]++;
    }
  }
  return out;
}

/** Jarak dua titik di permukaan bumi, dalam meter. */
export function distanceMeters(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const rad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(h))));
}

export function formatDuration(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (!h) return `${m} mnt`;
  return m ? `${h} j ${m} mnt` : `${h} j`;
}
