import type { MyTask, Project } from "@karsa/shared";
import { describe, expect, it } from "vitest";
import { groupByDue, groupByPerson, groupByProject } from "./task-groups";

const task = (id: string, more: Partial<MyTask> = {}) => ({ id, dueDate: null, projectId: "a", assigneeIds: [], ...more }) as unknown as MyTask;
const shape = (groups: { name: string; tasks: MyTask[] }[]) => groups.map((g) => [g.name, g.tasks.map((t) => t.id).join(" ")]);

describe("pengelompokan tugas", () => {
  it("menurut tenggat, yang paling mendesak dulu, dan kelompok kosong tidak ikut", () => {
    const tasks = [task("nanti", { dueDate: "2027-01-20" }), task("kosong"), task("lama", { dueDate: "2026-12-20" }), task("kini", { dueDate: "2026-12-28" }), task("lebih lama", { dueDate: "2026-12-10" })];
    expect(shape(groupByDue(tasks, "2026-12-28"))).toEqual([
      ["Lewat tenggat", "lebih lama lama"],
      ["Hari ini", "kini"],
      ["Nanti", "nanti"],
      ["Tanpa tenggat", "kosong"],
    ]);
  });
  it("menurut proyek, mengikuti urutan proyeknya", () => {
    const projects = [{ id: "b", name: "B" }, { id: "a", name: "A" }, { id: "c", name: "C" }] as Project[];
    expect(shape(groupByProject([task("1"), task("2", { projectId: "b" })], projects))).toEqual([["B", "2"], ["A", "1"]]);
  });
  it("menurut orang: tugas bersama tampil di dua orang, yang belum ada orangnya di akhir", () => {
    const people = [{ id: "x", name: "X" }, { id: "y", name: "Y" }];
    const tasks = [task("1", { assigneeIds: ["x", "y"] }), task("2")];
    expect(shape(groupByPerson(tasks, people, []))).toEqual([["X", "1"], ["Y", "1"], ["Belum ada orangnya", "2"]]);
    expect(shape(groupByPerson([tasks[0]!], people, ["y"]))).toEqual([["Y", "1"]]);
  });
});
