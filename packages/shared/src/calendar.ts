import { isWorkday, type PastWorkDays } from "./attendance.ts";
import { addDays } from "./time.ts";

export interface Holiday {
  date: string;
  name: string;
}

/** Hari kerja dan hari libur tim. Ikut dikirim bersama papan, supaya garis waktu dan kalender bisa menandainya. */
export interface WorkCalendar {
  workDays: number[];
  pastWorkDays: PastWorkDays[];
  holidays: Holiday[];
}

export interface Workdays {
  /** Nama hari liburnya, kalau ada. Akhir pekan biasa tidak punya nama. */
  holiday: (date: string) => string | undefined;
  works: (date: string) => boolean;
  /** Jumlah hari kerja, kedua ujungnya ikut dihitung. */
  count: (start: string, end: string) => number;
  /** Tanggal selesai kalau pekerjaan `days` hari dimulai di `start`, dengan melewati hari libur. */
  finish: (start: string, days: number) => string;
}

export function readCalendar(calendar: WorkCalendar): Workdays {
  const names = new Map(calendar.holidays.map((h) => [h.date, h.name]));
  const works = (date: string) => !names.has(date) && isWorkday(date, calendar);
  return {
    holiday: (date) => names.get(date),
    works,
    count: (start, end) => {
      let n = 0;
      for (let day = start; day <= end; day = addDays(day, 1)) if (works(day)) n++;
      return n;
    },
    finish: (start, days) => {
      let left = Math.max(1, days) - (works(start) ? 1 : 0);
      let day = start;
      // Batasnya untuk tim yang tidak punya hari kerja sama sekali.
      for (let i = 0; left > 0 && i < 400; i++) {
        day = addDays(day, 1);
        if (works(day)) left--;
      }
      return day;
    },
  };
}
