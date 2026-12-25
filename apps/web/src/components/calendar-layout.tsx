import type { TaskCard } from "@karsa/shared";
import { cn } from "cn";
import { ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { calendarDays } from "@/lib/board-view";
import { longDate, monthName, shiftMonth, today, weekdayName } from "@/lib/format";
import { PriorityIcon } from "./common";
import { useNewTask } from "./new-task";

export function MonthNav({ month, onChange, max }: { month: string; onChange: (month: string) => void; max?: string }) {
  return (
    <div className="flex items-center gap-1">
      <Button variant="ghost" size="icon-sm" aria-label="Bulan sebelumnya" onClick={() => onChange(shiftMonth(month, -1))}>
        <ChevronLeft />
      </Button>
      <span className="min-w-32 text-center text-[13px] font-medium">{monthName(month)}</span>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Bulan berikutnya"
        disabled={max !== undefined && month >= max}
        onClick={() => onChange(shiftMonth(month, 1))}
      >
        <ChevronRight />
      </Button>
    </div>
  );
}

const MAX_SHOWN = 3;

export function CalendarLayout({
  projectId,
  tasks,
  canEdit,
  onOpen,
}: {
  projectId: string;
  tasks: TaskCard[];
  canEdit: boolean;
  onOpen: (id: string) => void;
}) {
  const newTask = useNewTask();
  const now = today();
  const [month, setMonth] = useState(now.slice(0, 7));
  const days = calendarDays(month);
  const byDay = useMemo(() => {
    const map = new Map<string, TaskCard[]>();
    for (const task of tasks) {
      const day = task.dueDate ?? task.startDate;
      if (day) map.set(day, [...(map.get(day) ?? []), task]);
    }
    return map;
  }, [tasks]);

  const chip = (task: TaskCard) => (
    <button
      key={task.id}
      type="button"
      onClick={() => onOpen(task.id)}
      className="bg-card hover:border-ring/50 flex w-full items-center gap-1 rounded border px-1.5 py-0.5 text-left text-xs"
    >
      {task.priority !== "none" && <PriorityIcon priority={task.priority} className="hidden size-3 sm:block" />}
      <span className={cn("truncate", task.done && "text-muted-foreground line-through")}>{task.title}</span>
    </button>
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-2 border-b px-3 py-1.5">
        <MonthNav month={month} onChange={setMonth} />
        <Button variant="outline" size="sm" className="h-7" onClick={() => setMonth(now.slice(0, 7))}>
          Hari ini
        </Button>
      </div>
      <div className="grid grid-cols-7 border-b" aria-hidden>
        {days.slice(0, 7).map((d) => (
          <span key={d} className="text-muted-foreground px-2 py-1.5 text-xs">
            {weekdayName(d)}
          </span>
        ))}
      </div>
      <div className="thin-scroll grid min-h-0 flex-1 auto-rows-[minmax(6.5rem,1fr)] grid-cols-7 overflow-y-auto">
        {days.map((day) => {
          const items = byDay.get(day) ?? [];
          return (
            <div
              key={day}
              className={cn("group min-w-0 border-r border-b p-1", day.slice(0, 7) !== month && "bg-lane text-muted-foreground")}
            >
              <div className="mb-1 flex h-6 items-center">
                <span
                  className={cn(
                    "inline-flex size-6 items-center justify-center rounded-full text-xs tabular-nums",
                    day === now && "bg-primary text-primary-foreground font-semibold",
                  )}
                >
                  <span className="sr-only">{longDate(day)}</span>
                  <span aria-hidden>{Number(day.slice(8))}</span>
                </span>
                {canEdit && (
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    className="text-muted-foreground ml-auto opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                    aria-label={`Tambah tugas dengan tenggat ${longDate(day)}`}
                    onClick={() => newTask({ projectId, dueDate: day })}
                  >
                    <Plus />
                  </Button>
                )}
              </div>
              <div className="space-y-0.5">
                {items.slice(0, MAX_SHOWN).map(chip)}
                {items.length > MAX_SHOWN && (
                  <Popover>
                    <PopoverTrigger className="text-muted-foreground hover:text-foreground px-1.5 text-xs">
                      +{items.length - MAX_SHOWN} lagi
                    </PopoverTrigger>
                    <PopoverContent className="w-64 space-y-1 p-2">
                      <p className="px-1 pb-1 text-xs font-medium">{longDate(day)}</p>
                      {items.map(chip)}
                    </PopoverContent>
                  </Popover>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
