import type { Column, TaskCard } from "@karsa/shared";
import { cn } from "cn";
import { ChevronDown, CornerDownRight, Plus } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { AvatarStack, ColumnGlyph, PriorityIcon } from "./common";
import { Fold } from "./fold";
import { useNewTask } from "./new-task";
import { MoreButton } from "./quick-menu";
import { DueDate, TaskLabels, TaskMeta, Waiting } from "./task-card";

/** Tombol lipat di bawah deretan `TaskRow`: selebar barisnya. */
export const FOLD_ROW = "h-10 w-full justify-start rounded-none border-b px-4 has-[>svg]:px-4";

export function TaskRow({ task, onOpen, note }: { task: TaskCard; onOpen: (id: string) => void; note?: string }) {
  return (
    <div className="group/tugas relative">
      <button
        type="button"
        data-tugas={task.id}
        onClick={() => onOpen(task.id)}
        className="group-hover/tugas:bg-accent/60 focus-visible:bg-accent flex w-full items-center gap-3 border-b px-4 py-2.5 text-left outline-none pointer-fine:pr-11"
      >
        <PriorityIcon priority={task.priority} className={cn(task.priority === "none" && "invisible")} />
        <span className="text-muted-foreground hidden w-16 shrink-0 truncate text-xs sm:block">{task.code}</span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5">
            {task.parentId && <CornerDownRight className="text-muted-foreground size-3.5 shrink-0" aria-label="Subtugas" />}
            <span className={cn("text-sm font-medium text-pretty break-words max-sm:line-clamp-2 sm:truncate sm:text-[13px]", task.done && "text-muted-foreground line-through")}>
              {task.title}
            </span>
          </span>
          {note && <span className="text-muted-foreground hidden truncate text-xs sm:block">{note}</span>}
          <span className="mt-0.5 flex min-w-0 items-center gap-2 text-xs empty:hidden sm:hidden">
            <DueDate task={task} className="shrink-0" />
            {task.blocked && <Waiting />}
            {note && <span className="text-muted-foreground truncate">{note}</span>}
          </span>
        </span>
        <span className="hidden shrink-0 items-center gap-3 lg:flex">
          <TaskLabels ids={task.labelIds} />
        </span>
        <span className="hidden shrink-0 items-center gap-3 sm:flex">
          <TaskMeta task={task} />
        </span>
        <DueDate task={task} className="hidden shrink-0 sm:inline-flex" />
        <span className="flex w-auto shrink-0 justify-end sm:w-16">
          <AvatarStack ids={task.assigneeIds} />
        </span>
      </button>
      <MoreButton id={task.id} className="absolute inset-y-0 right-3 my-auto" />
    </div>
  );
}

export function ListLayout({
  projectId,
  columns,
  tasks,
  canEdit,
  onOpen,
}: {
  projectId: string;
  columns: Column[];
  tasks: TaskCard[];
  canEdit: boolean;
  onOpen: (id: string) => void;
}) {
  const newTask = useNewTask();
  const [closed, setClosed] = useState<string[]>([]);
  return (
    <div className="thin-scroll min-h-0 flex-1 overflow-y-auto">
      {columns.map((column) => {
        const items = tasks.filter((t) => t.columnId === column.id);
        const open = !closed.includes(column.id);
        return (
          <section key={column.id} aria-label={column.name}>
            <div className="bg-muted sticky top-0 z-10 flex h-9 items-center pointer-coarse:h-11 gap-2 border-b px-3">
              <button
                type="button"
                aria-expanded={open}
                onClick={() => setClosed((c) => (open ? [...c, column.id] : c.filter((x) => x !== column.id)))}
                className="flex h-full items-center gap-2"
              >
                <ChevronDown className={cn("text-muted-foreground size-3.5 transition-transform", !open && "-rotate-90")} />
                <ColumnGlyph icon={column.icon} />
                <span className="text-[13px] font-semibold">{column.name}</span>
                <span className="text-muted-foreground text-xs tabular-nums">{items.length}</span>
              </button>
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
            </div>
            {open && (
              <Fold items={items} limit={column.isDone ? 5 : 20} noun="tugas" appends={!column.isDone} className={FOLD_ROW}>
                {(shown) => shown.map((t) => <TaskRow key={t.id} task={t} onOpen={onOpen} />)}
              </Fold>
            )}
            {open && !items.length && (
              <p className="text-muted-foreground border-b px-4 py-4 text-center text-xs">Tidak ada tugas</p>
            )}
          </section>
        );
      })}
    </div>
  );
}
