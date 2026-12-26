import { describe, expect, it } from "vitest";
import { dragSpan, edgeSpeed, findWaits, ganttRange, guessDays, pastTasks, rowOrder, toDates, type GanttTask } from "./gantt";

const task = (id: string, startDate: string | null, dueDate: string | null, parentId: string | null = null): GanttTask => ({
  id,
  title: id,
  startDate,
  dueDate,
  parentId,
  done: false,
});

describe("rentang Gantt", () => {
  it("selalu memuat hari ini, dengan ruang di kedua sisi", () =>
    expect(ganttRange([task("a", "2027-01-10", "2027-01-20")], "2026-12-25")).toEqual({ start: "2026-12-18", end: "2027-02-10" }));
});

describe("tugas lama yang dilipat", () => {
  const done = (t: GanttTask) => ({ ...t, done: true });
  const past = (...tasks: GanttTask[]) => [...pastTasks(tasks, "2026-12-26")];
  it("hanya yang selesai dan jadwalnya sudah lewat", () =>
    expect(
      past(
        done(task("lama", "2026-12-01", "2026-12-05")),
        done(task("baru", "2026-12-20", "2026-12-26")),
        task("telat", "2026-12-01", "2026-12-05"),
        done(task("tanpa tanggal", null, null)),
      ),
    ).toEqual(["lama"]));
  it("tidak memisahkan induk dari subtugasnya", () => {
    const parent = done(task("induk", "2026-12-01", "2026-12-05"));
    expect(past(parent, task("anak", null, null, "induk"))).toEqual([]);
    expect(past(parent, done(task("anak", null, null, "induk")))).toEqual(["induk", "anak"]);
  });
});

describe("tugas yang menunggu", () => {
  const early = task("awal", "2026-12-28", "2026-12-29");
  const late = task("akhir", "2026-12-28", "2027-01-04");
  const waiting = task("menunggu", "2026-12-28", "2026-12-31");
  const links = [
    { from: "awal", to: "menunggu" },
    { from: "akhir", to: "menunggu" },
  ];
  it("menyebut yang paling akhir selesai di antara yang didahului", () =>
    expect(findWaits([early, late, waiting], links).get("menunggu")).toEqual({
      titles: ["awal", "akhir"],
      clash: { id: "akhir", title: "akhir", end: "2027-01-04" },
    }));
  it("tidak bentrok kalau mulainya di hari yang sama dengan selesainya, atau yang ditunggu sudah beres", () => {
    expect(findWaits([early, { ...waiting, startDate: "2026-12-29" }], links).get("menunggu")?.clash).toBeNull();
    expect(findWaits([{ ...early, done: true }, waiting], links).has("menunggu")).toBe(false);
  });
  it("memakai jadwal yang sedang digeser", () => {
    const moved = findWaits([early, waiting], links, (t) => (t.id === "menunggu" ? { start: "2026-12-30", end: "2027-01-02" } : { start: t.startDate!, end: t.dueDate! }));
    expect(moved.get("menunggu")?.clash).toBeNull();
  });
});

it("bergulir di tepi cukup pelan untuk berhenti di hari yang dituju", () => {
  expect(edgeSpeed(0)).toBeLessThanOrEqual(3);
  expect(edgeSpeed(5)).toBe(edgeSpeed(1));
});

describe("menggeser balok", () => {
  const bar = { start: "2026-12-10", end: "2026-12-12" };
  it("ujungnya tidak bisa melewati ujung lainnya", () => {
    expect(dragSpan(bar, "start", 9)).toEqual({ start: "2026-12-12", end: "2026-12-12" });
    expect(dragSpan(bar, "end", -9)).toEqual({ start: "2026-12-10", end: "2026-12-10" });
    expect(dragSpan(bar, "move", 25)).toEqual({ start: "2027-01-04", end: "2027-01-06" });
  });
  it("balok baru bisa ditarik ke dua arah", () => {
    const day = { start: "2026-12-10", end: "2026-12-10" };
    expect(dragSpan(day, "new", 3)).toEqual({ start: "2026-12-10", end: "2026-12-13" });
    expect(dragSpan(day, "new", -2)).toEqual({ start: "2026-12-08", end: "2026-12-10" });
  });
  it("tugas yang hanya punya tenggat tidak tiba-tiba punya tanggal mulai", () => {
    const due = { startDate: null, dueDate: "2026-12-10" };
    const next = { start: "2026-12-14", end: "2026-12-14" };
    expect(toDates(due, "move", next)).toEqual({ startDate: null, dueDate: "2026-12-14" });
    expect(toDates(due, "end", { start: "2026-12-10", end: "2026-12-14" })).toEqual({ startDate: "2026-12-10", dueDate: "2026-12-14" });
  });
  it("lamanya ditebak dari perkiraan waktu", () => expect([null, 60, 480, 481, 960].map(guessDays)).toEqual([1, 1, 1, 2, 2]));
});

describe("urutan baris", () => {
  const tasks = [
    task("b", "2026-12-20", "2026-12-22"),
    task("anak-b", "2026-12-21", "2026-12-21", "b"),
    task("a", "2026-12-10", "2026-12-30"),
    task("kosong", null, null),
    task("anak-kosong", null, null, "a"),
  ];
  const first = rowOrder(tasks);
  it("menurut tanggal, subtugas di bawah induknya, yang belum bertanggal terpisah", () =>
    expect(first).toEqual({ dated: ["a", "b", "anak-b"], undated: ["kosong", "anak-kosong"] }));
  it("baris tidak berpindah setelah tanggalnya diubah atau baru diisi", () => {
    const moved = [task("b", "2026-12-01", "2026-12-02"), tasks[1]!, tasks[2]!, task("kosong", "2026-12-05", "2026-12-06"), tasks[4]!];
    expect(rowOrder(moved, first)).toEqual(first);
  });
  it("tugas baru masuk di tempat yang sesuai, yang dihapus hilang", () => {
    const next = [tasks[0]!, tasks[1]!, tasks[3]!, task("baru", "2026-12-25", "2026-12-26"), task("ide", null, null)];
    expect(rowOrder(next, first)).toEqual({ dated: ["b", "anak-b", "baru"], undated: ["kosong", "ide"] });
  });
});
