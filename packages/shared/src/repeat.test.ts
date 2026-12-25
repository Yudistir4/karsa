import { describe, expect, it } from "vitest";
import { NATIONAL_HOLIDAYS } from "./national-holidays.ts";
import { describeRepeat, nextRepeat } from "./repeat.ts";
import { isDate } from "./time.ts";

describe("tugas berulang", () => {
  it("harian dan mingguan", () => {
    expect(nextRepeat({ every: 1, unit: "day" }, "2026-12-31", "2026-12-31")).toBe("2027-01-01");
    // 25 Des 2026 itu Jumat.
    expect(nextRepeat({ every: 1, unit: "week" }, "2026-12-25", "2026-12-25")).toBe("2027-01-01");
    expect(nextRepeat({ every: 1, unit: "week", weekdays: [1, 4] }, "2026-12-25", "2026-12-25")).toBe("2026-12-28");
    expect(nextRepeat({ every: 1, unit: "week", weekdays: [1, 4] }, "2026-12-28", "2026-12-28")).toBe("2026-12-31");
  });

  it("dua mingguan menghabiskan hari di minggu yang sama dulu", () => {
    const rule = { every: 2, unit: "week" as const, weekdays: [1, 5] };
    expect(nextRepeat(rule, "2026-12-21", "2026-12-21")).toBe("2026-12-25");
    expect(nextRepeat(rule, "2026-12-25", "2026-12-25")).toBe("2027-01-04");
  });

  it("bulanan tanggal 31 kembali ke 31", () => {
    const rule = { every: 1, unit: "month" as const, monthDay: 31 };
    expect(nextRepeat(rule, "2027-01-31", "2027-01-31")).toBe("2027-02-28");
    expect(nextRepeat(rule, "2027-02-28", "2027-02-28")).toBe("2027-03-31");
    expect(nextRepeat({ every: 3, unit: "month" }, "2026-11-30", "2026-11-30")).toBe("2027-02-28");
  });

  it("melompati jadwal yang terlewat dan berhenti di batas akhir", () => {
    expect(nextRepeat({ every: 1, unit: "week" }, "2026-12-04", "2026-12-25")).toBe("2026-12-25");
    expect(nextRepeat({ every: 1, unit: "day", until: "2026-12-25" }, "2026-12-25", "2026-12-25")).toBeNull();
    expect(nextRepeat({ every: 1, unit: "day", until: "2026-12-26" }, "2026-12-25", "2026-12-25")).toBe("2026-12-26");
  });

  it("melompat jauh tetap jatuh di minggu dan hari yang benar", () => {
    // Senin 14 Des 2026 tepat 54 minggu setelah Senin 1 Des 2025, jadi minggunya kena dan minggu depannya tidak.
    const rule = { every: 2, unit: "week" as const, weekdays: [1, 4] };
    expect(nextRepeat(rule, "2025-12-01", "2026-12-15")).toBe("2026-12-17");
    expect(nextRepeat(rule, "2025-12-01", "2026-12-18")).toBe("2026-12-28");
    expect(nextRepeat({ every: 3, unit: "day" }, "2025-12-01", "2026-12-25")).toBe("2026-12-26");
    expect(nextRepeat({ every: 3, unit: "day" }, "2025-12-01", "2026-12-26")).toBe("2026-12-26");
  });

  it("tahun yang salah ketik tidak membuat hitungannya macet", () => {
    const start = Date.now();
    expect(nextRepeat({ every: 1, unit: "day" }, "0026-12-25", "2026-12-25")).toBe("2026-12-25");
    expect(nextRepeat({ every: 1, unit: "week" }, "0026-12-25", "2026-12-25")).toBe("2026-12-25");
    expect(nextRepeat({ every: 1, unit: "day" }, "9999-12-31", "2026-12-25")).toBeNull();
    expect(nextRepeat({ every: 1, unit: "month", monthDay: 31 }, "9999-12-31", "2026-12-25")).toBeNull();
    expect(Date.now() - start).toBeLessThan(500);
  });

  it("bisa dijelaskan dengan kata-kata", () => {
    expect(describeRepeat({ every: 1, unit: "week", weekdays: [0, 4, 1] })).toBe("Setiap minggu, Senin, Kamis dan Minggu");
    expect(describeRepeat({ every: 2, unit: "month", monthDay: 5 })).toBe("Setiap 2 bulan, tanggal 5");
  });
});

it("libur nasional 2027: 18 libur dan 8 cuti bersama, tanggalnya sah dan tidak kembar", () => {
  const list = NATIONAL_HOLIDAYS[2027]!;
  expect(list.filter((h) => !h.joint)).toHaveLength(18);
  expect(list.filter((h) => h.joint)).toHaveLength(8);
  expect(list.every((h) => isDate(h.date) && h.date.startsWith("2027-"))).toBe(true);
  expect(new Set(list.map((h) => h.date)).size).toBe(list.length);
});
