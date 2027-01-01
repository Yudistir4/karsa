import type { Column, ColumnIcon, MyTask } from "@karsa/shared";
import { describe, expect, it } from "vitest";
import { boardCards, boardLanes, columnIn } from "./all-board";

const column = (id: string, name: string, icon: ColumnIcon, isDone = false): Column => ({ id, name, icon, isDone, position: 0 });
const USUAL = [column("1", "Belum mulai", "todo"), column("2", "Dikerjakan", "progress"), column("3", "Selesai", "done", true)];

describe("papan semua proyek", () => {
  it("menggabungkan kolom sejenis, dengan nama yang paling banyak dipakai", () => {
    const names = (columns: Column[]) => boardLanes(columns).map((l) => `${l.id}:${l.name}`);
    expect(names([...USUAL, column("4", "Didesain", "progress")])).toEqual(["todo:Belum mulai", "progress:Dikerjakan", "done:Selesai"]);
    expect(names([column("1", "To do", "todo"), column("2", "To do", "todo"), column("3", "Belum mulai", "todo"), column("4", "Tayang", "flag", true)])).toEqual(["todo:To do", "done:Tayang"]);
  });

  it("selesai ditentukan isDone, bukan gambarnya", () => {
    const columns = [column("1", "Disetujui", "done"), column("2", "Tayang", "flag", true)];
    expect(columnIn(columns, "done")?.id).toBe("2");
    expect(columnIn(columns, "review")?.id).toBe("1");
    expect(columnIn(columns, "progress")).toBeUndefined();
  });

  it("tanpa backlog dan yang lama selesai; yang terakhir selesai di atas", () => {
    const task = (id: string, more: Partial<MyTask> = {}) => ({ id, columnId: "1", done: false, ...more }) as MyTask;
    const done = (id: string, finishedOn?: string) => task(id, { done: true, ...(finishedOn && { finishedOn }) });
    const tasks = [task("a"), task("ide", { columnId: null }), done("lama", "2026-12-25"), done("kemarin", "2027-01-01"), done("batas", "2026-12-26"), done("barusan"), task("b")];
    expect(boardCards(tasks, "2027-01-02").map((t) => t.id)).toEqual(["a", "b", "barusan", "kemarin", "batas"]);
  });
});
