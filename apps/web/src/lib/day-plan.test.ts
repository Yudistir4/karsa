import { describe, expect, it } from "vitest";
import { busyMinutes, clickSlot, dragSlot, drawSlot, freeSlot, lanes } from "./day-plan";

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
