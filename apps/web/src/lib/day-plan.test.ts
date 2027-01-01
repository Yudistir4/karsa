import { describe, expect, it } from "vitest";
import type { WorkBlock } from "@karsa/shared";
import { busyMinutes, clickSlot, distance, dragSlot, drawSlot, dueBefore, focusAt, freeSlot, isContinuing, lanes, laterDate, lateSession, nextSession, withBlock } from "./day-plan";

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

describe("jendela kecil", () => {
  const work = (id: string, start: string, end: string, more: object = {}) =>
    ({ id, userId: "u", date: "2026-12-31", start, end, task: { id: `t-${id}`, done: false }, ...more }) as WorkBlock;
  const ids = (list: WorkBlock[], clock: string) => {
    const [h, m] = clock.split(":").map(Number);
    const { current, over, next, left } = focusAt(list, { date: "2026-12-31", minutes: h! * 60 + m! });
    return { current: current?.id, over: over?.id, next: next?.id, left: left.map((b) => b.id) };
  };
  const a = work("a", "12:00", "14:00");
  const b = work("b", "14:00", "15:00");
  const c = work("c", "09:00", "10:00", { date: "2027-01-01" });

  it("yang sedang jalan, lalu yang berikutnya", () => {
    expect(ids([c, b, a], "12:30")).toEqual({ current: "a", over: undefined, next: "b", left: [] });
    expect(ids([a, b, c], "11:00")).toEqual({ current: undefined, over: undefined, next: "a", left: [] });
    expect(ids([], "11:00")).toEqual({ current: undefined, over: undefined, next: undefined, left: [] });
  });
  it("jam yang habis menunggu dijawab setengah jam, lalu tinggal jadi sisa", () => {
    expect(ids([a, b, c], "15:00")).toEqual({ current: undefined, over: "b", next: "c", left: ["a"] });
    expect(ids([a, b, c], "15:30")).toEqual({ current: undefined, over: undefined, next: "c", left: ["a", "b"] });
    expect(ids([a, b, c], "14:10")).toEqual({ current: "b", over: undefined, next: "c", left: ["a"] });
  });
  it("yang selesai, yang sudah ada lanjutannya, dan tugas yang sama tidak ditanyakan lagi", () => {
    expect(ids([work("a", "12:00", "14:00", { task: { id: "t", done: true } })], "14:05").over).toBeUndefined();
    expect(ids([work("a", "12:00", "14:00", { next: { date: "2027-01-01", start: "09:00" } })], "14:05").over).toBeUndefined();
    expect(ids([a, work("d", "14:00", "15:00", { task: { id: "t-a", done: false } })], "14:05")).toMatchObject({ current: "d", left: [] });
  });
  it("kalau bertumpuk, yang mulai belakangan", () => {
    expect(ids([a, work("d", "13:00", "13:30")], "13:10").current).toBe("d");
    expect(ids([a, work("d", "13:00", "13:30")], "13:40")).toMatchObject({ current: "a", left: ["d"] });
  });
});

describe("sesi yang lewat tenggat", () => {
  const now = { date: "2027-01-06", minutes: 600 };
  const session = (date: string, task: object | null, more: object = {}) => ({ id: "a", userId: "u", date, start: "09:00", end: "09:30", task, ...more }) as WorkBlock;
  const open = { id: "t", done: false, dueDate: "2027-01-04" };
  it("hanya setelah harinya, dan selama tugasnya belum selesai", () => {
    expect(dueBefore(open, "2027-01-04")).toBeNull();
    expect(dueBefore(open, "2027-01-05")).toBe("2027-01-04");
    expect(dueBefore({ ...open, done: true }, "2027-01-05")).toBeNull();
    expect(dueBefore({ ...open, dueDate: null }, "2027-01-05")).toBeNull();
    expect(lateSession(session("2027-01-05", null), now)).toBeNull();
  });
  it("yang sudah dilanjutkan tidak ditandai lagi, yang belum tetap ditandai", () => {
    const next = { date: "2027-01-07", start: "09:00" };
    expect(lateSession(session("2027-01-05", open), now)).toBe("2027-01-04");
    expect(lateSession(session("2027-01-05", open, { next }), now)).toBeNull();
    expect(lateSession(session("2027-01-07", open, { next }), now)).toBe("2027-01-04");
  });
});
