import type { TaskCard } from "@karsa/shared";

/** Susunan papan: id kolom ke id tugasnya, dari atas ke bawah. */
export type Order = Record<string, string[]>;
export interface Slot {
  columnId: string;
  /** Urutan di kolom itu, dihitung tanpa kartu yang sedang dibawa. */
  index: number;
}

export function slotOf(order: Order, id: string): Slot | null {
  for (const [columnId, ids] of Object.entries(order)) {
    const index = ids.indexOf(id);
    if (index >= 0) return { columnId, index };
  }
  return null;
}

export const sameSlot = (a: Slot | null, b: Slot | null) => a?.columnId === b?.columnId && a?.index === b?.index;

export function place(order: Order, id: string, slot: Slot): Order {
  const next = Object.fromEntries(Object.entries(order).map(([columnId, ids]) => [columnId, ids.filter((x) => x !== id)]));
  next[slot.columnId]?.splice(slot.index, 0, id);
  return next;
}

/**
 * Celah yang puncaknya paling dekat dengan puncak kartu yang dibawa. Tinggi kartu lain dihitung seolah kartu itu
 * tidak ada, jadi hasilnya hanya bergantung pada letak tangan dan tidak pernah bolak-balik di tempat yang sama.
 */
export function nearestSlot(heights: number[], gap: number, top: number): number {
  let at = 0;
  let best = 0;
  let distance = Math.abs(top);
  heights.forEach((height, i) => {
    at += height + gap;
    if (Math.abs(top - at) < distance) {
      distance = Math.abs(top - at);
      best = i + 1;
    }
  });
  return best;
}

/** Posisi yang ditampilkan sambil menunggu server menghitung yang sebenarnya. */
export function shownPosition(tasks: TaskCard[], columnId: string | null, above?: number, below?: number): number {
  if (below !== undefined) return above === undefined ? below - 1 : (above + below) / 2;
  return Math.max(0, ...tasks.filter((t) => t.columnId === columnId).map((t) => t.position)) + 1;
}
