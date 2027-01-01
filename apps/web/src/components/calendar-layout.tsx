import {
  DndContext,
  DragOverlay,
  PointerSensor,
  pointerWithin,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import { addDays, diffDays, readCalendar, type MyTask, type TaskCard as Card, type WorkCalendar } from "@karsa/shared";
import { cn } from "cn";
import { CalendarPlus, ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useReschedule } from "@/hooks/use-reschedule";
import { calendarDays } from "@/lib/board-view";
import { longDate, mediumDate, monthName, shiftMonth, today, weekdayName } from "@/lib/format";
import { isStaff, useAway, useMe, usePersonName } from "@/lib/queries";
import { DOT, EmptyState, PriorityIcon } from "./common";
import { calm } from "./flip";
import { TaskRow } from "./list-layout";
import { useNewTask } from "./new-task";

export function MonthNav({ month, onChange, max }: { month: string; onChange: (month: string) => void; max?: string }) {
  return (
    <div className="flex min-w-0 items-center gap-1">
      <Button variant="ghost" size="icon-sm" aria-label="Bulan sebelumnya" aria-keyshortcuts="ArrowLeft" onClick={() => onChange(shiftMonth(month, -1))}>
        <ChevronLeft />
      </Button>
      <span className="w-32 min-w-0 truncate text-center text-[0.8125rem] font-medium">{monthName(month)}</span>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Bulan berikutnya"
        aria-keyshortcuts="ArrowRight"
        disabled={max !== undefined && month >= max}
        onClick={() => onChange(shiftMonth(month, 1))}
      >
        <ChevronRight />
      </Button>
    </div>
  );
}

/** Proyeknya hanya disebut di kalender semua proyek. */
type TaskCard = Card & Partial<Pick<MyTask, "projectName" | "projectColor">>;

const MAX_SHOWN = 3;

/** Tujuh lajur tidak muat di HP, jadi di sana kalendernya berupa daftar hari yang ada tugasnya. */
interface AgendaProps {
  days: string[];
  byDay: Map<string, TaskCard[]>;
  holidayOf: (day: string) => string | undefined;
  awayOf: (day: string) => string | null;
  now: string;
  /** Bertambah tiap "Hari ini" diketuk. */
  jump: number;
  onOpen: (id: string) => void;
}
function Agenda({ days, byDay, holidayOf, awayOf, now, jump, onOpen }: AgendaProps) {
  const box = useRef<HTMLDivElement>(null);
  const current = useRef<HTMLElement>(null);
  // Terbuka di hari ini, bukan di awal bulan yang sudah lewat.
  useLayoutEffect(() => {
    if (box.current && current.current) box.current.scrollTo({ top: current.current.offsetTop, behavior: jump && !calm() ? "smooth" : "instant" });
  }, [jump]);
  return (
    <div ref={box} className="thin-scroll relative min-h-0 flex-1 overflow-y-auto sm:hidden">
      {!days.length && <EmptyState title="Bulan ini kosong">Tidak ada tugas yang bertanggal di bulan ini.</EmptyState>}
      {days.map((day) => (
        <section key={day} ref={day === now ? current : undefined} aria-label={longDate(day)}>
          <h2 className="bg-muted text-muted-foreground sticky top-0 border-b px-4 py-2 text-xs font-medium">
            {day === now && <span className="text-foreground">Hari ini, </span>}
            {mediumDate(day)}
            {holidayOf(day) && <span className="text-destructive"> · {holidayOf(day)}</span>}
            {awayOf(day) && <span> · {awayOf(day)} tidak masuk</span>}
          </h2>
          {day === now && !byDay.has(day) && <p className="text-muted-foreground border-b px-4 py-3 text-[0.8125rem]">Tidak ada yang jatuh tempo</p>}
          {(byDay.get(day) ?? []).map((t) => (
            <TaskRow key={t.id} task={t} onOpen={onOpen} {...(t.projectName ? { note: t.projectName } : {})} />
          ))}
        </section>
      ))}
    </div>
  );
}

export function CalendarLayout({
  projectId,
  tasks,
  calendar,
  canEdit,
  onOpen,
}: {
  /** Kosong = semua proyek. */
  projectId?: string;
  tasks: TaskCard[];
  calendar: WorkCalendar;
  canEdit: boolean;
  onOpen: (id: string) => void;
}) {
  const newTask = useNewTask();
  const now = today();
  const [month, setMonth] = useState(now.slice(0, 7));
  const [jump, setJump] = useState(0);
  const days = calendarDays(month);
  const staff = isStaff(useMe());
  const { data: away = [] } = useAway(days[0]!, days.at(-1)!, staff);
  const nameOf = usePersonName();
  const byDay = useMemo(() => {
    const map = new Map<string, TaskCard[]>();
    for (const task of tasks) {
      const day = task.dueDate ?? task.startDate;
      if (day) map.set(day, [...(map.get(day) ?? []), task]);
    }
    return map;
  }, [tasks]);

  const workdays = useMemo(() => readCalendar(calendar), [calendar]);
  const awayOf = (day: string) => {
    if (!workdays.works(day)) return null;
    const names = away.filter((a) => !a.pending && a.startDate <= day && a.endDate >= day).map((a) => nameOf(a.userId).split(" ")[0]);
    return names.length ? names.join(", ") : null;
  };
  const undated = tasks.filter((t) => !t.dueDate && !t.startDate);
  const reschedule = useReschedule();
  const [carried, setCarried] = useState<TaskCard | null>(null);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));
  const drop = ({ active, over }: DragEndEvent) => {
    const task = tasks.find((t) => t.id === active.id);
    const from = task && (task.dueDate ?? task.startDate);
    setCarried(null);
    if (!task || !from || !over || over.id === from) return;
    // Yang digeser tenggatnya; tanggal mulainya ikut, supaya lamanya tetap.
    const by = diffDays(from, String(over.id));
    const move = (date: string | null) => date && addDays(date, by);
    reschedule(task, { startDate: move(task.startDate), dueDate: move(task.dueDate) });
  };
  const chip = (task: TaskCard) => <Chip key={task.id} task={task} canDrag={canEdit} onOpen={onOpen} />;

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={pointerWithin}
      onDragStart={({ active }) => setCarried(tasks.find((t) => t.id === active.id) ?? null)}
      onDragEnd={drop}
      onDragCancel={() => setCarried(null)}
    >
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="flex items-center gap-2 border-b px-3 py-1.5">
          <MonthNav month={month} onChange={setMonth} />
          <Button
            variant="outline"
            size="sm"
            className="h-7 pointer-coarse:h-10"
            aria-keyshortcuts="H"
            onClick={() => {
              setMonth(now.slice(0, 7));
              setJump((n) => n + 1);
            }}
          >
            Hari ini
          </Button>
          {undated.length > 0 && (
            <Popover>
              <PopoverTrigger asChild>
                <Button variant="ghost" size="sm" className="text-brand h-7 px-2 text-xs has-[>svg]:px-2 pointer-coarse:h-10">
                  <CalendarPlus /> {undated.length}
                  <span className="max-sm:sr-only">belum bertanggal</span>
                </Button>
              </PopoverTrigger>
              <PopoverContent align="start" className="thin-scroll max-h-[50vh] w-72 space-y-1 overflow-y-auto p-2">
                <p className="text-muted-foreground px-1 pb-1 text-xs">Buka tugasnya untuk memberi tanggal</p>
                {undated.map(chip)}
              </PopoverContent>
            </Popover>
          )}
        </div>
        <Agenda
          key={month}
          days={days.filter((d) => d.startsWith(month) && (byDay.has(d) || workdays.holiday(d) || awayOf(d) || d === now))}
          byDay={byDay}
          holidayOf={workdays.holiday}
          awayOf={awayOf}
          now={now}
          jump={jump}
          onOpen={onOpen}
        />
        <div className="hidden grid-cols-7 border-b sm:grid" aria-hidden>
          {days.slice(0, 7).map((d) => (
            <span key={d} className="text-muted-foreground px-2 py-1.5 text-xs">
              {weekdayName(d)}
            </span>
          ))}
        </div>
        <div className="thin-scroll hidden min-h-0 flex-1 auto-rows-[minmax(6.5rem,1fr)] grid-cols-7 overflow-y-auto sm:grid">
          {days.map((day) => {
            const items = byDay.get(day) ?? [];
            return (
              <DayCell key={day} day={day} outside={day.slice(0, 7) !== month} off={!workdays.works(day)} holiday={workdays.holiday(day)}>
                <div className="mb-1 flex h-6 items-center gap-1">
                  <span
                    className={cn(
                      "inline-flex size-6 items-center justify-center rounded-full text-xs tabular-nums",
                      workdays.holiday(day) && "text-destructive font-semibold",
                      day === now && "bg-primary text-primary-foreground font-semibold",
                    )}
                  >
                    <span className="sr-only">{longDate(day)}</span>
                    <span aria-hidden>{Number(day.slice(8))}</span>
                  </span>
                  {workdays.holiday(day) && (
                    <span className="text-destructive min-w-0 truncate text-[0.6875rem]" title={workdays.holiday(day)}>
                      {workdays.holiday(day)}
                    </span>
                  )}
                  {awayOf(day) && (
                    <span className="text-info min-w-0 truncate text-[0.6875rem]" title={`${awayOf(day)} tidak masuk`}>
                      {awayOf(day)} tidak masuk
                    </span>
                  )}
                  {canEdit && (
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      className="text-muted-foreground ml-auto opacity-0 group-hover:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100"
                      aria-label={`Tambah tugas dengan tenggat ${longDate(day)}`}
                      onClick={() => newTask({ ...(projectId && { projectId }), dueDate: day })}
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
                      <PopoverContent className="thin-scroll max-h-[50vh] w-64 space-y-1 overflow-y-auto p-2">
                        <p className="px-1 pb-1 text-xs font-medium">{longDate(day)}</p>
                        {items.map(chip)}
                      </PopoverContent>
                    </Popover>
                  )}
                </div>
              </DayCell>
            );
          })}
        </div>
      </div>
      <DragOverlay dropAnimation={null}>
        {carried && (
          <div className="kartu-dibawa rounded">
            <ChipBody task={carried} />
          </div>
        )}
      </DragOverlay>
    </DndContext>
  );
}

function DayCell({ day, outside, off, holiday, children }: { day: string; outside: boolean; off: boolean; holiday: string | undefined; children: ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id: day });
  return (
    <div
      ref={setNodeRef}
      className={cn(
        "group min-w-0 border-r border-b p-1 transition-colors",
        off && "bg-foreground/[0.03]",
        holiday && "bg-destructive/6",
        outside && "bg-lane text-muted-foreground",
        isOver && "bg-brand/12",
      )}
    >
      {children}
    </div>
  );
}

function ChipBody({ task }: { task: TaskCard }) {
  return (
    <span className="bg-card group-hover/keping:border-ring/50 flex w-full items-center gap-1 rounded border px-1.5 py-0.5 text-left text-xs">
      {task.projectColor && <span className={cn("size-1.5 shrink-0 rounded-full", DOT[task.projectColor])} aria-hidden />}
      {task.priority !== "none" && <PriorityIcon priority={task.priority} className="hidden size-3 sm:block" />}
      <span className={cn("truncate", task.done && "text-muted-foreground line-through", !task.done && task.dueDate && task.dueDate < today() && "text-destructive")}>
        {task.title}
      </span>
    </span>
  );
}

function Chip({ task, canDrag, onOpen }: { task: TaskCard; canDrag: boolean; onOpen: (id: string) => void }) {
  const { setNodeRef, listeners, isDragging } = useDraggable({ id: task.id, disabled: !canDrag });
  return (
    <button
      ref={setNodeRef}
      type="button"
      data-tugas={task.id}
      title={task.projectName ? `${task.title} · ${task.projectName}` : task.title}
      {...listeners}
      onClick={() => onOpen(task.id)}
      className={cn("group/keping focus-visible:ring-ring/50 block w-full rounded outline-none focus-visible:ring-[3px]", isDragging && "opacity-35")}
    >
      <ChipBody task={task} />
    </button>
  );
}
