import { type BlockInput, type MyTask, type UpdateBlockInput, type WorkBlock } from "@karsa/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import { toast } from "sonner";
import { useReschedule } from "@/hooks/use-reschedule";
import { api } from "@/lib/api";
import { isContinuing, nextSession, withBlock, type Range } from "@/lib/day-plan";
import { mediumDate, moment, shortDate } from "@/lib/format";
import { can, draftId, findTask, load, useMe } from "@/lib/queries";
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
const placeOf = ({ date, start, end, userId }: WorkBlock) => ({ date, start, end, userId });
const titleOf = (b: WorkBlock) => b.task?.title ?? "Jadwal";

/** Buat, geser, lanjutkan, dan hapus jadwal per jam. Semuanya bisa diurungkan. */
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
    const add = (input: BlockInput, task: BlockTask | undefined, done: (made: WorkBlock) => void): Change => ({
      send: () => api.post<WorkBlock>("/blocks", input),
      ...(task && { show: (list, range) => withBlock(list, range, { ...input, userId: input.userId ?? me.id, id: draftId(), task }) }),
      done: (made) => done(made as WorkBlock),
    });
    const create = (input: BlockInput, title: string, task?: BlockTask, word = "Dijadwalkan") =>
      mutate(add(input, task, (made) => toastUndo(title, () => mutate(drop(made.id)), { id: TOAST, description: `${word} ${blockText(input)}` })));

    /** Sesi baru untuk tugas yang sama. Yang lama tetap di jamnya, dan langsung tampak sudah ada lanjutannya. */
    const session = (block: WorkBlock & { task: BlockTask }, place: ReturnType<typeof placeOf>, done: (made: WorkBlock) => void): Change => {
      const { show, ...rest } = add({ taskId: block.task.id, ...place }, block.task, done);
      const next = { date: place.date, start: place.start };
      return { ...rest, show: (list, range) => show!(list, range).map((b) => (b.id === block.id ? { ...b, next } : b)) };
    };
    const hasTask = (block: WorkBlock): block is WorkBlock & { task: BlockTask } => block.task !== null;
    /** `implied`: digeser, tidak menekan "Lanjutkan". Mungkin memang belum sempat dikerjakan, jadi yang lama bisa dibuang. */
    const resume = (block: WorkBlock, place: ReturnType<typeof placeOf>, implied = false) => {
      if (!hasTask(block)) return;
      const replace = () => {
        mutate(drop(block.id));
        // Kabar yang tombolnya baru ditekan sedang menutup. Dengan nama yang sama, yang baru ikut tertutup.
        toastUndo(block.task.title, () => mutate({ send: () => api.post("/blocks", { taskId: block.task.id, ...placeOf(block) }) }), { id: `${TOAST}-pindah`, description: `Dipindah ke ${blockText(place)}` });
      };
      mutate(
        session(block, place, (made) =>
          toastUndo(block.task.title, () => mutate(drop(made.id)), {
            id: TOAST,
            description: `Dilanjutkan ${blockText(place)}. Jam lamanya tetap tercatat`,
            ...(implied && { cancel: { label: "Pindahkan saja", onClick: replace } }),
          }),
        ),
      );
    };
    return {
      create,
      resume,
      /** Lanjutkan di jam kosong pertama hari itu. */
      resumeOn: async (block: WorkBlock, date: string) => {
        const [list, work] = await Promise.all([client.fetchQuery(load.blocks(date, date)).catch(() => null), client.ensureQueryData(load.settings).catch(() => null)]);
        if (!list || !work) return void toast.error("Jadwalnya belum bisa dibaca. Coba lagi sebentar.");
        const slot = nextSession(list, block, date, work, moment());
        if (slot) resume(block, { ...placeOf(block), date, ...slot });
        else toast.error(`${mediumDate(date)} sudah tidak ada jam kosong yang cukup`);
      },
      /** Jam yang sama untuk tugas yang sama, di tempat lain. Yang asli tetap. */
      copy: (block: WorkBlock, next: UpdateBlockInput) => {
        if (block.task) create({ ...placeOf(block), ...(next as Partial<WorkBlock>), taskId: block.task.id }, titleOf(block), block.task, "Disalin ke");
      },
      /** `exact`: digeser sedikit demi sedikit dengan papan ketik, jadi selalu yang ini yang pindah. */
      update: (block: WorkBlock, next: UpdateBlockInput, exact = false) => {
        const after = { ...block, ...(next as Partial<WorkBlock>) };
        if (!exact && isContinuing(block, after, moment())) return resume(block, placeOf(after), true);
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
      /** Pindahkan beberapa jam sekaligus ke hari lain, dengan satu tombol untuk mengembalikan semuanya. Yang sudah dijalani dilanjutkan. */
      shift: (blocks: WorkBlock[], date: string) => {
        const now = moment();
        const back: (() => void)[] = [];
        let kept = 0;
        for (const b of blocks) {
          const after = { ...b, date };
          if (hasTask(b) && isContinuing(b, after, now)) {
            kept++;
            let made: string | undefined;
            mutate(session(b, placeOf(after), (result) => (made = result.id)));
            // Urutannya terjaga, jadi saat giliran menghapusnya tiba, id-nya sudah pasti ada.
            back.push(() => mutate({ send: () => api.delete(`/blocks/${made}`), show: (list) => list.filter((x) => x.id !== made) }));
          } else {
            mutate(change(b, { date }));
            back.push(() => mutate(change(after, { date: b.date })));
          }
        }
        if (blocks.length)
          toastUndo(`${blocks.length} pekerjaan ${kept === blocks.length ? "dilanjutkan" : "dipindah"}`, () => back.forEach((undo) => undo()), {
            id: TOAST,
            description: `Ke ${mediumDate(date)}, di jam yang sama${kept ? ". Jam yang sudah dijalani tetap tercatat" : ""}`,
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
