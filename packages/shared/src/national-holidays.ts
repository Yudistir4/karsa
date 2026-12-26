export interface NationalHoliday {
  date: string;
  name: string;
  /** Cuti bersama: di perusahaan swasta boleh diikuti boleh tidak, dan biasanya memotong jatah cuti. */
  joint: boolean;
}

/**
 * Hari libur nasional dan cuti bersama per tahun, disalin dari SKB 3 Menteri.
 * 2026: SKB No. 1497, 2, 5 Tahun 2025 (https://kemenkopmk.go.id/node/5862).
 * 2027: SKB No. 1205, 3, 2 Tahun 2026 (https://kemenkopmk.go.id/node/6444).
 * Tahun berikutnya ditambah setelah SKB-nya terbit; jangan menebak tanggalnya.
 */
export const NATIONAL_HOLIDAYS: Record<number, NationalHoliday[]> = {
  2026: [
    { date: "2026-01-01", name: "Tahun Baru 2026 Masehi", joint: false },
    { date: "2026-01-16", name: "Isra Mikraj 1447 Hijriah", joint: false },
    { date: "2026-02-16", name: "Cuti bersama Imlek", joint: true },
    { date: "2026-02-17", name: "Tahun Baru Imlek 2577 Kongzili", joint: false },
    { date: "2026-03-18", name: "Cuti bersama Nyepi", joint: true },
    { date: "2026-03-19", name: "Hari Suci Nyepi 1948", joint: false },
    { date: "2026-03-20", name: "Cuti bersama Idulfitri", joint: true },
    { date: "2026-03-21", name: "Idulfitri 1447 Hijriah", joint: false },
    { date: "2026-03-22", name: "Idulfitri 1447 Hijriah", joint: false },
    { date: "2026-03-23", name: "Cuti bersama Idulfitri", joint: true },
    { date: "2026-03-24", name: "Cuti bersama Idulfitri", joint: true },
    { date: "2026-04-03", name: "Wafat Yesus Kristus", joint: false },
    { date: "2026-04-05", name: "Paskah", joint: false },
    { date: "2026-05-01", name: "Hari Buruh Internasional", joint: false },
    { date: "2026-05-14", name: "Kenaikan Yesus Kristus", joint: false },
    { date: "2026-05-15", name: "Cuti bersama Kenaikan Yesus Kristus", joint: true },
    { date: "2026-05-27", name: "Iduladha 1447 Hijriah", joint: false },
    { date: "2026-05-28", name: "Cuti bersama Iduladha", joint: true },
    { date: "2026-05-31", name: "Hari Raya Waisak 2570 BE", joint: false },
    { date: "2026-06-01", name: "Hari Lahir Pancasila", joint: false },
    { date: "2026-06-16", name: "Tahun Baru Islam 1448 Hijriah", joint: false },
    { date: "2026-08-17", name: "Proklamasi Kemerdekaan", joint: false },
    { date: "2026-08-25", name: "Maulid Nabi Muhammad SAW", joint: false },
    { date: "2026-12-24", name: "Cuti bersama Natal", joint: true },
    { date: "2026-12-25", name: "Kelahiran Yesus Kristus", joint: false },
  ],
  2027: [
    { date: "2027-01-01", name: "Tahun Baru 2027 Masehi", joint: false },
    { date: "2027-01-05", name: "Isra Mikraj 1448 Hijriah", joint: false },
    { date: "2027-02-05", name: "Cuti bersama Imlek", joint: true },
    { date: "2027-02-06", name: "Tahun Baru Imlek 2578 Kongzili", joint: false },
    { date: "2027-03-08", name: "Hari Suci Nyepi 1949", joint: false },
    { date: "2027-03-09", name: "Cuti bersama Idulfitri", joint: true },
    { date: "2027-03-10", name: "Idulfitri 1448 Hijriah", joint: false },
    { date: "2027-03-11", name: "Idulfitri 1448 Hijriah", joint: false },
    { date: "2027-03-12", name: "Cuti bersama Idulfitri", joint: true },
    { date: "2027-03-15", name: "Cuti bersama Idulfitri", joint: true },
    { date: "2027-03-25", name: "Cuti bersama Wafat Yesus Kristus", joint: true },
    { date: "2027-03-26", name: "Wafat Yesus Kristus", joint: false },
    { date: "2027-03-28", name: "Paskah", joint: false },
    { date: "2027-05-01", name: "Hari Buruh Internasional", joint: false },
    { date: "2027-05-06", name: "Kenaikan Yesus Kristus", joint: false },
    { date: "2027-05-17", name: "Iduladha 1448 Hijriah", joint: false },
    { date: "2027-05-18", name: "Cuti bersama Iduladha", joint: true },
    { date: "2027-05-19", name: "Cuti bersama Waisak", joint: true },
    { date: "2027-05-20", name: "Hari Raya Waisak 2571 BE", joint: false },
    { date: "2027-06-01", name: "Hari Lahir Pancasila", joint: false },
    { date: "2027-06-06", name: "Tahun Baru Islam 1449 Hijriah", joint: false },
    { date: "2027-08-15", name: "Maulid Nabi Muhammad SAW", joint: false },
    { date: "2027-08-17", name: "Proklamasi Kemerdekaan", joint: false },
    { date: "2027-12-24", name: "Cuti bersama Natal", joint: true },
    { date: "2027-12-25", name: "Kelahiran Yesus Kristus", joint: false },
    { date: "2027-12-26", name: "Isra Mikraj 1449 Hijriah", joint: false },
  ],
};
