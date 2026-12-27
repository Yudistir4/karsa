import type { TaskCard } from "@karsa/shared";
import { describe, expect, it } from "vitest";
import { patchTasks } from "./task-patch";

const task = (id: string, over: Partial<TaskCard> = {}) => ({ id, parentId: null, done: false, subtaskTotal: 0, subtaskDone: 0, ...over }) as TaskCard;
const list = [
  task("induk", { subtaskTotal: 2, subtaskDone: 1 }),
  task("a", { parentId: "induk" }),
  task("b", { parentId: "induk", done: true }),
  task("lain"),
];
const count = (tasks: TaskCard[]) => {
  const { subtaskDone, subtaskTotal } = tasks.find((t) => t.id === "induk")!;
  return `${subtaskDone}/${subtaskTotal}`;
};

describe("hitungan subtugas di induknya", () => {
  it("naik saat dicentang dan turun saat centangnya dilepas", () => {
    expect(count(patchTasks(list, "a", { done: true }))).toBe("2/2");
    expect(count(patchTasks(list, "b", { done: false }))).toBe("0/2");
  });
  it("tetap kalau yang berubah bukan selesainya", () => {
    expect(count(patchTasks(list, "b", { title: "baru" }))).toBe("1/2");
    expect(count(patchTasks(list, "b", { done: true }))).toBe("1/2");
  });
  it("berkurang saat subtugasnya dihapus atau dilepas dari induknya", () => {
    expect(count(patchTasks(list, "b", null))).toBe("0/1");
    expect(count(patchTasks(list, "a", { parentId: null }))).toBe("1/1");
  });
});

it("menghapus induk membawa subtugasnya", () => expect(patchTasks(list, "induk", null).map((t) => t.id)).toEqual(["lain"]));
it("tugas yang tidak ada di daftar tidak mengubah apa pun", () => expect(patchTasks(list, "x", null)).toBe(list));
