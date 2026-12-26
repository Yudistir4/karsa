import { describe, expect, it } from "vitest";
import { activityKind, mergeActivities } from "./activity.ts";
import type { Activity } from "./types.ts";

const at = (id: string, time: string, text: string, userId = "andi"): Activity => ({
  id,
  userId,
  text,
  taskId: "t",
  projectId: "p",
  taskCode: "KOPI-1",
  taskTitle: "Tugas",
  createdAt: `2026-12-26T${time}:00.000Z`,
});
const ids = (list: Activity[]) => mergeActivities(list, (a) => `${a.userId}|${activityKind(a.text)}`).map((g) => g.map((a) => a.id));

describe("riwayat yang digabung", () => {
  it("menyatukan geseran jadwal yang beruntun, juga kalau diselingi perubahan lain", () =>
    expect(
      ids([
        at("e", "09:20", "menjadwalkan 3 Jan sampai 7 Jan"),
        at("d", "09:15", "menjadwalkan 2 Jan sampai 6 Jan"),
        at("c", "09:12", "memindahkan ke Dikerjakan"),
        at("b", "09:10", "menjadwalkan 1 Jan sampai 5 Jan"),
      ]),
    ).toEqual([["e", "d", "b"], ["c"]]));
  it("memisahkan orang yang berbeda dan yang jaraknya lebih dari satu jam", () =>
    expect(
      ids([
        at("d", "12:00", "mengatur tenggat 9 Jan"),
        at("c", "10:30", "mengatur tenggat 8 Jan"),
        at("b", "10:20", "mengatur tenggat 7 Jan", "budi"),
        at("a", "10:00", "mengatur tenggat 6 Jan"),
      ]),
    ).toEqual([["d"], ["c", "a"], ["b"]]));
  it("tidak menyatukan tanggal mulai dengan tenggat", () =>
    expect(ids([at("b", "09:01", "mengatur tenggat 9 Jan"), at("a", "09:00", "mengatur tanggal mulai 8 Jan")])).toEqual([["b"], ["a"]]));
});
