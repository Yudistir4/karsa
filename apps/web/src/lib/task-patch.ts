import type { TaskCard } from "@karsa/shared";

/**
 * Daftar tugas setelah satu tugas berubah, dipakai untuk menampilkan hasilnya sebelum server menjawab. Hitungan "1/4" di
 * induknya ikut berubah. null = tugasnya dihapus beserta subtugasnya.
 */
export function patchTasks<T extends TaskCard>(list: T[], id: string, show: Partial<TaskCard> | null): T[] {
  const before = list.find((t) => t.id === id);
  if (!before) return list;
  const count = countChange(before, show);
  const kept = show ? list : list.filter((t) => t.id !== id && t.parentId !== id);
  return kept.map((t) => (t.id === id ? { ...t, ...show } : t.id === before.parentId ? { ...t, ...count(t) } : t));
}

/** Hitungan induk sesudah salah satu subtugasnya berubah. */
export function countChange(before: TaskCard, show: Partial<TaskCard> | null) {
  const leaves = !show || show.parentId === null;
  const done = !leaves && (show.done ?? before.done);
  return ({ subtaskTotal, subtaskDone }: Pick<TaskCard, "subtaskTotal" | "subtaskDone">) => ({
    subtaskTotal: subtaskTotal - Number(leaves),
    subtaskDone: subtaskDone + Number(done) - Number(before.done),
  });
}
