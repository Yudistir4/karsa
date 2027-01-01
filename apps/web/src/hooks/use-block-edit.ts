import { type BlockInput, type MyTask, type TaskDetail, type UpdateBlockInput, type WorkBlock } from "@karsa/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import { toast } from "sonner";
import { useReschedule } from "@/hooks/use-reschedule";
import { api } from "@/lib/api";
import { dueBefore, isContinuing, nextSession, withBlock, type Range } from "@/lib/day-plan";
import { mediumDate, moment, shortDate } from "@/lib/format";
import { can, draftId, load, useMe } from "@/lib/queries";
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
export const taskOf = ({ id, code, title, done, dueDate, projectId, projectName, projectColor }: MyTask): BlockTask => ({ id, code, title, done, dueDate, projectId, projectName, projectColor });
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
    /** Mundur sampai sesi terakhirnya, milik siapa pun, supaya tidak ada yang tetap lewat tenggat. */
    const postpone = async ({ id, date }: WorkBlock, taskId: string) => {
      try {
        const [task, sessions] = await Promise.all([api.get<TaskDetail>(`/tasks/${taskId}`), api.get<WorkBlock[]>(`/tasks/${taskId}/blocks`)]);
        const last = sessions.reduce((max, b) => (b.id !== id && b.date > max ? b.date : max), date);
        if (dueBefore(task, last)) reschedule(task, { startDate: task.startDate, dueDate: last });
      } catch (err) {
        toast.error((err as Error).message);
      }
    };
    /** Isi kabarnya. Tenggat yang terlewati disebut dan ditawarkan ikut mundur, tidak diubah diam-diam. `tail`: kalau tidak telat. */
    const report = (text: string, block: WorkBlock, tail = "") => {
      const due = dueBefore(block.task, block.date);
      const isPostponable = due && can(me, "tasks.edit");
      return {
        id: TOAST,
        description: due ? `${text}. Lewat tenggat ${shortDate(due)}` : text + tail,
        ...(isPostponable && { cancel: { label: "Undur tenggat", onClick: () => void postpone(block, block.task!.id) } }),
      };
    };
    const create = (input: BlockInput, title: string, task?: BlockTask, word = "Dijadwalkan") =>
      mutate(add(input, task, (made) => toastUndo(title, () => mutate(drop(made.id)), report(`${word} ${blockText(input)}`, made))));

    /** Sesi baru untuk tugas yang sama. Yang lama tetap di jamnya, dan langsung tampak sudah ada lanjutannya. */
    const session = (block: WorkBlock & { task: BlockTask }, place: ReturnType<typeof placeOf>, done: (made: WorkBlock) => void): Change => {
      const { show, ...rest } = add({ taskId: block.task.id, ...place }, block.task, done);
      const next = { date: place.date, start: place.start };
      return { ...rest, show: (list, range) => show!(list, range).map((b) => (b.id === block.id ? { ...b, next } : b)) };
    };
    const hasTask = (block: WorkBlock): block is WorkBlock & { task: BlockTask } => block.task !== null;
    const resume = (block: WorkBlock, place: ReturnType<typeof placeOf>) => {
      if (!hasTask(block)) return;
      mutate(session(block, place, (made) => toastUndo(block.task.title, () => mutate(drop(made.id)), report(`Dilanjutkan ${blockText(place)}`, made, ". Jam lamanya tetap tercatat"))));
    };
    const update = (block: WorkBlock, next: UpdateBlockInput) => {
      const after = { ...block, ...(next as Partial<WorkBlock>) };
      mutate(change(block, next));
      const isStretched = after.date === block.date && after.userId === block.userId && (after.start === block.start || after.end === block.end);
      const text = isStretched ? `Jamnya jadi ${after.start}–${after.end}` : `Dipindah ke ${blockText(after)}`;
      // Di hari yang sama tidak ada yang baru soal tenggatnya.
      toastUndo(titleOf(block), () => mutate(change(after, placeOf(block))), after.date === block.date ? { id: TOAST, description: text } : report(text, after));
    };
    /** Tempatnya di jam kosong pertama hari itu. */
    const placeOn = async (block: WorkBlock, date: string, isMoving: boolean) => {
      const [list, work] = await Promise.all([client.fetchQuery(load.blocks(date, date)).catch(() => null), client.ensureQueryData(load.settings).catch(() => null)]);
      if (!list || !work) return void toast.error("Jadwalnya belum bisa dibaca. Coba lagi sebentar.");
      const slot = nextSession(isMoving ? list.filter((b) => b.id !== block.id) : list, block, date, work, moment());
      if (!slot) return void toast.error(`${mediumDate(date)} sudah tidak ada jam kosong yang cukup`);
      return { ...placeOf(block), date, ...slot };
    };
    return {
      create,
      resume,
      update,
      resumeOn: async (block: WorkBlock, date: string) => {
        const place = await placeOn(block, date, false);
        if (place) resume(block, place);
      },
      moveOn: async (block: WorkBlock, date: string) => {
        const place = await placeOn(block, date, true);
        if (place) update(block, place);
      },
      /** Tugas yang sama di tempat lain, yang asli tetap. Kalau yang asli sudah dijalani, artinya melanjutkannya. */
      copy: (block: WorkBlock, next: UpdateBlockInput) => {
        if (!hasTask(block)) return;
        const place = placeOf({ ...block, ...(next as Partial<WorkBlock>) });
        if (isContinuing(block, place, moment())) resume(block, place);
        else create({ ...place, taskId: block.task.id }, titleOf(block), block.task, "Disalin ke");
      },
      /** Beberapa jam sekaligus ke hari lain, dengan satu tombol untuk mengembalikan semuanya. `keep`: dilanjutkan, jam lamanya tetap. */
      shift: (blocks: WorkBlock[], date: string, keep = false) => {
        const back: (() => void)[] = [];
        for (const b of blocks) {
          const after = { ...b, date };
          if (keep && hasTask(b)) {
            let made: string | undefined;
            mutate(session(b, placeOf(after), (result) => (made = result.id)));
            // Urutannya terjaga, jadi saat giliran menghapusnya tiba, id-nya sudah pasti ada.
            back.push(() => mutate({ send: () => api.delete(`/blocks/${made}`), show: (list) => list.filter((x) => x.id !== made) }));
          } else {
            mutate(change(b, { date }));
            back.push(() => mutate(change(after, { date: b.date })));
          }
        }
        const late = blocks.filter((b) => dueBefore(b.task, date)).length;
        if (blocks.length)
          toastUndo(`${blocks.length} pekerjaan ${keep ? "dilanjutkan" : "dipindah"}`, () => back.forEach((undo) => undo()), {
            id: TOAST,
            description: `Ke ${mediumDate(date)}, di jam yang sama${late ? `. ${late} lewat tenggat` : keep ? ". Jam lamanya tetap tercatat" : ""}`,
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
