import { describe, expect, it } from "vitest";
import { formatDuration } from "./attendance.ts";
import { parseDuration } from "./duration.ts";

describe("lama waktu yang diketik", () => {
  it.each([
    ["90", 90],
    ["2", 120],
    ["8", 480],
    ["9", 9],
    ["15", 15],
    ["1,5", 90],
    ["2m", 2],
    ["90m", 90],
    ["45 menit", 45],
    ["45 mnt", 45],
    ["1j", 60],
    ["1j 30m", 90],
    ["1j30m", 90],
    ["1j 30", 90],
    ["2 jam 15 menit", 135],
    ["1,5 jam", 90],
    ["1.5j", 90],
    ["0,25 jam", 15],
    ["1:30", 90],
    ["0:05", 5],
    ["  2  JAM ", 120],
    ["24j", 1440],
  ])("%s", (text, minutes) => expect(parseDuration(text)).toBe(minutes));

  it.each(["", " ", "0", "0j", "0:00", "-5", "-1j", "1:75", "9,5", "jam", "satu jam", "1j 30m 20", "1j -5m", "24j 1m", "1441", "1e3", "9".repeat(400)])(
    "menolak %j",
    (text) => expect(parseDuration(text)).toBeNull(),
  );

  it("batasnya bisa diatur", () => {
    expect(parseDuration("40j")).toBeNull();
    expect(parseDuration("40j", 60_000)).toBe(2400);
    expect(parseDuration("1000j 1m", 60_000)).toBeNull();
  });

  it("membaca lagi tulisan yang ditampilkan aplikasi", () => {
    for (const minutes of [5, 60, 95, 1440]) expect(parseDuration(formatDuration(minutes))).toBe(minutes);
  });
});
