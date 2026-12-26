import { beforeEach, describe, expect, it, vi } from "vitest";

const shown: { id: number; click: () => void }[] = [];
const dismissed: unknown[] = [];
vi.mock("sonner", () => {
  const toast = (_: string, options: { action?: { onClick: () => void } }) => {
    shown.push({ id: shown.length + 1, click: options.action?.onClick ?? (() => {}) });
    return shown.length;
  };
  return { toast: Object.assign(toast, { dismiss: (id: unknown) => dismissed.push(id) }) };
});
vi.stubGlobal("window", { matchMedia: () => ({ matches: false }) });
const { rememberUndo, toastUndo, undoLast } = await import("./undo");

describe("urungkan", () => {
  const done: string[] = [];
  beforeEach(() => {
    vi.useFakeTimers();
    while (undoLast());
    done.length = shown.length = dismissed.length = 0;
  });

  it("mundur satu per satu dari yang terakhir", () => {
    toastUndo("Tugas dihapus", () => done.push("a"));
    rememberUndo(() => done.push("b"));
    toastUndo("Tugas dihapus", () => done.push("c"));
    expect([undoLast(), undoLast(), undoLast(), undoLast()]).toEqual([true, true, true, false]);
    expect(done).toEqual(["c", "b", "a"]);
  });

  it("yang sudah diurungkan lewat kabarnya tidak diulang oleh Ctrl+Z", () => {
    toastUndo("Tugas dihapus", () => done.push("a"));
    toastUndo("Tugas dihapus", () => done.push("b"));
    shown[1]!.click();
    undoLast();
    expect(done).toEqual(["b", "a"]);
  });

  it("perubahan yang ditolak server ditarik beserta kabarnya", () => {
    const retract = toastUndo("Tugas dihapus", () => done.push("a"));
    retract();
    expect(dismissed).toEqual([1]);
    expect(undoLast()).toBe(false);
  });

  it("yang sudah lewat semenit tidak ikut kembali", () => {
    rememberUndo(() => done.push("a"));
    vi.advanceTimersByTime(61_000);
    expect(undoLast()).toBe(false);
    expect(done).toEqual([]);
  });
});
