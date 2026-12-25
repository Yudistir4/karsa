import type { Board, Column, TaskCard } from "@karsa/shared";
import {
  closestCorners,
  DndContext,
  DragOverlay,
  KeyboardSensor,
  MouseSensor,
  pointerWithin,
  TouchSensor,
  useDroppable,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
  type DragOverEvent,
} from "@dnd-kit/core";
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useQueryClient } from "@tanstack/react-query";
import { cn } from "cn";
import { Plus } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { TASK_KEYS, useSend } from "@/lib/queries";
import { ColumnGlyph } from "./common";
import { useNewTask } from "./new-task";
import { TaskCardBody } from "./task-card";

type Order = Record<string, string[]>;

interface Props {
  board: Board;
  /** Sudah disaring dan diurutkan. */
  tasks: TaskCard[];
  canEdit: boolean;
  /** false kalau sedang diurutkan otomatis; geser hanya mengganti kolom. */
  manual: boolean;
  onOpen: (id: string) => void;
}

/** Utamakan yang tepat di bawah kursor; kalau tidak ada, yang sudutnya paling dekat. */
const collision: CollisionDetection = (args) => {
  const inside = pointerWithin(args);
  if (!inside.length) return closestCorners(args);
  const cards = inside.filter((c) => c.data?.droppableContainer.data.current?.type === "task");
  return cards.length ? cards : inside;
};

export function BoardLayout({ board, tasks, canEdit, manual, onOpen }: Props) {
  const client = useQueryClient();
  const byId = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks]);
  const saved = useMemo<Order>(
    () => Object.fromEntries(board.columns.map((c) => [c.id, tasks.filter((t) => t.columnId === c.id).map((t) => t.id)])),
    [board.columns, tasks],
  );
  /** Susunan sementara selama digeser. */
  const [draft, setDraft] = useState<Order | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const justDragged = useRef(false);
  const order = draft ?? saved;

  const move = useSend(
    ({ id, ...input }: { id: string; columnId: string; beforeId: string | null }) => api.post(`/tasks/${id}/move`, input),
    TASK_KEYS,
  );
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    // Di HP harus ditahan sebentar, supaya menggulir papan tidak dikira menggeser kartu.
    useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const columnOf = (id: string, within: Order) => (within[id] ? id : Object.keys(within).find((c) => within[c]!.includes(id)));

  const arrange = (id: string, overId: string, from: Order): Order => {
    const source = columnOf(id, from);
    const target = columnOf(overId, from);
    if (!source || !target) return from;
    const next = { ...from, [source]: from[source]!.filter((x) => x !== id) };
    const list = [...next[target]!];
    let index = list.length;
    if (overId !== target) {
      const at = from[target]!.indexOf(overId);
      index = overId === id ? from[target]!.indexOf(id) : at;
    }
    list.splice(index, 0, id);
    next[target] = list;
    return next;
  };

  const onDragOver = ({ active, over }: DragOverEvent) => {
    if (!over) return;
    setDraft((current) => {
      const base = current ?? saved;
      const id = String(active.id);
      const overId = String(over.id);
      // Dalam kolom yang sama, dnd-kit sudah menganimasikan sendiri; cukup urus pindah kolom.
      return columnOf(id, base) === columnOf(overId, base) ? base : arrange(id, overId, base);
    });
  };

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    setActiveId(null);
    justDragged.current = true;
    setTimeout(() => (justDragged.current = false), 0);
    const id = String(active.id);
    const base = draft ?? saved;
    const final = over ? arrange(id, String(over.id), base) : saved;
    const columnId = columnOf(id, final);
    const original = columnOf(id, saved);
    const task = byId.get(id);
    setDraft(null);
    if (!columnId || !task) return;
    const list = final[columnId]!;
    const sameSpot = columnId === original && list.join() === saved[columnId]!.join();
    if (sameSpot || (!manual && columnId === original)) return;

    const beforeId = manual ? (list[list.indexOf(id) + 1] ?? null) : null;
    const done = board.columns.find((c) => c.id === columnId)!.isDone;
    // Tampilkan hasilnya dulu; server menyusul, dan kalau gagal data dimuat ulang.
    client.setQueryData<Board>(["project", board.project.id], (old) => {
      if (!old) return old;
      const above = byId.get(list[list.indexOf(id) - 1] ?? "")?.position;
      const below = beforeId ? byId.get(beforeId)?.position : undefined;
      const lowest = Math.max(0, ...old.tasks.filter((t) => t.columnId === columnId).map((t) => t.position));
      const position = below === undefined ? lowest + 1 : above === undefined ? below - 1 : (above + below) / 2;
      return { ...old, tasks: old.tasks.map((t) => (t.id === id ? { ...t, columnId, done, position, blocked: t.blocked && !done } : t)) };
    });
    move.mutate({ id, columnId, beforeId });
  };

  const active = activeId ? byId.get(activeId) : null;
  return (
    <DndContext
      sensors={canEdit ? sensors : []}
      collisionDetection={collision}
      onDragStart={({ active: a }) => {
        setActiveId(String(a.id));
        setDraft(saved);
      }}
      onDragOver={onDragOver}
      onDragEnd={onDragEnd}
      onDragCancel={() => {
        setActiveId(null);
        setDraft(null);
      }}
    >
      <div className="thin-scroll flex min-h-0 flex-1 snap-x snap-mandatory gap-3 overflow-x-auto p-3 sm:snap-none">
        {board.columns.map((column) => (
          <Lane
            key={column.id}
            column={column}
            projectId={board.project.id}
            tasks={(order[column.id] ?? []).map((id) => byId.get(id)).filter((t) => t !== undefined)}
            canEdit={canEdit}
            onOpen={(id) => !justDragged.current && onOpen(id)}
          />
        ))}
      </div>
      <DragOverlay>
        {active && (
          <div className="bg-card rotate-2 rounded-lg border p-3 shadow-lg">
            <TaskCardBody task={active} />
          </div>
        )}
      </DragOverlay>
    </DndContext>
  );
}

function Lane({
  column,
  projectId,
  tasks,
  canEdit,
  onOpen,
}: {
  column: Column;
  projectId: string;
  tasks: TaskCard[];
  canEdit: boolean;
  onOpen: (id: string) => void;
}) {
  const newTask = useNewTask();
  const { setNodeRef } = useDroppable({ id: column.id, data: { type: "column" } });
  return (
    <section
      ref={setNodeRef}
      aria-label={column.name}
      className="bg-lane flex max-h-full w-[84vw] max-w-80 shrink-0 snap-center flex-col rounded-xl sm:w-auto sm:min-w-72 sm:flex-1"
    >
      <header className="flex h-11 shrink-0 items-center gap-2 px-3">
        <ColumnGlyph icon={column.icon} />
        <h2 className="truncate text-[13px] font-semibold">{column.name}</h2>
        <span className="text-muted-foreground text-xs tabular-nums">{tasks.length}</span>
        {canEdit && (
          <Button
            variant="ghost"
            size="icon-xs"
            className="text-muted-foreground ml-auto"
            aria-label={`Tambah tugas di ${column.name}`}
            onClick={() => newTask({ projectId, columnId: column.id })}
          >
            <Plus className="size-4" />
          </Button>
        )}
      </header>
      <div className="thin-scroll flex min-h-20 flex-1 flex-col gap-1.5 overflow-y-auto px-1.5 pb-2">
        <SortableContext items={tasks.map((t) => t.id)} strategy={verticalListSortingStrategy}>
          {tasks.map((task) => (
            <SortableCard key={task.id} task={task} disabled={!canEdit} onOpen={onOpen} />
          ))}
        </SortableContext>
      </div>
    </section>
  );
}

function SortableCard({ task, disabled, onOpen }: { task: TaskCard; disabled: boolean; onOpen: (id: string) => void }) {
  const { setNodeRef, listeners, attributes, transform, transition, isDragging } = useSortable({
    id: task.id,
    disabled,
    data: { type: "task" },
  });
  return (
    <div
      ref={setNodeRef}
      {...attributes}
      {...listeners}
      role="button"
      aria-disabled={undefined}
      aria-roledescription={disabled ? undefined : "tugas yang bisa digeser"}
      tabIndex={0}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      onClick={() => onOpen(task.id)}
      onKeyDown={(e) => {
        // Enter membuka tugas; Spasi dipakai untuk mengangkat dan meletakkan kartu.
        if (e.key === "Enter" && !isDragging) onOpen(task.id);
        else listeners?.onKeyDown?.(e);
      }}
      className={cn(
        "bg-card hover:border-ring/50 focus-visible:ring-ring/50 rounded-lg border p-3 text-left shadow-xs outline-none select-none focus-visible:ring-[3px]",
        isDragging && "opacity-35",
      )}
    >
      <TaskCardBody task={task} />
    </div>
  );
}
