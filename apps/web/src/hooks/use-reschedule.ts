import { useCallback } from "react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { dateRange } from "@/lib/format";
import { span, type Dates } from "@/lib/gantt";
import { useTaskEdit } from "@/lib/queries";
import { toastUndo } from "@/lib/undo";

type Movable = Dates & { id: string; title: string };

/** Ubah jadwal beberapa tugas sekaligus, dengan satu tombol untuk mengembalikan semuanya. */
export function useRescheduleAll() {
  const { mutate } = useTaskEdit();
  return useCallback(
    (moves: { task: Movable; dates: Dates }[]) => {
      const save = (id: string, next: Dates) =>
        mutate({ id, show: next, send: () => api.patch(`/tasks/${id}`, next) }, { onError: () => toast.dismiss("jadwal") });
      const before = moves.map(({ task }) => ({ id: task.id, dates: { startDate: task.startDate, dueDate: task.dueDate } }));
      for (const { task, dates } of moves) save(task.id, dates);
      const [first] = moves;
      if (!first) return;
      const now = span(first.dates);
      const one = moves.length === 1;
      toastUndo(one ? first.task.title : `${moves.length} tugas dijadwalkan ulang`, () => before.forEach(({ id, dates }) => save(id, dates)), {
        id: "jadwal",
        description: !one ? moves.map((m) => m.task.title).join(", ") : now ? `Dijadwalkan ${dateRange(now.start, now.end)}` : "Jadwalnya dikosongkan",
      });
    },
    [mutate],
  );
}

/** Ubah jadwal langsung dari Gantt atau kalender, dengan tombol untuk mengembalikannya. */
export function useReschedule() {
  const all = useRescheduleAll();
  return useCallback((task: Movable, dates: Dates) => all([{ task, dates }]), [all]);
}
