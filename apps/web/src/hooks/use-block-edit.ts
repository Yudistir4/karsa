import { addDays, type BlockInput, type MyTask, type UpdateBlockInput, type WorkBlock } from "@karsa/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import { toast } from "sonner";
import { useReschedule } from "@/hooks/use-reschedule";
import { api } from "@/lib/api";
import { withBlock, type Range } from "@/lib/day-plan";
import { mediumDate, shortDate } from "@/lib/format";
import { can, draftId, findTask, useMe } from "@/lib/queries";
import { toastUndo } from "@/lib/undo";

const EDIT = ["ubah-jam"];
const TOAST = "jam";

interface Change {
  send: () => Promise<unknown>;
  /** Yang langsung tampak sebelum server menjawab. */
  show?: (blocks: WorkBlock[], range: Range) => WorkBlock[];
  done?: (result: unknown) => void;
}
type BlockTask = NonNullable<WorkBlock["task"]>;
export const blockText = (b: Pick<WorkBlock, "date" | "start" | "end">) => `${mediumDate(b.date)}, ${b.start}–${b.end}`;
export const taskOf = ({ id, code, title, done, projectId, projectName, projectColor }: MyTask): BlockTask => ({ id, code, title, done, projectId, projectName, projectColor });

/** Buat, geser, dan hapus jadwal per jam. Semuanya bisa diurungkan. */
export function useBlockEdit() {
  const client = useQueryClient();
  const me = useMe();
  const reschedule = useReschedule();
  const { mutate } = useMutation({
    mutationKey: EDIT,
    scope: { id: "ubah-jam" },
    mutationFn: ({ send }: Change) => send(),
    onMutate: async ({ show }) => {
      if (!show) return;
      await client.cancelQueries({ queryKey: ["blocks"] });
      for (const [key, list] of client.getQueriesData<WorkBlock[]>({ queryKey: ["blocks"] }))
        if (list) client.setQueryData(key, show(list, key[1] === "task" ? null : [String(key[1]), String(key[2])]));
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
    const change = (block: WorkBlock, next: UpdateBlockInput): Change => ({
      send: () => api.patch(`/blocks/${block.id}`, next),
      show: (list, range) => withBlock(list, range, { ...block, ...(next as Partial<WorkBlock>) }),
    });
    const placeOf = ({ date, start, end, userId }: WorkBlock) => ({ date, start, end, userId });
    const titleOf = (b: WorkBlock) => b.task?.title ?? "Jadwal";
    const create = (input: BlockInput, title: string, task?: BlockTask, word = "Dijadwalkan") => {
      const shown: WorkBlock = { ...input, userId: input.userId ?? me.id, id: draftId(), task: task ?? null };
      mutate({
        send: () => api.post<WorkBlock>("/blocks", input),
        ...(task && { show: (list, range) => withBlock(list, range, shown) }),
        done: (made) => toastUndo(title, () => mutate(drop((made as WorkBlock).id)), { id: TOAST, description: `${word} ${blockText(input)}` }),
      });
    };
    return {
      create,
      /** Jam yang sama untuk tugas yang sama, di tempat lain. Yang asli tetap. */
      copy: (block: WorkBlock, next: UpdateBlockInput) => {
        if (block.task) create({ ...placeOf(block), ...(next as Partial<WorkBlock>), taskId: block.task.id }, titleOf(block), block.task, "Disalin ke");
      },
      update: (block: WorkBlock, next: UpdateBlockInput) => {
        const after = { ...block, ...(next as Partial<WorkBlock>) };
        mutate(change(block, next));
        // Jamnya diundur melewati tenggat: tenggatnya ditawarkan ikut mundur, tidak diubah diam-diam.
        const task = block.task && after.date !== block.date ? findTask(client, block.task.id) : undefined;
        const due = task && !task.done && task.dueDate && task.dueDate < after.date ? task.dueDate : null;
        toastUndo(titleOf(block), () => mutate(change(after, placeOf(block))), {
          id: TOAST,
          description: `Dipindah ke ${blockText(after)}${due ? `. Tenggatnya masih ${shortDate(due)}` : ""}`,
          ...(task && due && can(me, "tasks.edit") && { cancel: { label: "Undur tenggat", onClick: () => reschedule(task, { startDate: task.startDate, dueDate: after.date }) } }),
        });
      },
      /** Geser beberapa jam sekaligus sekian hari, dengan satu tombol untuk mengembalikan semuanya. */
      shift: (blocks: WorkBlock[], days: number) => {
        const moved = blocks.map((b) => ({ ...b, date: addDays(b.date, days) }));
        blocks.forEach((b, i) => mutate(change(b, { date: moved[i]!.date })));
        const [first] = moved;
        if (first)
          toastUndo(`${blocks.length} pekerjaan dipindah`, () => moved.forEach((b, i) => mutate(change(b, { date: blocks[i]!.date }))), {
            id: TOAST,
            description: `Ke ${mediumDate(first.date)}, di jam yang sama`,
          });
      },
      remove: (block: WorkBlock) => {
        mutate(drop(block.id));
        const { task } = block;
        if (task) toastUndo(titleOf(block), () => mutate({ send: () => api.post("/blocks", { taskId: task.id, ...placeOf(block) }) }), { id: TOAST, description: "Jamnya dihapus. Tugasnya tetap ada" });
      },
    };
  }, [mutate, client, me, reschedule]);
}
