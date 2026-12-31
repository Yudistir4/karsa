import { describe, expect, it } from "vitest";
import { NATIONAL_HOLIDAYS } from "./national-holidays.ts";
import { describeRepeat, followDue, keptSlot, nextRepeat, type RepeatRule } from "./repeat.ts";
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
    expect(describeRepeat({ every: 1, unit: "month", monthDays: [1, 7] })).toBe("Setiap bulan, tanggal 1 dan 7");
  });

  const payday: RepeatRule = { every: 1, unit: "month", monthDays: [1, 7] };
  const from = (rule: RepeatRule, due: string) => nextRepeat(rule, due, due);

  it("beberapa tanggal dalam sebulan", () => {
    expect(from(payday, "2027-01-01")).toBe("2027-01-07");
    expect(from(payday, "2027-01-07")).toBe("2027-02-01");
    // Tenggat pertamanya tidak harus salah satu tanggalnya.
    expect(from(payday, "2027-01-05")).toBe("2027-01-07");
    expect(from({ ...payday, every: 2 }, "2027-01-07")).toBe("2027-03-01");
    // 30 dan 31 sama-sama jatuh di 28 Feb: cukup sekali.
    const end: RepeatRule = { every: 1, unit: "month", monthDays: [30, 31] };
    expect(from(end, "2027-01-31")).toBe("2027-02-28");
    expect(from(end, "2027-02-28")).toBe("2027-03-30");
  });

  it("yang digeser kali ini saja: berikutnya tetap dari tanggal aslinya", () => {
    expect(from({ ...payday, slot: "2027-02-01" }, "2027-01-30")).toBe("2027-02-07");
    expect(from({ ...payday, slot: "2027-01-01" }, "2027-01-04")).toBe("2027-01-07");
    expect(from({ every: 1, unit: "week", slot: "2026-12-25" }, "2026-12-26")).toBe("2027-01-01");
    expect(from({ ...payday, slot: "9999-12-31" }, "2027-01-04")).toBeNull();
    // Digeser jauh melewati beberapa jadwal: yang sudah lewat tidak dibuat.
    expect(nextRepeat({ ...payday, slot: "2027-01-01" }, "2027-03-03", "2027-03-03")).toBe("2027-03-07");
  });

  it("digeser untuk seterusnya", () => {
    const moved = followDue({ ...payday, slot: "2027-02-01" }, "2027-01-30");
    expect(moved).toEqual({ ...payday, monthDays: [7, 30], slot: "2027-01-30" });
    expect(followDue({ every: 1, unit: "month", monthDays: [31], slot: "2027-02-28" }, "2027-02-25").monthDays).toEqual([25]);
    expect(followDue({ every: 1, unit: "week", weekdays: [1, 4], slot: "2026-12-28" }, "2026-12-29").weekdays).toEqual([2, 4]);
    // Tidak sedang digeser: tidak ada yang berubah.
    expect(followDue(payday, "2027-01-05").monthDays).toEqual([1, 7]);
  });

  it("mengganti aturan menyimpan tanggal asli hanya selama masih termasuk", () => {
    const before = { rule: { ...payday, slot: "2027-02-01" }, due: "2027-01-30" };
    expect(keptSlot({ ...payday, monthDays: [1, 15] }, before, "2027-01-30")).toBe("2027-02-01");
    expect(keptSlot({ ...payday, monthDays: [7, 30] }, before, "2027-01-30")).toBeUndefined();
    expect(keptSlot({ every: 1, unit: "week", weekdays: [6] }, before, "2027-01-30")).toBeUndefined();
    expect(keptSlot({ every: 3, unit: "day" }, { rule: { every: 3, unit: "day" }, due: "2026-12-25" }, "2026-12-26")).toBe("2026-12-25");
  });
});

it("libur nasional 2027: 18 libur dan 8 cuti bersama, tanggalnya sah dan tidak kembar", () => {
  const list = NATIONAL_HOLIDAYS[2027]!;
  expect(list.filter((h) => !h.joint)).toHaveLength(18);
  expect(list.filter((h) => h.joint)).toHaveLength(8);
  expect(list.every((h) => isDate(h.date) && h.date.startsWith("2027-"))).toBe(true);
  expect(new Set(list.map((h) => h.date)).size).toBe(list.length);
});
