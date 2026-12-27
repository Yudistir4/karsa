import type { Column, TaskCard } from "@karsa/shared";
import { cn } from "cn";
import { ChevronDown, ListChecks } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import { useTaskActions } from "@/hooks/use-task-actions";
import { stage } from "@/lib/board-view";
import { AvatarStack, ColumnGlyph } from "./common";
import { Fold } from "./fold";
import { DueDate } from "./task-card";

/** Hitungan subtugas di kaki kartu. Ditekan untuk membuka daftarnya di kartu itu juga. */
export function SubtaskToggle({ task, open, onToggle }: { task: TaskCard; open: boolean; onToggle?: (id: string) => void }) {
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-label={`Subtugas, ${task.subtaskDone} dari ${task.subtaskTotal} selesai`}
      title={open ? "Tutup subtugas" : "Lihat subtugas"}
      className="tap-area text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-ring/50 -mx-1.5 -my-0.5 inline-flex h-6 items-center gap-1 rounded-md px-1.5 text-xs tabular-nums outline-none focus-visible:ring-[3px]"
      onClick={(e) => {
        e.stopPropagation();
        onToggle?.(task.id);
      }}
    >
      <ListChecks className="size-3.5" aria-hidden />
      {task.subtaskDone}/{task.subtaskTotal}
      <ChevronDown className={cn("size-3 transition-transform", open && "rotate-180")} aria-hidden />
    </button>
  );
}

/** Subtugas yang terbuka di dalam kartu induknya. Menekan atau menahan di sini tidak mengangkat kartunya. */
export function CardSubtasks({
  items,
  columns,
  canEdit,
  onOpen,
}: {
  items: TaskCard[];
  columns: Column[];
  canEdit: boolean;
  onOpen: (id: string) => void;
}) {
  const { check } = useTaskActions();
  return (
    <div
      className="-mx-1.5 mt-2.5 cursor-default border-t pt-1.5"
      onClick={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
    >
      <Fold items={items} limit={8} noun="subtugas" appends>
        {(shown) => (
          <ul>
            {shown.map((s) => {
              const column = stage(s, columns);
              return (
                <li key={s.id} className="hover:bg-accent/60 flex items-start gap-2 rounded-md px-1.5">
                  <Checkbox
                    checked={s.done}
                    disabled={!canEdit || !columns.some((c) => c.isDone !== s.done)}
                    aria-label={`Selesai: ${s.title}`}
                    className="mt-1.5 pointer-coarse:mt-2.5"
                    onCheckedChange={() => check(s, columns)}
                  />
                  <button
                    type="button"
                    data-tugas={s.id}
                    onClick={() => onOpen(s.id)}
                    className="focus-visible:ring-ring/50 min-w-0 flex-1 rounded-md py-1 text-left outline-none focus-visible:ring-[3px] pointer-coarse:py-2"
                  >
                    <span className={cn("text-[0.8125rem] leading-snug text-pretty break-words", s.done && "text-muted-foreground line-through")}>{s.title}</span>
                    {(column || s.dueDate) && (
                      <span className="text-muted-foreground mt-0.5 flex flex-wrap items-center gap-x-3 text-xs">
                        {column && (
                          <span className="inline-flex items-center gap-1">
                            <ColumnGlyph icon={column.icon} /> {column.name}
                          </span>
                        )}
                        <DueDate task={s} />
                      </span>
                    )}
                  </button>
                  {s.assigneeIds.length > 0 && (
                    <span className="mt-0.5 shrink-0">
                      <AvatarStack ids={s.assigneeIds} />
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Fold>
    </div>
  );
}
