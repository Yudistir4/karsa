import { describe, expect, it } from "vitest";
import {
  dayStatus,
  distanceMeters,
  lateMinutes,
  recap,
  workedMinutes,
  type DayRecord,
  type LeaveType,
  type WorkRules,
} from "./attendance.ts";
import { addDays, isDate, localDate, localTime, monthDays, zonedToDate } from "./time.ts";

const rules: WorkRules = {
  timezone: "Asia/Jakarta",
  workStart: "09:00",
  workEnd: "17:00",
  lateToleranceMin: 10,
  workDays: [1, 2, 3, 4, 5],
};
const at = (date: string, time: string) => zonedToDate(date, time, rules.timezone);

describe("waktu", () => {
  it("memakai tanggal Jakarta, bukan UTC", () => {
    const early = new Date("2026-12-24T18:30:00Z");
    expect(localDate(early, "Asia/Jakarta")).toBe("2026-12-25");
    expect(localTime(early, "Asia/Jakarta")).toBe("01:30");
  });

  it("mengubah jam setempat jadi waktu sebenarnya", () => {
    expect(at("2026-12-25", "09:00").toISOString()).toBe("2026-12-25T02:00:00.000Z");
    expect(zonedToDate("2026-07-01", "09:00", "America/New_York").toISOString()).toBe("2026-07-01T13:00:00.000Z");
  });

  it("menghitung hari dengan benar di batas bulan", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(monthDays("2028-02")).toHaveLength(29);
    expect(isDate("2026-02-30")).toBe(false);
  });
});

describe("terlambat", () => {
  it("masih dalam toleransi tidak dihitung", () => {
    expect(lateMinutes(at("2026-12-21", "09:10"), rules)).toBe(0);
  });
  it("lewat toleransi dihitung dari jam masuk", () => {
    expect(lateMinutes(at("2026-12-21", "09:11"), rules)).toBe(11);
  });
});

describe("status harian", () => {
  const base = { today: "2026-12-23", since: "2026-12-01", rules };
  it.each([
    ["hari kerja lewat tanpa absen", { date: "2026-12-22" }, "alpa"],
    ["hari ini belum absen", { date: "2026-12-23" }, "belum"],
    ["besok", { date: "2026-12-24" }, "mendatang"],
    ["Minggu", { date: "2026-12-20" }, "libur"],
    ["hari libur", { date: "2026-12-22", holiday: true }, "libur"],
    ["cuti disetujui", { date: "2026-12-22", leave: "cuti" as LeaveType }, "cuti"],
    ["sebelum bergabung", { date: "2026-11-30" }, "kosong"],
  ])("%s", (_, input, expected) => {
    expect(dayStatus({ ...base, ...input })).toBe(expected);
  });

  it("masuk siang di hari Minggu bukan terlambat", () => {
    const record = { checkInAt: at("2026-12-20", "13:00"), checkOutAt: null };
    expect(dayStatus({ ...base, date: "2026-12-20", record })).toBe("hadir");
  });
});

describe("rekap", () => {
  it("menjumlahkan sebulan", () => {
    const records = new Map<string, DayRecord>([
      ["2026-12-01", { checkInAt: at("2026-12-01", "08:55"), checkOutAt: at("2026-12-01", "17:00") }],
      ["2026-12-02", { checkInAt: at("2026-12-02", "09:30"), checkOutAt: null }],
    ]);
    const out = recap({
      month: "2026-12",
      today: "2026-12-07",
      since: "2026-12-01",
      rules,
      records,
      leaves: new Map([["2026-12-03", "sakit"]]),
      holidays: new Set(),
    });
    expect(out).toMatchObject({ hadir: 2, terlambat: 1, sakit: 1, alpa: 1, lateMinutes: 30, noCheckout: 1 });
    expect(out.workedMinutes).toBe(485);
  });

  it("pulang lewat tengah malam tetap positif", () => {
    expect(workedMinutes({ checkInAt: at("2026-12-01", "15:00"), checkOutAt: at("2026-12-02", "00:30") })).toBe(570);
  });
});

it("jarak Monas ke Bundaran HI sekitar 2,2 km", () => {
  const meters = distanceMeters({ lat: -6.1754, lng: 106.8272 }, { lat: -6.195, lng: 106.823 });
  expect(meters).toBeGreaterThan(2100);
  expect(meters).toBeLessThan(2300);
});
