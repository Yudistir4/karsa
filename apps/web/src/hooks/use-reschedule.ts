import { describeRepeat, followDue, type TaskDetail } from "@karsa/shared";
import { useCallback } from "react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { dateRange, shortDate } from "@/lib/format";
import { span, type Dates } from "@/lib/gantt";
import { useTaskEdit } from "@/lib/queries";
import { toastUndo } from "@/lib/undo";

type Movable = Dates & { id: string; title: string; repeats?: boolean };

/** Ubah jadwal beberapa tugas sekaligus, dengan satu tombol untuk mengembalikan semuanya. */
export function useRescheduleAll() {
  const { mutate } = useTaskEdit();
  /** Tenggat tugas berulang yang baru digeser kali ini saja, dipakai seterusnya. */
  const follow = useCallback(
    ({ id, title }: Movable) => {
      const save = (repeat: TaskDetail["repeat"]) => api.patch(`/tasks/${id}`, { repeat });
      const send = async () => {
        // Dibaca setelah geserannya sampai di server, karena perubahan tugas dikirim bergantian.
        const { repeat, dueDate } = await api.get<TaskDetail>(`/tasks/${id}`);
        if (!repeat || !dueDate) return;
        const next = followDue(repeat, dueDate);
        await save(next);
        toastUndo(title, () => mutate({ id, show: {}, send: () => save(repeat) }), {
          id: "jadwal-seterusnya",
          description: `${describeRepeat(next)}, mulai sekarang`,
        });
      };
      mutate({ id, show: {}, send });
    },
    [mutate],
  );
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
      const { task, dates } = first;
      const due = one && dates.dueDate !== task.dueDate ? dates.dueDate : null;
      const once = task.repeats ? due : null;
      const plain = due && dates.startDate === task.startDate ? `Tenggatnya jadi ${shortDate(due)}` : now ? `Dijadwalkan ${dateRange(now.start, now.end)}` : "Jadwalnya dikosongkan";
      toastUndo(one ? first.task.title : `${moves.length} tugas dijadwalkan ulang`, () => before.forEach(({ id, dates }) => save(id, dates)), {
        id: "jadwal",
        ...(once && { cancel: { label: "Seterusnya juga", onClick: () => follow(task) } }),
        description: once ? `Dipindah ke ${shortDate(once)}, kali ini saja` : one ? plain : moves.map((m) => m.task.title).join(", "),
      });
    },
    [mutate, follow],
  );
}

/** Ubah jadwal langsung dari Gantt atau kalender, dengan tombol untuk mengembalikannya. */
export function useReschedule() {
  const all = useRescheduleAll();
  return useCallback((task: Movable, dates: Dates) => all([{ task, dates }]), [all]);
}
