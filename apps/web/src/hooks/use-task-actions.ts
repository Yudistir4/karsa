import type { Board, Column, Person, Project, TaskCard, TaskDetail, TaskTransferred, UpdateTaskInput } from "@karsa/shared";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useMemo } from "react";
import { toast } from "sonner";
import { useReschedule } from "@/hooks/use-reschedule";
import { useTaskPanel } from "@/hooks/use-task-panel";
import { api } from "@/lib/api";
import { can, TASK_KEYS, useMe, useProjects, useSend, useTaskEdit } from "@/lib/queries";
import { forgetTask } from "@/lib/remembered";
import { rememberUndo, toastUndo } from "@/lib/undo";

type Change = Pick<UpdateTaskInput, "priority" | "assignees" | "labels">;

/** Perubahan sebaliknya, supaya bisa diurungkan. */
function inverse(task: TaskCard, { priority, assignees, labels }: Change): Change {
  const swap = ({ add = [], remove = [] }: { add?: string[]; remove?: string[] }) => ({ add: remove, remove: add });
  return { ...(priority && { priority: task.priority }), ...(assignees && { assignees: swap(assignees) }), ...(labels && { labels: swap(labels) }) };
}

export const taskUrl = (task: { id: string; projectId?: string }) =>
  `${location.origin}/${task.projectId ? `proyek/${task.projectId}` : ""}?tugas=${task.id}`;

/** Semua yang bisa dilakukan pada sebuah tugas, dari layar mana pun. Hasilnya langsung tampak dan bisa diurungkan. */
export function useTaskActions() {
  const client = useQueryClient();
  const me = useMe();
  const { mutate } = useTaskEdit();
  const reschedule = useReschedule();
  const panel = useTaskPanel();
  const { data: projects } = useProjects();

  /** Ubah tugas. Ctrl+Z mengembalikannya. */
  const change = useCallback(
    (task: TaskCard, input: Change, show: Partial<TaskCard>) => {
      const save = (next: Change, shown: Partial<TaskCard>) =>
        mutate({ id: task.id, show: shown, send: () => api.patch(`/tasks/${task.id}`, next) });
      save(input, show);
      const before = Object.fromEntries(Object.keys(show).map((key) => [key, task[key as keyof TaskCard]]));
      rememberUndo(() => save(inverse(task, input), before));
    },
    [mutate],
  );

  const remove = useCallback(
    (task: Pick<TaskCard, "id" | "title" | "subtaskTotal">) => {
      const { id, title, subtaskTotal } = task;
      if (panel.taskId === id) panel.close();
      forgetTask(me.id, id);
      const retract = toastUndo("Tugas dihapus", () => mutate({ id, show: {}, send: () => api.post(`/tasks/${id}/restore`) }), {
        description: subtaskTotal ? `${title}, beserta ${subtaskTotal} subtugasnya` : title,
      });
      const send = () =>
        api.delete(`/tasks/${id}`).catch((err: unknown) => {
          retract();
          throw err;
        });
      mutate({ id, show: null, send });
    },
    [mutate, panel.taskId, panel.close, me.id],
  );

  const transfer = useCallback(
    (task: TaskCard, to: Project) => {
      const from = projects?.find((p) => p.id === task.projectId);
      if (!from || from.id === to.id) return;
      const place = (project: Project) => ({ projectId: project.id, projectName: project.name, projectColor: project.color });
      const back = () =>
        mutate({ id: task.id, show: { ...task, ...place(from) }, send: () => api.post(`/tasks/${task.id}/transfer`, { projectId: from.id, back: true }) });
      const id = `proyek-${task.id}`;
      const title = `Dipindah ke ${to.name}`;
      const retract = toastUndo(title, back, { id, description: task.title });
      const send = async () => {
        try {
          const { released, hidden } = await api.post<TaskTransferred>(`/tasks/${task.id}/transfer`, { projectId: to.id });
          const people = client.getQueryData<Person[]>(["people"])?.filter((p) => released.includes(p.id));
          const notes = [
            people?.length && `${people.map((p) => p.name).join(" dan ")} dilepas, karena tidak bisa membuka proyek itu.`,
            hidden && "Komentar dan lampiran yang tadinya terbuka untuk klien sekarang hanya terbaca tim, karena kliennya berbeda.",
          ].filter(Boolean);
          // Tombol Urungkan di kabarnya tetap ada; hanya penjelasannya yang bertambah.
          if (notes.length) toast(title, { id, description: `${task.title}. ${notes.join(" ")}` });
        } catch (err) {
          retract();
          throw err;
        }
      };
      mutate({ id: task.id, show: { ...place(to), ...(task.parentId && { parentId: null }) }, send });
    },
    [client, mutate, projects],
  );

  const copy = useSend(
    async ({ id }: { id: string }) => {
      const { projectId, subtasks, ...task } = await api.get<TaskDetail>(`/tasks/${id}`);
      const make = (from: TaskCard & { description?: string }, more: object) => {
        const { title, description, priority, startDate, dueDate, assigneeIds, labelIds, estimateMin } = from;
        return api.post<{ id: string }>(`/projects/${projectId}/tasks`, {
          ...{ title, description, priority, startDate, dueDate, assigneeIds, labelIds, estimateMin },
          ...more,
        });
      };
      // Salinannya pekerjaan baru, jadi tidak ikut selesai walau aslinya sudah.
      const place = task.done ? {} : { columnId: task.columnId };
      const made = await make({ ...task, projectId }, { title: `${task.title.slice(0, 290)} (salinan)`, parentId: task.parentId, ...place });
      for (const child of subtasks) await make(child, { parentId: made.id });
      const { title, subtaskTotal } = task;
      toastUndo("Salinan dibuat", () => remove({ id: made.id, title, subtaskTotal }), { description: `${title} (salinan)` });
    },
    TASK_KEYS,
  );

  return useMemo(() => {
    const canEdit = (task: Pick<TaskCard, "projectId">) =>
      can(me, "tasks.edit") && projects?.some((p) => p.id === task.projectId && !p.archived) === true;
    return {
      canEdit,
      canDelete: (task: Pick<TaskCard, "projectId" | "createdBy">) => canEdit(task) && (can(me, "tasks.delete") || task.createdBy === me.id),
      change,
      /** Pindah kolom. null = ke backlog. */
      move: (task: TaskCard, column: Column | null) => {
        const [columnId, done] = [column?.id ?? null, column?.isDone ?? false];
        if (columnId === task.columnId) return;
        const next = client
          .getQueryData<Board>(["project", task.projectId])
          ?.tasks.filter((t) => t.columnId === task.columnId && t.position > task.position)
          .sort((a, b) => a.position - b.position)[0];
        mutate({ id: task.id, show: { columnId, done, blocked: task.blocked && !done }, send: () => api.patch(`/tasks/${task.id}`, { columnId }) });
        // Kembalinya ke tempat semula di kolomnya, bukan ke urutan paling bawah.
        const undo = () =>
          mutate({
            id: task.id,
            show: { columnId: task.columnId, done: task.done, blocked: task.blocked, position: task.position },
            send: () =>
              task.columnId
                ? api.post(`/tasks/${task.id}/move`, { columnId: task.columnId, beforeId: next?.id ?? null })
                : api.patch(`/tasks/${task.id}`, { columnId: null }),
          });
        toastUndo(done ? "Ditandai selesai" : `Dipindah ke ${column?.name ?? "Backlog"}`, undo, {
          id: `status-${task.id}`,
          description: done && task.blocked ? `${task.title}. Tugas yang ditunggunya belum selesai.` : task.title,
        });
      },
      /** Centang subtugas di daftar milik induknya. Hasilnya tampak di tempat, jadi tanpa kabar. */
      check: (task: TaskCard, columns: Pick<Column, "id" | "isDone">[]) => {
        const to = columns.find((c) => c.isDone !== task.done);
        if (!to) return;
        const save = (columnId: string | null, done: boolean) =>
          mutate({ id: task.id, show: { columnId, done, blocked: task.blocked && !done }, send: () => api.patch(`/tasks/${task.id}`, { columnId }) });
        save(to.id, to.isDone);
        rememberUndo(() => save(task.columnId, task.done));
      },
      setDue: (task: TaskCard, dueDate: string | null) => {
        if (dueDate === task.dueDate) return;
        // Tanggal mulai yang terlewati ikut maju, daripada tenggatnya ditolak.
        reschedule(task, { dueDate, startDate: dueDate && task.startDate && task.startDate > dueDate ? dueDate : task.startDate });
      },
      remove: (task: TaskCard) => {
        if (!canEdit(task)) return;
        if (can(me, "tasks.delete") || task.createdBy === me.id) return remove(task);
        toast.error("Peranmu hanya bisa menghapus tugas buatanmu sendiri");
      },
      copy: (task: TaskCard) => copy.mutate(task),
      /** Proyek lain yang bisa dituju. */
      otherProjects: (task: Pick<TaskCard, "projectId">) => (canEdit(task) ? (projects?.filter((p) => !p.archived && p.id !== task.projectId) ?? []) : []),
      transfer,
    };
  }, [client, mutate, me, projects, change, remove, reschedule, transfer, copy.mutate]);
}
