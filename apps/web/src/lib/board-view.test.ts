import type { TaskCard } from "@karsa/shared";
import { describe, expect, it } from "vitest";
import { calendarDays, DEFAULT_VIEW, families, NOBODY, stage, visibleTasks } from "./board-view";

const task = (over: Partial<TaskCard>): TaskCard => ({
  id: over.title ?? "x",
  projectId: "p",
  columnId: "c",
  parentId: null,
  createdBy: "a",
  code: "WK-1",
  title: "x",
  priority: "none",
  startDate: null,
  dueDate: null,
  position: 1,
  done: false,
  assigneeIds: [],
  labelIds: [],
  commentCount: 0,
  attachmentCount: 0,
  blocked: false,
  repeats: false,
  estimateMin: null,
  loggedMin: 0,
  subtaskTotal: 0,
  subtaskDone: 0,
  ...over,
});
const today = "2026-12-25";
const titles = (tasks: TaskCard[], view: object, query = "") =>
  visibleTasks(tasks, { ...DEFAULT_VIEW, ...view }, query, today).map((t) => t.title);

describe("saringan", () => {
  const tasks = [
    task({ title: "lewat", dueDate: "2026-12-20", assigneeIds: ["budi"], position: 3 }),
    task({ title: "beres", dueDate: "2026-12-20", done: true, position: 2 }),
    task({ title: "nanti", dueDate: "2027-02-01", priority: "urgent", position: 1 }),
    task({ title: "anak", parentId: "lewat", position: 4 }),
  ];
  it("tugas selesai tidak dianggap lewat tenggat", () => expect(titles(tasks, { due: "late" })).toEqual(["lewat"]));
  it("bisa memilih yang belum ada orangnya", () =>
    expect(titles(tasks, { assignees: [NOBODY], subtasks: false })).toEqual(["nanti", "beres"]));
  it("mengurutkan tenggat dengan yang kosong di akhir", () =>
    expect(titles(tasks, { sort: "due" })).toEqual(["beres", "lewat", "nanti", "anak"]));
  it("mencari lewat kode", () => expect(titles(tasks, {}, "wk-1")).toHaveLength(4));
});

it("subtugas masuk ke induknya, dan berdiri sendiri kalau induknya tidak tampil", () => {
  const tasks = [
    task({ title: "anak 2", parentId: "induk", code: "WK-10", columnId: "lain" }),
    task({ title: "induk" }),
    task({ title: "lepas", parentId: "tersaring" }),
    task({ title: "anak 1", parentId: "induk", code: "WK-9" }),
  ];
  expect(families(tasks).map((f) => [f.task.title, f.subtasks.map((s) => s.title)])).toEqual([
    ["induk", ["anak 1", "anak 2"]],
    ["lepas", []],
  ]);
});

it("kolom subtugas disebut hanya kalau sedang berjalan", () => {
  const columns = [{ id: "belum" }, { id: "jalan" }, { id: "beres" }];
  expect(stage({ columnId: "belum", done: false }, columns)).toBeUndefined();
  expect(stage({ columnId: "jalan", done: false }, columns)?.id).toBe("jalan");
  expect(stage({ columnId: "beres", done: true }, columns)).toBeUndefined();
});

it("kalender mulai hari Senin", () => {
  expect(calendarDays("2026-12")[0]).toBe("2026-11-30");
  expect(calendarDays("2026-06")[0]).toBe("2026-06-01");
});
