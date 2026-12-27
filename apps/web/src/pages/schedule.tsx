import { addDays, formatDuration, localTime, readCalendar, toMinutes, weekStart, type AllTasks, type MyTask, type WorkBlock, type Workdays } from "@karsa/shared";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { cn } from "cn";
import { ChevronDown, ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { BlockDialog, type BlockDraft } from "@/components/block-dialog";
import { DOT, LoadError, Skeleton, UserAvatar } from "@/components/common";
import { Segmented } from "@/components/form";
import { HourGrid, type GridColumn } from "@/components/hour-grid";
import { DatePicker } from "@/components/pickers";
import { PageHeader } from "@/components/shell";
import { TaskScope } from "@/components/task-scope";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useBlockEdit } from "@/hooks/use-block-edit";
import { useNow } from "@/hooks/use-now";
import { useStored } from "@/hooks/use-stored";
import { useTaskPanel } from "@/hooks/use-task-panel";
import { busyMinutes, DEFAULT_LENGTH, freeSlot } from "@/lib/day-plan";
import { dateRange, dayMonth, mediumDate, TIME_ZONE, today, weekdayName } from "@/lib/format";
import { span } from "@/lib/gantt";
import { can, useAllTasks, useAway, useBlocks, useMe, useOnlyPerson, usePersonName, useSettings, useTeam } from "@/lib/queries";

const EVERYONE = "semua";
type Mode = "hari" | "minggu";

/** Hari yang dibagi per jam: siapa mengerjakan apa, dari jam berapa sampai jam berapa. */
export function SchedulePage() {
  const me = useMe();
  const team = useTeam();
  const nameOf = usePersonName();
  const navigate = useNavigate();
  const panel = useTaskPanel();
  const edit = useBlockEdit();
  const clock = useNow();
  const now = today();
  const { tanggal: date = now, orang } = useSearch({ from: "/app/jadwal" });
  const [stored, setStored] = useStored<{ mode: Mode }>("karsa-tampilan-jadwal", { mode: "hari" });
  const person = orang === EVERYONE || team.some((p) => p.id === orang) ? orang! : me.id;
  const mode: Mode = person === EVERYONE ? "hari" : stored.mode;
  const go = (next: { tanggal?: string; orang?: string }) => {
    const to = { tanggal: date, orang: person, ...next };
    void navigate({
      to: ".",
      replace: true,
      search: { ...(to.tanggal === now ? {} : { tanggal: to.tanggal }), ...(to.orang === me.id ? {} : { orang: to.orang }) },
    });
  };

  const from = mode === "minggu" ? weekStart(date) : date;
  const to = mode === "minggu" ? addDays(from, 6) : date;
  const { data: blocks, error, refetch } = useBlocks(from, to);
  const { data: all } = useAllTasks();
  const { data: settings } = useSettings();
  const { data: away = [] } = useAway(from, to);
  const alone = useOnlyPerson();
  const workdays = useMemo(() => all && readCalendar(all.calendar), [all]);
  const [draft, setDraft] = useState<BlockDraft | null>(null);
  const work = { start: settings?.workStart ?? "09:00", end: settings?.workEnd ?? "17:00" };
  const minutes = toMinutes(localTime(clock, TIME_ZONE));
  const mayPlan = (userId: string) => userId === me.id || can(me, "tasks.edit");

  const columns: GridColumn[] = useMemo(() => {
    const goneOn = (userId: string, day: string) => away.some((a) => !a.pending && a.userId === userId && a.startDate <= day && day <= a.endDate);
    const column = (userId: string, day: string, title: ReactNode): GridColumn => {
      const own = (blocks ?? []).filter((b) => b.userId === userId && b.date === day);
      const gone = goneOn(userId, day);
      const why = gone ? "Tidak masuk" : workdays?.holiday(day);
      return {
        key: `${userId}|${day}`,
        date: day,
        userId,
        label: `${nameOf(userId)}, ${dayMonth(day)}`,
        off: gone || workdays?.works(day) === false,
        canEdit: mayPlan(userId),
        head: (
          <>
            {title}
            <span className={cn("block truncate text-[0.6875rem] tabular-nums", why ? "text-destructive" : "text-muted-foreground")} title={why}>
              {why ?? (own.length ? formatDuration(busyMinutes(own)) : "Kosong")}
            </span>
          </>
        ),
      };
    };
    if (mode === "minggu")
      return Array.from({ length: 7 }, (_, i) => addDays(from, i)).map((day) =>
        column(
          person,
          day,
          <button type="button" onClick={() => openDay(day)} className={cn("block truncate text-[0.8125rem] font-medium hover:underline", day === now && "text-brand")}>
            {weekdayName(day)} {Number(day.slice(8))}
          </button>,
        ),
      );
    const people = person === EVERYONE ? team.toSorted((a, b) => Number(b.id === me.id) - Number(a.id === me.id)).map((p) => p.id) : [person];
    return people.map((id) =>
      column(
        id,
        date,
        <span className="flex items-center gap-1.5 text-[0.8125rem] font-medium">
          <UserAvatar id={id} name={nameOf(id)} className="size-5 text-[0.5625rem]" />
          <span className="truncate">{nameOf(id)}</span>
        </span>,
      ),
    );
  }, [blocks, away, workdays, mode, from, date, person, team, now]); // eslint-disable-line react-hooks/exhaustive-deps
  const openDay = (day: string) => {
    setStored({ mode: "hari" });
    go({ tanggal: day });
  };

  const waiting = person === EVERYONE ? [] : unplanned(all, blocks ?? [], person, alone, from, to, now, workdays);
  /** Ditaruh di jam kosong pertama hari itu. Di tampilan minggu, di hari tugasnya. */
  const placeTask = (task: MyTask) => {
    const s = span(task);
    const day = mode === "hari" ? date : s && s.start > from ? s.start : from < now && now <= to ? now : from;
    const own = (blocks ?? []).filter((b) => b.userId === person && b.date === day);
    const start = Math.max(toMinutes(work.start), day === now ? minutes : 0);
    edit.create({ taskId: task.id, userId: person, date: day, ...freeSlot(own, lengthOf(task), start, toMinutes(work.end)) }, task.title);
  };
  const step = mode === "minggu" ? 7 : 1;
  const heading = mode === "minggu" ? dateRange(from, to) : date === now ? `Hari ini, ${mediumDate(date)}` : dayMonth(date);

  return (
    <>
      <PageHeader title={<TaskScope current="/jadwal" />}>
        {mayPlan(person === EVERYONE ? me.id : person) && (
          <Button
            size="sm"
            onClick={() => {
              const userId = person === EVERYONE ? me.id : person;
              const day = from <= now && now <= to ? now : from;
              const own = (blocks ?? []).filter((b) => b.userId === userId && b.date === day);
              const start = Math.max(toMinutes(work.start), day === now ? minutes : 0);
              setDraft({ date: day, userId, ...freeSlot(own, DEFAULT_LENGTH, start, toMinutes(work.end)) });
            }}
          >
            <Plus /> <span className="max-sm:sr-only">Atur jam</span>
          </Button>
        )}
      </PageHeader>
      <div className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1.5 border-b px-2 py-1.5 sm:px-3">
        <div className="flex items-center">
          <Button variant="ghost" size="icon-sm" aria-label={mode === "minggu" ? "Minggu sebelumnya" : "Hari sebelumnya"} aria-keyshortcuts="ArrowLeft" onClick={() => go({ tanggal: addDays(date, -step) })}>
            <ChevronLeft />
          </Button>
          <DatePicker value={date} clearable={false} onChange={(next) => next && go({ tanggal: next })}>
            <Button variant="ghost" size="sm" className="px-2 text-[0.8125rem]">
              {heading}
            </Button>
          </DatePicker>
          <Button variant="ghost" size="icon-sm" aria-label={mode === "minggu" ? "Minggu berikutnya" : "Hari berikutnya"} aria-keyshortcuts="ArrowRight" onClick={() => go({ tanggal: addDays(date, step) })}>
            <ChevronRight />
          </Button>
        </div>
        {(now < from || now > to) && (
          <Button variant="outline" size="sm" className="h-7 pointer-coarse:h-10" aria-keyshortcuts="H" onClick={() => go({ tanggal: now })}>
            Hari ini
          </Button>
        )}
        <div className="ml-auto flex items-center gap-2">
          {team.length > 1 && (
            <Select value={person} onValueChange={(id) => go({ orang: id })}>
              <SelectTrigger size="sm" className="max-w-40 text-[0.8125rem]" aria-label="Jadwal siapa">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={me.id}>Jadwalku</SelectItem>
                <SelectItem value={EVERYONE}>Semua orang</SelectItem>
                {team
                  .filter((p) => p.id !== me.id)
                  .map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.name}
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
          )}
          <Segmented
            label="Rentang"
            value={mode}
            onChange={(next) => {
              setStored({ mode: next });
              if (next === "minggu" && person === EVERYONE) go({ orang: me.id });
            }}
            options={[
              { value: "hari", label: "Hari" },
              { value: "minggu", label: "Minggu" },
            ]}
          />
        </div>
      </div>
      {error && !blocks ? (
        <LoadError error={error} retry={() => void refetch()} />
      ) : !blocks || !settings ? (
        <Skeleton className="m-4 h-96" />
      ) : (
        <HourGrid
          columns={columns}
          blocks={blocks}
          work={work}
          now={{ date: now, minutes }}
          onOpen={(block) => setDraft({ ...block, block, ...(block.task ? { task: block.task } : {}) } as BlockDraft)}
          onChange={edit.update}
          onRemove={edit.remove}
          onCreate={(column, slot, taskId) => {
            const task = all?.tasks.find((t) => t.id === taskId);
            if (task) edit.create({ taskId: task.id, userId: column.userId, date: column.date, ...slot }, task.title);
            else setDraft({ date: column.date, userId: column.userId, ...slot });
          }}
          side={waiting.length > 0 && mayPlan(person) && <Waiting tasks={waiting} week={mode === "minggu"} onPlace={placeTask} />}
        />
      )}
      <BlockDialog draft={draft} onClose={() => setDraft(null)} onOpenTask={panel.open} />
    </>
  );
}

/** Perkiraan tugasnya, paling lama setengah hari: pekerjaan besar jarang selesai sekali duduk. */
const lengthOf = (task: MyTask) => Math.min(240, Math.max(15, Math.ceil((task.estimateMin || DEFAULT_LENGTH) / 15) * 15));

/** Tugas yang jadwalnya kena rentang ini tapi belum punya jam di dalamnya. Yang lewat tenggat ikut di hari ini. */
function unplanned(
  all: AllTasks | undefined,
  blocks: WorkBlock[],
  person: string,
  alone: string | undefined,
  from: string,
  to: string,
  now: string,
  workdays: Workdays | undefined,
): MyTask[] {
  if (!all || !workdays || to < now) return [];
  const planned = new Set(blocks.filter((b) => b.userId === person).map((b) => b.task?.id));
  const parents = new Set(all.tasks.map((t) => t.parentId));
  const today = from <= now && now <= to;
  return all.tasks
    .filter((t) => {
      const s = span(t);
      if (!s || planned.has(t.id) || parents.has(t.id)) return false;
      if (!t.assigneeIds.includes(person) && !(alone === person && !t.assigneeIds.length)) return false;
      return (s.start <= to && from <= s.end) || (today && s.end < now);
    })
    .sort((a, b) => (a.dueDate ?? "9").localeCompare(b.dueDate ?? "9"));
}

function Waiting({ tasks, week, onPlace }: { tasks: MyTask[]; week: boolean; onPlace: (task: MyTask) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <aside className="order-1 flex shrink-0 flex-col border-b lg:order-2 lg:w-60 lg:border-b-0 lg:border-l">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="focus-visible:ring-ring/50 flex h-10 shrink-0 items-center gap-2 px-4 text-left text-[0.8125rem] outline-none focus-visible:ring-[3px] focus-visible:ring-inset lg:hidden"
      >
        <span className="font-medium">Belum punya jam</span>
        <span className="text-muted-foreground tabular-nums">{tasks.length}</span>
        <ChevronDown className={cn("text-muted-foreground ml-auto size-4 transition-transform", open && "rotate-180")} />
      </button>
      <div className="px-4 pt-3 max-lg:hidden">
        <h2 className="text-[0.8125rem] font-semibold">Belum punya jam</h2>
        <p className="text-muted-foreground mt-0.5 text-xs text-pretty">Tugas {week ? "minggu" : "hari"} ini. Tarik ke jamnya, atau klik untuk jam kosong pertama.</p>
      </div>
      <ul className={cn("thin-scroll min-h-0 flex-1 overflow-y-auto p-2 max-lg:max-h-52 max-lg:pt-0", !open && "max-lg:hidden")}>
        {tasks.map((t) => (
          <li key={t.id}>
            <button
              type="button"
              data-task={t.id}
              data-tugas={t.id}
              data-title={t.title}
              data-length={lengthOf(t)}
              onClick={() => onPlace(t)}
              className="hover:bg-accent focus-visible:ring-ring/50 flex w-full cursor-grab items-start gap-2 rounded-md px-2 py-2 text-left outline-none focus-visible:ring-[3px]"
            >
              <span className={cn("mt-1.5 size-2 shrink-0 rounded-full", DOT[t.projectColor])} aria-hidden />
              <span className="min-w-0 flex-1">
                <span className="line-clamp-2 text-[0.8125rem]">{t.title}</span>
                <span className="text-muted-foreground block truncate text-xs">
                  {t.projectName}
                  {t.estimateMin ? ` · ${formatDuration(t.estimateMin)}` : ""}
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </aside>
  );
}
