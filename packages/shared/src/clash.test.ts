import { describe, expect, it } from "vitest";
import { readCalendar } from "./calendar.ts";
import { dailyLoad, findAwayClashes, findOverlaps, takeTurns, type ClashTask, type PlannedHours } from "./clash.ts";

// 28 Des 2026 hari Senin.
const workdays = readCalendar({ workDays: [1, 2, 3, 4, 5], pastWorkDays: [], holidays: [{ date: "2027-01-01", name: "Tahun Baru" }] });
const today = "2026-12-28";
/** Cukup lama untuk memenuhi setiap harinya sendirian. */
const LONG = 9000;
const task = (id: string, startDate: string | null, dueDate: string | null, more: Partial<ClashTask> = {}): ClashTask => ({
  id,
  title: id,
  startDate,
  dueDate,
  done: false,
  assigneeIds: ["budi"],
  estimateMin: LONG,
  ...more,
});
const hour = (taskId: string, date: string, start: string, end: string, userId = "budi"): PlannedHours => ({ taskId, userId, date, start, end });
const find = (tasks: ClashTask[], more: object = {}) => findOverlaps(tasks, { workdays, today, ...more });

describe("tidak muat sehari", () => {
  it("beberapa tugas di hari yang sama tidak bentrok kalau lamanya tidak diketahui", () => {
    const unknown = ["a", "b", "c", "d"].map((id) => task(id, "2026-12-28", "2026-12-30", { estimateMin: null }));
    expect(find(unknown)).toEqual([]);
    expect(find([...unknown, task("e", "2026-12-28", "2026-12-28")])).toEqual([]);
    expect(find([...unknown, task("e", "2026-12-28", "2026-12-28", { estimateMin: 300 }), task("f", "2026-12-28", "2026-12-28", { estimateMin: 200 })])).toMatchObject([{ reason: "beban", minutes: 500, taskIds: ["e", "f"] }]);
  });

  it("hanya untuk orang yang sama, di hari yang sama, dan yang belum selesai", () => {
    const a = task("a", "2026-12-28", "2026-12-30");
    expect(find([a, task("b", "2026-12-30", "2027-01-05")])).toEqual([
      { userId: "budi", reason: "beban", minutes: 5250, start: "2026-12-30", end: "2026-12-30", taskIds: ["a", "b"], days: [{ date: "2026-12-30", taskIds: ["a", "b"] }] },
    ]);
    expect(find([a, task("b", "2026-12-31", "2027-01-05")])).toEqual([]);
    expect(find([a, task("b", "2026-12-28", "2026-12-30", { assigneeIds: ["dewi"] })])).toEqual([]);
    expect(find([a, task("b", "2026-12-28", "2026-12-30", { done: true })])).toEqual([]);
  });

  it("yang sudah lewat tidak dihitung", () => {
    const [a, b] = [task("a", "2026-12-21", "2026-12-28"), task("b", "2026-12-21", "2026-12-24")];
    expect(find([a, b])).toEqual([]);
    expect(find([a, task("b", "2026-12-21", "2026-12-28")])).toMatchObject([{ start: today, end: today }]);
  });

  it("akhir pekan dan hari libur tidak memutus bentrokan, dan tidak menjadi bentrokan sendiri", () => {
    const [a, b] = [task("a", "2026-12-31", "2027-01-05"), task("b", "2026-12-31", "2027-01-04")];
    const [found] = find([a, b]);
    expect(found).toMatchObject({ start: "2026-12-31", end: "2027-01-04" });
    expect(found!.days.map((d) => d.date)).toEqual(["2026-12-31", "2027-01-04"]);
    expect(find([task("a", "2026-12-28", "2027-01-02"), task("b", "2027-01-02", "2027-01-06")])).toEqual([]);
    // Dua-duanya sengaja ditaruh di hari Sabtu.
    expect(find([task("a", "2027-01-02", "2027-01-02"), task("b", "2027-01-02", "2027-01-02")])).toHaveLength(1);
  });

  it("yang bersambung jadi satu, dengan puncaknya", () => {
    const tasks = [task("a", "2026-12-28", "2027-01-08"), task("b", "2026-12-28", "2026-12-29"), task("c", "2026-12-29", "2026-12-30"), task("d", "2027-01-05", "2027-01-05")];
    expect(find(tasks)).toMatchObject([
      { userId: "budi", start: "2026-12-28", end: "2026-12-30", taskIds: ["a", "b", "c"], minutes: 10_000 },
      { userId: "budi", start: "2027-01-05", end: "2027-01-05", taskIds: ["a", "d"], minutes: 10_000 },
    ]);
  });

  it("induk dan subtugasnya bukan dua pekerjaan", () => {
    const parent = task("induk", "2026-12-28", "2026-12-30");
    expect(find([parent, task("anak", "2026-12-29", "2026-12-29", { parentId: "induk" })])).toEqual([]);
    expect(find([parent, task("anak", "2026-12-29", "2026-12-29", { parentId: "induk" }), task("lain", "2026-12-29", "2026-12-29")])).toMatchObject([
      { start: "2026-12-29", end: "2026-12-29", taskIds: ["anak", "lain"] },
    ]);
  });

  it("tidak dihitung kalau perkiraannya masih muat sehari", () => {
    const pair = (first: number, second: number | null) =>
      find([task("a", "2026-12-28", "2026-12-29", { estimateMin: first }), task("b", "2026-12-28", "2026-12-28", { estimateMin: second })]);
    expect(pair(480, 240)).toEqual([]);
    expect(pair(480, 241)).toHaveLength(1);
    expect(pair(900, null)).toEqual([]);
  });

  it("jam yang disisihkan lebih dipercaya daripada perkiraan, dan jam yang sama selalu bentrok", () => {
    const tasks = [task("a", "2026-12-28", "2026-12-28"), task("b", "2026-12-28", "2026-12-28", { estimateMin: 900 })];
    expect(find(tasks, { hours: [hour("a", today, "09:00", "12:00"), hour("b", today, "12:00", "16:00")] })).toEqual([]);
    expect(find(tasks, { hours: [hour("a", today, "09:00", "12:00"), hour("b", today, "11:30", "13:00")] })).toMatchObject([{ reason: "jam", taskIds: ["a", "b"] }]);
    // Sesi tugas yang tanggalnya di hari lain pun ikut mengisi harinya.
    expect(find([...tasks, task("c", "2027-01-06", "2027-01-06")], { hours: [hour("a", today, "08:00", "12:00"), hour("b", today, "12:00", "15:00"), hour("c", today, "15:00", "17:00")] })).toMatchObject([{ reason: "beban", minutes: 540, taskIds: ["a", "b", "c"] }]);
    // Jamnya di luar tanggal tugasnya pun tetap diperiksa.
    expect(find(tasks, { hours: [hour("a", "2026-12-30", "09:00", "12:00"), hour("b", "2026-12-30", "10:00", "11:00")] })).toMatchObject([
      { reason: "beban", start: today, end: today },
      { reason: "jam", start: "2026-12-30", end: "2026-12-30", taskIds: ["a", "b"] },
    ]);
  });

  it("di tim satu orang, tugas tanpa penanggung jawab dianggap miliknya", () => {
    const tasks = [task("a", "2026-12-28", "2026-12-28", { assigneeIds: [] }), task("b", "2026-12-28", "2026-12-28")];
    expect(find(tasks)).toEqual([]);
    expect(find(tasks, { alone: "budi" })).toHaveLength(1);
  });
});

it("beban per hari hanya memuat hari yang ada pekerjaannya", () => {
  const load = dailyLoad([task("a", "2026-12-31", "2027-01-04"), task("b", "2027-01-04", "2027-01-04")], { workdays, today });
  expect(load.get("budi")).toEqual([
    { date: "2026-12-31", taskIds: ["a"], crowded: null },
    { date: "2027-01-04", taskIds: ["a", "b"], crowded: { reason: "beban", taskIds: ["a", "b"], minutes: 13_500 } },
  ]);
});

describe("tugas saat orangnya tidak masuk", () => {
  const away = (startDate: string, endDate: string, pending = false) => [{ userId: "budi", startDate, endDate, pending }];
  const clash = (t: ClashTask, a: ReturnType<typeof away>) => findAwayClashes([t], a, { workdays, today }).length;
  it("tenggatnya di tengah cuti, atau seluruh harinya cuti", () => {
    const work = task("a", "2026-12-28", "2027-01-05");
    expect(clash(work, away("2027-01-04", "2027-01-08"))).toBe(1);
    expect(clash(work, away("2026-12-29", "2026-12-30"))).toBe(0);
    expect(clash(task("a", "2026-12-29", null), away("2026-12-29", "2026-12-30"))).toBe(1);
  });
  it("bukan cuti orang lain, dan bukan yang belum disetujui", () => {
    expect(clash(task("a", null, "2026-12-29", { assigneeIds: ["dewi"] }), away("2026-12-29", "2026-12-30"))).toBe(0);
    expect(clash(task("a", null, "2026-12-29"), away("2026-12-29", "2026-12-30", true))).toBe(0);
  });
});

describe("dikerjakan bergantian", () => {
  const turns = (...tasks: ClashTask[]) => takeTurns(tasks, workdays).map(({ task: t, span }) => [t.id, span.start, span.end]);
  it("yang belakangan mundur ke hari kerja berikutnya, dengan lama yang sama", () =>
    expect(turns(task("b", "2026-12-29", "2026-12-30"), task("a", "2026-12-28", "2026-12-31"), task("c", "2027-01-05", "2027-01-05"))).toEqual([
      ["b", "2027-01-04", "2027-01-05"],
      ["c", "2027-01-06", "2027-01-06"],
    ]));
  it("yang tidak bertumpuk dibiarkan", () => expect(turns(task("a", "2026-12-28", "2026-12-29"), task("b", "2026-12-30", "2026-12-30"))).toEqual([]));
});
