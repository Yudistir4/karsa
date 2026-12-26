import { describe, expect, it } from "vitest";
import { readCalendar } from "./calendar.ts";
import { NATIONAL_HOLIDAYS } from "./national-holidays.ts";
import { isDate } from "./time.ts";

const days = readCalendar({
  workDays: [1, 2, 3, 4, 5],
  pastWorkDays: [{ until: "2026-11-30", days: [1, 2, 3, 4, 5, 6] }],
  holidays: [
    { date: "2026-12-25", name: "Natal" },
    { date: "2027-01-01", name: "Tahun Baru" },
  ],
});

describe("hari kerja", () => {
  it("libur bernama dan akhir pekan sama-sama bukan hari kerja", () => {
    expect([days.works("2026-12-24"), days.works("2026-12-25"), days.works("2026-12-26")]).toEqual([true, false, false]);
    expect([days.holiday("2026-12-25"), days.holiday("2026-12-26")]).toEqual(["Natal", undefined]);
  });
  it("hari kerja yang dulu berlaku tetap dipakai untuk tanggal lama", () => {
    expect([days.works("2026-11-28"), days.works("2026-12-05")]).toEqual([true, false]);
  });
  it("menghitung hari kerja di antara dua tanggal", () => {
    expect(days.count("2026-12-24", "2027-01-04")).toBe(6);
    expect(days.count("2026-12-26", "2026-12-27")).toBe(0);
  });
  it("tanggal selesai melewati hari libur", () => {
    expect(days.finish("2026-12-24", 1)).toBe("2026-12-24");
    expect(days.finish("2026-12-24", 3)).toBe("2026-12-29");
    expect(days.finish("2026-12-25", 1)).toBe("2026-12-28");
  });
  it("tim tanpa hari kerja tidak membuatnya berputar terus", () => {
    const none = readCalendar({ workDays: [], pastWorkDays: [], holidays: [] });
    expect(none.finish("2026-12-24", 2) > "2026-12-24").toBe(true);
  });
});

describe("libur nasional", () => {
  // Jumlahnya menurut SKB masing-masing tahun.
  it.each([
    [2026, 17, 8],
    [2027, 18, 8],
  ])("daftar %i lengkap, urut, dan tidak kembar", (year, official, joint) => {
    const list = NATIONAL_HOLIDAYS[year]!;
    expect([list.filter((h) => !h.joint).length, list.filter((h) => h.joint).length]).toEqual([official, joint]);
    const dates = list.map((h) => h.date);
    expect(dates.every((d) => isDate(d) && d.startsWith(String(year)))).toBe(true);
    expect(dates).toEqual([...new Set(dates)].sort());
  });
});
