import type { TaskCard } from "@karsa/shared";
import { describe, expect, it } from "vitest";
import { calendarDays, DEFAULT_VIEW, NOBODY, visibleTasks } from "./board-view";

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

it("kalender mulai hari Senin", () => {
  expect(calendarDays("2026-12")[0]).toBe("2026-11-30");
  expect(calendarDays("2026-06")[0]).toBe("2026-06-01");
});
