import type { BlockInput, UpdateBlockInput, WorkBlock } from "@karsa/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { mediumDate } from "@/lib/format";
import { toastUndo } from "@/lib/undo";

const EDIT = ["ubah-jam"];
const TOAST = "jam";

interface Change {
  send: () => Promise<unknown>;
  /** Yang langsung tampak sebelum server menjawab. */
  show?: (blocks: WorkBlock[]) => WorkBlock[];
  done?: (result: unknown) => void;
}
export const blockText = (b: Pick<WorkBlock, "date" | "start" | "end">) => `${mediumDate(b.date)}, ${b.start}–${b.end}`;

/** Buat, geser, dan hapus jadwal per jam. Semuanya bisa diurungkan. */
export function useBlockEdit() {
  const client = useQueryClient();
  const { mutate } = useMutation({
    mutationKey: EDIT,
    scope: { id: "ubah-jam" },
    mutationFn: ({ send }: Change) => send(),
    onMutate: async ({ show }) => {
      if (!show) return;
      await client.cancelQueries({ queryKey: ["blocks"] });
      client.setQueriesData<WorkBlock[]>({ queryKey: ["blocks"] }, (old) => old && show(old));
    },
    onSuccess: (result, { done }) => done?.(result),
    onError: (err) => {
      toast.dismiss(TOAST);
      toast.error(err.message);
    },
    onSettled: () => {
      if (client.isMutating({ mutationKey: EDIT }) <= 1) return client.invalidateQueries({ queryKey: ["blocks"] });
    },
  });
  return useMemo(() => {
    const drop = (id: string): Change => ({ send: () => api.delete(`/blocks/${id}`), show: (list) => list.filter((b) => b.id !== id) });
    const change = (id: string, next: UpdateBlockInput): Change => ({
      send: () => api.patch(`/blocks/${id}`, next),
      show: (list) => list.map((b) => (b.id === id ? { ...b, ...(next as Partial<WorkBlock>) } : b)),
    });
    const titleOf = (b: WorkBlock) => b.task?.title ?? "Jadwal";
    return {
      create: (input: BlockInput, title: string) =>
        mutate({
          send: () => api.post<WorkBlock>("/blocks", input),
          done: (made) => toastUndo(title, () => mutate(drop((made as WorkBlock).id)), { id: TOAST, description: `Dijadwalkan ${blockText(input)}` }),
        }),
      update: (block: WorkBlock, next: UpdateBlockInput) => {
        const { date, start, end, userId } = block;
        mutate(change(block.id, next));
        toastUndo(titleOf(block), () => mutate(change(block.id, { date, start, end, userId })), {
          id: TOAST,
          description: `Dipindah ke ${blockText({ ...block, ...(next as Partial<WorkBlock>) })}`,
        });
      },
      remove: (block: WorkBlock) => {
        mutate(drop(block.id));
        const { task, date, start, end, userId } = block;
        if (task) toastUndo(titleOf(block), () => mutate({ send: () => api.post("/blocks", { taskId: task.id, date, start, end, userId }) }), { id: TOAST, description: "Jamnya dihapus. Tugasnya tetap ada" });
      },
    };
  }, [mutate]);
}
