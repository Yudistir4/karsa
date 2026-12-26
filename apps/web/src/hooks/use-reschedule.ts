import { useCallback } from "react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { dateRange } from "@/lib/format";
import { span, type Dates } from "@/lib/gantt";
import { useTaskEdit } from "@/lib/queries";
import { toastUndo } from "@/lib/undo";

/** Ubah jadwal langsung dari Gantt atau kalender, dengan tombol untuk mengembalikannya. */
export function useReschedule() {
  const { mutate } = useTaskEdit();
  return useCallback(
    (task: Dates & { id: string; title: string }, dates: Dates) => {
      const save = (next: Dates) =>
        mutate({ id: task.id, show: next, send: () => api.patch(`/tasks/${task.id}`, next) }, { onError: () => toast.dismiss("jadwal") });
      const before = { startDate: task.startDate, dueDate: task.dueDate };
      const now = span(dates);
      save(dates);
      toastUndo(task.title, () => save(before), {
        id: "jadwal",
        description: now ? `Dijadwalkan ${dateRange(now.start, now.end)}` : "Jadwalnya dikosongkan",
      });
    },
    [mutate],
  );
}
