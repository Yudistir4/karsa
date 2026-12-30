import { describe, expect, it } from "vitest";
import type { WorkBlock } from "@karsa/shared";
import { busyMinutes, clickSlot, distance, dragSlot, drawSlot, freeSlot, isContinuing, lanes, laterDate, nextSession, withBlock } from "./day-plan";

const at = (start: string, end: string) => ({ start, end });

describe("menggeser jadwal", () => {
  const nine = at("09:00", "10:30");
  it("bergerak per seperempat jam dan tidak keluar dari harinya", () => {
    expect(dragSlot(nine, "move", 22)).toEqual(at("09:15", "10:45"));
    expect(dragSlot(nine, "move", -900)).toEqual(at("00:00", "01:30"));
    expect(dragSlot(nine, "move", 1400)).toEqual(at("22:30", "24:00"));
  });
  it("ujungnya tidak bisa melewati ujung yang lain", () => {
    expect(dragSlot(nine, "end", -300)).toEqual(at("09:00", "09:15"));
    expect(dragSlot(nine, "start", 300)).toEqual(at("10:15", "10:30"));
    expect(dragSlot(nine, "end", 2000)).toEqual(at("09:00", "24:00"));
  });
  it("jadwal baru: ditarik ke atas atau ke bawah, atau diklik", () => {
    expect(drawSlot(545, 598)).toEqual(at("09:00", "10:00"));
    expect(drawSlot(598, 545)).toEqual(at("09:00", "10:00"));
    expect(drawSlot(1439, 1439)).toEqual(at("23:45", "24:00"));
    expect(clickSlot(580)).toEqual(at("09:30", "10:30"));
    expect(clickSlot(1430)).toEqual(at("23:00", "24:00"));
  });
});

describe("jadwal dalam sehari", () => {
  const [a, b, c, d] = [at("09:00", "11:00"), at("10:00", "12:00"), at("11:00", "13:00"), at("13:00", "14:00")];
  it("yang bertumpuk bersebelahan, yang bersambung tidak", () => {
    const placed = lanes([d, c, b, a]);
    expect([a, b, c, d].map((x) => placed.get(x))).toEqual([{ lane: 0, of: 2 }, { lane: 1, of: 2 }, { lane: 0, of: 2 }, { lane: 0, of: 1 }]);
  });
  it("jam yang terisi dua kali dihitung sekali", () => expect(busyMinutes([b, a, d])).toBe(240));
  it("mencari jam kosong pertama yang cukup", () => {
    expect(freeSlot([], 60, 540, 1020)).toEqual(at("09:00", "10:00"));
    expect(freeSlot([a, d], 120, 540, 1020)).toEqual(at("11:00", "13:00"));
    expect(freeSlot([a, d], 150, 540, 1020)).toEqual(at("14:00", "16:30"));
    expect(freeSlot([a, d], 60, 547, 1020)).toEqual(at("11:00", "12:00"));
    // Tidak muat sampai jam pulang: setelah yang terakhir.
    expect(freeSlot([a, d], 240, 540, 1020)).toEqual(at("14:00", "18:00"));
  });
});

describe("pindah ke minggu lain", () => {
  const block = (id: string, date: string): WorkBlock => ({ id, userId: "a", date, start: "09:00", end: "10:00", task: null });
  const week = ["2026-12-28", "2027-01-03"] as const;
  const next = ["2027-01-04", "2027-01-10"] as const;
  const moved = block("satu", "2027-01-06");
  it("hilang dari minggu lama dan muncul di minggu tujuannya", () => {
    expect(withBlock([block("satu", "2026-12-30"), block("dua", "2026-12-31")], week, moved).map((b) => b.id)).toEqual(["dua"]);
    expect(withBlock([], next, moved)).toEqual([moved]);
  });
  it("di minggu yang sama cukup berganti isinya, tanpa jadi dua", () => {
    const later = block("satu", "2027-01-03");
    expect(withBlock([block("satu", "2026-12-30")], week, later)).toEqual([later]);
  });
  it("daftar jam satu tugas hanya mengubah yang memang ada di sana", () => {
    expect(withBlock([block("satu", "2026-12-30")], null, moved)).toEqual([moved]);
    expect(withBlock([block("dua", "2026-12-30")], null, moved).map((b) => b.id)).toEqual(["dua"]);
  });
});

it("menyebut jaraknya dari sekarang", () => {
  expect(distance("2026-12-31", "2026-12-30", "hari")).toBe("Besok");
  expect(distance("2027-01-04", "2026-12-30", "hari")).toBe("5 hari lagi");
  expect(distance("2027-01-04", "2026-12-28", "minggu")).toBe("Minggu depan");
  expect(distance("2026-12-14", "2026-12-28", "minggu")).toBe("2 minggu lalu");
});

describe("melanjutkan yang belum selesai", () => {
  const now = { date: "2026-12-31", minutes: 16 * 60 + 5 };
  const session = (date: string, start: string, end: string, done = false) => ({ id: "a", userId: "u", date, start, end, task: { id: "t", done } }) as WorkBlock;
  const to = (date: string, start: string, end: string) => ({ date, start, end });
  const today = session("2026-12-31", "14:00", "16:00");

  it("jam yang sudah dijalani tidak ikut pindah kalau digeser ke nanti", () => {
    expect(isContinuing(today, to("2027-01-01", "09:00", "11:00"), now)).toBe(true);
    expect(isContinuing(today, to("2026-12-31", "16:00", "18:00"), now)).toBe(true);
    expect(isContinuing(session("2026-12-31", "15:00", "17:00"), to("2027-01-01", "15:00", "17:00"), now)).toBe(true);
  });
  it("membetulkan catatan, yang belum mulai, dan yang sudah selesai tetap dipindah", () => {
    expect(isContinuing(today, to("2026-12-31", "13:00", "15:00"), now)).toBe(false);
    expect(isContinuing(today, to("2026-12-31", "14:15", "16:15"), now)).toBe(false);
    expect(isContinuing(session("2026-12-29", "09:00", "10:00"), to("2026-12-30", "09:00", "10:00"), now)).toBe(false);
    expect(isContinuing(session("2026-12-31", "16:00", "17:00"), to("2027-01-01", "16:00", "17:00"), now)).toBe(false);
    expect(isContinuing(session("2026-12-31", "14:00", "16:00", true), to("2027-01-01", "09:00", "11:00"), now)).toBe(false);
  });
  it("lanjutannya masuk jam kosong pertama, tidak sebelum sekarang", () => {
    const work = { workStart: "09:00", workEnd: "17:00" };
    expect(nextSession([today], today, "2026-12-31", work, now)).toEqual(at("16:15", "18:15"));
    expect(nextSession([], today, "2027-01-01", work, now)).toEqual(at("09:00", "11:00"));
    expect(nextSession([{ ...session("2027-01-01", "09:00", "10:30"), id: "b" }], today, "2027-01-01", work, now)).toEqual(at("10:30", "12:30"));
    expect(nextSession([today], today, "2026-12-31", work, { ...now, minutes: 23 * 60 })).toBeNull();
  });
  it("harinya tidak pernah yang sudah lewat", () => {
    expect(laterDate("2026-12-28", 1, now.date)).toBe("2027-01-01");
    expect(laterDate("2026-12-28", 7, now.date)).toBe("2027-01-04");
    expect(laterDate("2026-12-31", 1, now.date)).toBe("2027-01-01");
  });
});
