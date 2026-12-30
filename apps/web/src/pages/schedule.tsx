import { addDays, formatDuration, localTime, readCalendar, toMinutes, weekStart, type AllTasks, type MyTask, type WorkBlock, type Workdays } from "@karsa/shared";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { cn } from "cn";
import { ArrowRight, CalendarArrowUp, ChevronDown, ChevronLeft, ChevronRight, Ellipsis, Plus, RotateCw } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { BlockDialog, type BlockDraft } from "@/components/block-dialog";
import { DOT, LoadError, Skeleton, UserAvatar } from "@/components/common";
import { DoneTick, isRecord } from "@/components/done-tick";
import { Segmented } from "@/components/form";
import { HourGrid, type GridColumn, type Turn } from "@/components/hour-grid";
import { MiniCalendar, WeekStrip } from "@/components/mini-calendar";
import { MonthGrid } from "@/components/month-grid";
import { DatePicker } from "@/components/pickers";
import { PageHeader } from "@/components/shell";
import { TaskScope } from "@/components/task-scope";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { taskOf, useBlockEdit } from "@/hooks/use-block-edit";
import { useNow } from "@/hooks/use-now";
import { useStored } from "@/hooks/use-stored";
import { useTaskPanel } from "@/hooks/use-task-panel";
import { calendarDays } from "@/lib/board-view";
import { busyMinutes, DEFAULT_LENGTH, distance, freeSlot, hasBegun, hasEnded, laterDate, type Moment, type Slot } from "@/lib/day-plan";
import { dateRange, dayMonth, dueLabel, mediumDate, monthName, shiftMonth, TIME_ZONE, today, weekdayName } from "@/lib/format";
import { span } from "@/lib/gantt";
import { can, isDraft, load, useAllTasks, useAway, useBlocks, useMe, useOnlyPerson, usePersonName, useSettings, useTeam } from "@/lib/queries";

const EVERYONE = "semua";
type Mode = "hari" | "minggu" | "bulan";
const MODES = ["hari", "minggu", "bulan"] as const;

/** Hari yang dibagi per jam: siapa mengerjakan apa, dari jam berapa sampai jam berapa. */
export function SchedulePage() {
  const me = useMe();
  const team = useTeam();
  const client = useQueryClient();
  const nameOf = usePersonName();
  const navigate = useNavigate();
  const panel = useTaskPanel();
  const edit = useBlockEdit();
  const clock = useNow();
  const now = today();
  const { tanggal: date = now, orang } = useSearch({ from: "/app/jadwal" });
  const [stored, setStored] = useStored<{ mode: Mode }>("karsa-tampilan-jadwal", { mode: "hari" });
  const [jump, setJump] = useState(0);
  const everyone = orang === EVERYONE;
  const person = everyone || team.some((p) => p.id === orang) ? orang! : me.id;
  /** Yang jadwalnya diatur dari halaman ini. */
  const planner = everyone ? me.id : person;
  const mode: Mode = everyone || !MODES.includes(stored.mode) ? "hari" : stored.mode;
  const go = (next: { tanggal?: string; orang?: string }) => {
    const to = { tanggal: date, orang: person, ...next };
    if (to.tanggal === date && to.orang === person) return;
    void navigate({
      to: ".",
      replace: true,
      search: { ...(to.tanggal === now ? {} : { tanggal: to.tanggal }), ...(to.orang === me.id ? {} : { orang: to.orang }) },
    });
  };
  const toDate = (tanggal: string) => go({ tanggal });

  const month = date.slice(0, 7);
  const monday = weekStart(date);
  /** Yang tampil. */
  const [from, to] = mode === "hari" ? [date, date] : mode === "minggu" ? [monday, addDays(monday, 6)] : [`${month}-01`, addDays(`${shiftMonth(month, 1)}-01`, -1)];
  /** Yang dimuat. Tampilan harian memuat seminggu, jadi pindah hari tidak menunggu. */
  const cells = calendarDays(month);
  const [first, last] = mode === "bulan" ? [cells[0]!, cells.at(-1)!] : [monday, addDays(monday, 6)];
  const { data: loaded, error, refetch } = useBlocks(first, last);
  const { data: all } = useAllTasks();
  const { data: settings } = useSettings();
  const { data: away = [] } = useAway(first, last);
  const alone = useOnlyPerson();
  const workdays = useMemo(() => all && readCalendar(all.calendar), [all]);
  const [draft, setDraft] = useState<BlockDraft | null>(null);
  const work = { start: settings?.workStart ?? "09:00", end: settings?.workEnd ?? "17:00" };
  const minutes = toMinutes(localTime(clock, TIME_ZONE));
  const mayPlan = (userId: string) => userId === me.id || can(me, "tasks.edit");

  // Sebelahnya dimuat lebih dulu, supaya pindah minggu sambil menyeret langsung berisi.
  useEffect(() => {
    const near = mode === "bulan" ? [-1, 1].map((n) => calendarDays(shiftMonth(month, n))).map((d) => [d[0]!, d.at(-1)!]) : [-7, 7].map((n) => [addDays(monday, n), addDays(monday, n + 6)]);
    for (const [a, b] of near) void client.prefetchQuery(load.blocks(a!, b!));
  }, [client, mode, month, monday]);

  // Kolom proyeknya dimuat lebih dulu, supaya centangnya langsung jadi.
  const shownProjects = [...new Set((loaded ?? []).flatMap((b) => (b.task && b.userId === planner ? [b.task.projectId] : [])))].sort().join();
  useEffect(() => {
    for (const id of shownProjects.split(",")) if (id) void client.prefetchQuery(load.board(id));
  }, [client, shownProjects]);

  const goneOn = (userId: string, day: string) => away.some((a) => !a.pending && a.userId === userId && a.startDate <= day && day <= a.endDate);
  const columns: GridColumn[] = useMemo(() => {
    const column = (userId: string, day: string, title: ReactNode): GridColumn => {
      const own = (loaded ?? []).filter((b) => b.userId === userId && b.date === day);
      const gone = goneOn(userId, day);
      const why = gone ? "Tidak masuk" : workdays?.holiday(day);
      return {
        key: `${userId}|${day}`,
        date: day,
        userId,
        label: `${nameOf(userId)}, ${dayMonth(day)}`,
        off: gone || workdays?.works(day) === false,
        today: day === now,
        past: day < now,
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
      return Array.from({ length: 7 }, (_, i) => addDays(from, i)).map((day) => {
        const left = (loaded ?? []).filter((b) => b.userId === person && b.date === day && b.task && !b.task.done && !isDraft(b.id) && !isRecord(b, hasEnded(b, { date: now, minutes })));
        return column(
          person,
          day,
          <span className="@container flex h-6 items-center gap-1.5">
            <button type="button" onClick={() => openDay(day)} title="Buka hari ini saja" className="flex min-w-0 cursor-pointer items-center gap-1.5 text-[0.8125rem] font-medium hover:underline">
              {weekdayName(day)}
              <span className={cn("tabular-nums", day === now && "bg-primary text-primary-foreground grid size-6 shrink-0 place-items-center rounded-full font-semibold")}>{Number(day.slice(8))}</span>
              {day === now && <span className="text-brand hidden text-xs whitespace-nowrap @[7.5rem]:inline">Hari ini</span>}
            </button>
            {left.length > 0 && mayPlan(person) && <DayMenu day={day} left={left} begun={left.every((b) => hasBegun(b, { date: now, minutes }))} shift={edit.shift} />}
          </span>,
        );
      });
    const people = everyone ? team.toSorted((a, b) => Number(b.id === me.id) - Number(a.id === me.id)).map((p) => p.id) : [person];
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
  }, [loaded, away, workdays, mode, from, date, person, everyone, team, now]); // eslint-disable-line react-hooks/exhaustive-deps
  const openDay = (day: string) => {
    setStored({ mode: "hari" });
    toDate(day);
  };

  /** Jam kosong pertama di hari itu. Harinya bisa di luar yang sedang tampil, jadi isinya diambil dulu. */
  const roomOn = async (day: string, length: number): Promise<Slot> => {
    const list = first <= day && day <= last && loaded ? loaded : await client.fetchQuery(load.blocks(day, day)).catch(() => []);
    const own = list.filter((b) => b.userId === planner && b.date === day);
    return freeSlot(own, length, Math.max(toMinutes(work.start), day === now ? minutes : 0), toMinutes(work.end));
  };
  const placeOn = async (taskId: string, day: string) => {
    const task = all?.tasks.find((t) => t.id === taskId);
    if (task) edit.create({ taskId, userId: planner, date: day, ...(await roomOn(day, lengthOf(task))) }, task.title, taskOf(task));
  };
  const drawOn = async (day: string) => setDraft({ date: day, userId: planner, ...(await roomOn(day, DEFAULT_LENGTH)) });
  const open = (block: WorkBlock, at: DOMRect) => setDraft({ ...block, block, at, ...(block.task ? { task: block.task } : {}) } as BlockDraft);
  /** Menekan tempat kosong selagi kartunya terbuka hanya menutup kartunya, bukan sekaligus membuat jam baru. */
  const cardOpen = draft?.at !== undefined;
  /** Hari ini kalau sedang tampil, kalau tidak hari pertamanya. */
  const nearest = from <= now && now <= to ? now : from;

  const step = (by: 1 | -1) => (mode === "bulan" ? `${shiftMonth(month, by)}-01` : addDays(date, by * (mode === "minggu" ? 7 : 1)));
  const turn: Turn =
    mode === "bulan"
      ? { days: 30, back: monthName(shiftMonth(month, -1)), next: monthName(shiftMonth(month, 1)) }
      : mode === "minggu"
        ? { days: 7, back: dateRange(addDays(from, -7), addDays(to, -7)), next: dateRange(addDays(from, 7), addDays(to, 7)) }
        : { days: 1, back: mediumDate(addDays(date, -1)), next: mediumDate(addDays(date, 1)) };
  const heading = mode === "bulan" ? monthName(month) : mode === "minggu" ? dateRange(from, to) : dayMonth(date);
  const unit = { hari: "Hari", minggu: "Minggu", bulan: "Bulan" }[mode];
  const far = mode === "bulan" ? (month === now.slice(0, 7) ? "Bulan ini" : "") : mode === "minggu" ? distance(from, weekStart(now), "minggu") : distance(date, now, "hari");

  const side = (
    <aside className="order-1 flex shrink-0 flex-col border-b lg:order-2 lg:w-64 lg:border-b-0 lg:border-l">
      <div className="border-b max-lg:hidden">
        <MiniCalendar from={from} to={to} now={now} person={everyone ? null : person} workdays={workdays} onPick={toDate} />
      </div>
      {!everyone && mayPlan(person) && all && workdays && (
        <Waiting all={all} blocks={loaded ?? []} person={person} alone={alone} from={from} to={to} now={now} minutes={minutes} workdays={workdays} mode={mode} onPlace={(task) => void placeOn(task.id, dayFor(task, mode, date, from, to, now))} />
      )}
    </aside>
  );

  return (
    <>
      <PageHeader title={<TaskScope current="/jadwal" />}>
        {mayPlan(planner) && (
          <Button size="sm" onClick={() => void drawOn(nearest)}>
            <Plus /> <span className="max-sm:sr-only">Atur jam</span>
          </Button>
        )}
      </PageHeader>
      <div className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1.5 border-b px-2 py-1.5 sm:px-3">
        <div className="flex items-center gap-0.5">
          <Button variant="ghost" size="icon-sm" data-tahan="" aria-label={`${unit} sebelumnya`} title={turn.back} aria-keyshortcuts="ArrowLeft" onClick={() => toDate(step(-1))}>
            <ChevronLeft />
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="h-7 px-2.5 text-[0.8125rem] pointer-coarse:h-10"
            aria-keyshortcuts="H"
            onClick={() => {
              toDate(now);
              setJump((n) => n + 1);
            }}
          >
            Hari ini
          </Button>
          <Button variant="ghost" size="icon-sm" data-tahan="" aria-label={`${unit} berikutnya`} title={turn.next} aria-keyshortcuts="ArrowRight" onClick={() => toDate(step(1))}>
            <ChevronRight />
          </Button>
        </div>
        <DatePicker value={date} clearable={false} onChange={(next) => next && toDate(next)}>
          <Button variant="ghost" size="sm" className="gap-2 px-2 text-[0.8125rem]">
            {heading}
            {far && <span className={cn("text-xs font-normal max-sm:hidden", from <= now && now <= to ? "text-brand" : "text-muted-foreground")}>{far}</span>}
          </Button>
        </DatePicker>
        <div className="ml-auto flex max-w-full min-w-0 items-center gap-2">
          {team.length > 1 && (
            <Select value={person} onValueChange={(id) => go({ orang: id })}>
              <SelectTrigger size="sm" className="max-w-40 min-w-0 shrink text-[0.8125rem]" aria-label="Jadwal siapa">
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
            className="shrink-0"
            numbered
            value={mode}
            onChange={(next) => {
              setStored({ mode: next });
              // Dari bulan yang memuat hari ini, yang dituju hari ini, bukan tanggal satu.
              if (mode === "bulan" && next !== "bulan") toDate(nearest);
              if (next !== "hari" && everyone) go({ orang: me.id });
            }}
            options={[
              { value: "hari", label: "Hari" },
              { value: "minggu", label: "Minggu" },
              { value: "bulan", label: "Bulan" },
            ]}
          />
        </div>
      </div>
      {error && !loaded ? (
        <LoadError error={error} retry={() => void refetch()} />
      ) : !loaded || !settings ? (
        <Skeleton className="m-4 h-96" />
      ) : mode === "bulan" ? (
        <MonthGrid
          month={month}
          blocks={loaded.filter((b) => b.userId === person)}
          now={now}
          workdays={workdays}
          goneOn={(day) => goneOn(person, day)}
          canEdit={mayPlan(person)}
          turn={turn}
          onTurn={(by) => toDate(step(by))}
          onMove={(block, day) => edit.update(block, { date: day })}
          onCopy={(block, day) => edit.copy(block, { date: day })}
          onRemove={edit.remove}
          onPlace={(taskId, day) => void placeOn(taskId, day)}
          onOpen={open}
          onCreate={(day) => !cardOpen && void drawOn(day)}
          onDay={openDay}
          side={side}
        />
      ) : (
        <>
          {mode === "hari" && <WeekStrip date={date} now={now} blocks={loaded} person={everyone ? null : person} work={work} workdays={workdays} onPick={toDate} />}
          <HourGrid
            key={mode}
            date={date}
            turn={turn}
            go={toDate}
            jump={jump}
            columns={columns}
            blocks={loaded}
            work={work}
            now={{ date: now, minutes }}
            onOpen={open}
            onChange={edit.update}
            onCopy={edit.copy}
            onRemove={edit.remove}
            onPlace={(taskId, day) => void placeOn(taskId, day)}
            onCreate={(column, slot, taskId) => {
              const task = all?.tasks.find((t) => t.id === taskId);
              if (task) edit.create({ taskId: task.id, userId: column.userId, date: column.date, ...slot }, task.title, taskOf(task));
              else if (!cardOpen) setDraft({ date: column.date, userId: column.userId, ...slot });
            }}
            side={side}
          />
        </>
      )}
      <BlockDialog draft={draft} onClose={() => setDraft(null)} onOpenTask={panel.open} onGo={toDate} />
    </>
  );
}

/** Pekerjaan sehari yang tidak sempat, dipindah sekaligus. */
function DayMenu({ day, left, begun, shift }: { day: string; left: WorkBlock[]; begun: boolean; shift: (blocks: WorkBlock[], date: string, keep?: boolean) => void }) {
  const now = today();
  const move = (days: number, name: string, keep = false) => {
    const date = begun ? laterDate(day, days, now) : addDays(day, days);
    return (
      <DropdownMenuItem onSelect={() => shift(left, date, keep)}>
        {keep ? <RotateCw /> : days === 1 ? <ArrowRight /> : <CalendarArrowUp />} {name}
        <span className="text-muted-foreground ml-auto text-xs">{mediumDate(date)}</span>
      </DropdownMenuItem>
    );
  };
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon-xs"
          className="text-muted-foreground ml-auto opacity-0 group-hover/kepala:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100 pointer-coarse:opacity-100"
          aria-label={`Pindahkan pekerjaan ${dayMonth(day)}`}
          title="Pindahkan yang belum selesai"
        >
          <Ellipsis />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuLabel className="text-muted-foreground text-xs font-normal">Pindahkan {left.length} yang belum selesai</DropdownMenuLabel>
        {move(1, begun ? "Ke besok" : "Sehari kemudian")}
        {move(7, begun ? "Ke minggu depan" : "Seminggu kemudian")}
        {begun && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel className="text-muted-foreground text-xs font-normal">Lanjutkan, jam lamanya tetap tercatat</DropdownMenuLabel>
            {move(1, "Besok", true)}
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Hari untuk tugas yang diklik, bukan ditarik: hari yang tampil, atau hari tugasnya di dalam rentang yang tampil. */
function dayFor(task: MyTask, mode: Mode, date: string, from: string, to: string, now: string): string {
  if (mode === "hari") return date;
  const s = span(task);
  const start = from < now && now <= to ? now : from;
  return s && s.start > start && s.start <= to ? s.start : start;
}

/** Perkiraan tugasnya, paling lama setengah hari: pekerjaan besar jarang selesai sekali duduk. */
const lengthOf = (task: MyTask) => Math.min(240, Math.max(15, Math.ceil((task.estimateMin || DEFAULT_LENGTH) / 15) * 15));

interface UnplannedInput {
  all: AllTasks;
  blocks: WorkBlock[];
  person: string;
  alone: string | undefined;
  from: string;
  to: string;
  now: string;
  minutes: number;
  workdays: Workdays;
}
/** Tugas yang jamnya sudah lewat tapi belum selesai, dan belum ada jam berikutnya. */
function unfinished({ blocks, person, from, to, now, minutes }: UnplannedInput): Set<string> {
  if (now < from || to < now) return new Set();
  const at: Moment = { date: now, minutes };
  const own = blocks.filter((b) => b.userId === person && b.task && !b.task.done);
  const waiting = new Set(own.filter((b) => !hasEnded(b, at)).map((b) => b.task!.id));
  return new Set(own.filter((b) => !b.next && hasEnded(b, at) && !waiting.has(b.task!.id)).map((b) => b.task!.id));
}
/**
 * Tugas yang jadwalnya kena rentang ini tapi belum punya jam di dalamnya. Yang lewat tenggat ikut di hari ini, dan yang
 * jamnya sudah lewat tapi belum selesai paling atas.
 */
function unplanned(input: UnplannedInput, every: boolean): MyTask[] {
  const { all, blocks, person, alone, from, to, now } = input;
  if (to < now && !every) return [];
  const left = unfinished(input);
  const planned = new Set(blocks.filter((b) => b.userId === person && from <= b.date && b.date <= to).map((b) => b.task?.id));
  const parents = new Set(all.tasks.map((t) => t.parentId));
  const today = from <= now && now <= to;
  return all.tasks
    .filter((t) => {
      if (left.has(t.id)) return true;
      if (planned.has(t.id) || parents.has(t.id)) return false;
      if (!t.assigneeIds.includes(person) && !(alone === person && !t.assigneeIds.length)) return false;
      const s = span(t);
      if (every || !s) return every;
      return (s.start <= to && from <= s.end) || (today && s.end < now);
    })
    .sort((a, b) => Number(left.has(b.id)) - Number(left.has(a.id)) || (a.dueDate ?? "9").localeCompare(b.dueDate ?? "9"));
}

const DUE_TONE = { late: "text-destructive", soon: "text-warn", normal: "" } as const;
const SPAN_NAME = { hari: "Hari ini", minggu: "Minggu ini", bulan: "Bulan ini" } as const;

function Waiting({ mode, onPlace, ...input }: UnplannedInput & { mode: Mode; onPlace: (task: MyTask) => void }) {
  const [open, setOpen] = useState(false);
  const [every, setEvery] = useState(false);
  const { from, to, now } = input;
  const near = unplanned(input, false);
  const tasks = every ? unplanned(input, true) : near;
  const left = unfinished(input);
  const here = from <= now && now <= to ? SPAN_NAME[mode] : { hari: "Hari itu", minggu: "Minggu itu", bulan: "Bulan itu" }[mode];
  return (
    <div data-buang="" className="flex min-h-0 flex-1 flex-col">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="focus-visible:ring-ring/50 flex h-10 shrink-0 items-center gap-2 px-4 text-left text-[0.8125rem] outline-none focus-visible:ring-[3px] focus-visible:ring-inset lg:hidden"
      >
        <span className="font-medium">Belum punya jam</span>
        <span className="text-muted-foreground tabular-nums">{near.length}</span>
        <ChevronDown className={cn("text-muted-foreground ml-auto size-4 transition-transform", open && "rotate-180")} />
      </button>
      <div className={cn("px-4 pt-3 max-lg:pt-0", !open && "max-lg:hidden")}>
        <h2 className="text-[0.8125rem] font-semibold max-lg:hidden">Belum punya jam</h2>
        <Segmented
          label="Tugas yang ditampilkan"
          className="mt-2 max-lg:mt-0"
          value={every ? "semua" : "dekat"}
          onChange={(next) => setEvery(next === "semua")}
          options={[
            { value: "dekat", label: here },
            { value: "semua", label: "Semua tugas" },
          ]}
        />
        <p className="text-muted-foreground mt-2 text-xs text-pretty max-lg:hidden">Tarik ke jam atau tanggalnya. Diklik, masuk ke jam kosong pertama.</p>
      </div>
      <ul className={cn("thin-scroll min-h-0 flex-1 overflow-y-auto p-2 max-lg:max-h-52", !open && "max-lg:hidden")}>
        {!tasks.length && <li className="text-muted-foreground px-2 py-3 text-xs text-pretty">{every ? "Semua tugas sudah punya jam di sini." : "Tidak ada yang menunggu. Lihat Semua tugas untuk merencanakan yang lain."}</li>}
        {tasks.map((t) => {
          const due = t.dueDate ? dueLabel(t.dueDate, t.done) : null;
          return (
            <li key={t.id} className="hover:bg-accent flex items-start rounded-md pl-2">
              <DoneTick id={t.id} done={t.done} className="mt-2" />
              <button
                type="button"
                data-task={t.id}
                data-tugas={t.id}
                data-title={t.title}
                data-length={lengthOf(t)}
                onClick={() => onPlace(t)}
                className="focus-visible:ring-ring/50 min-w-0 flex-1 cursor-grab rounded-md px-2 py-1.5 text-left outline-none focus-visible:ring-[3px]"
              >
                <span className="line-clamp-2 text-[0.8125rem]">{t.title}</span>
                <span className="text-muted-foreground flex items-center gap-1.5 text-xs">
                  <span className={cn("size-2 shrink-0 rounded-full", DOT[t.projectColor])} aria-hidden />
                  <span className="truncate">{t.projectName}</span>
                  {left.has(t.id) ? <span className="text-foreground shrink-0">· belum selesai</span> : t.estimateMin ? <span className="shrink-0">· {formatDuration(t.estimateMin)}</span> : null}
                  {due && <span className={cn("ml-auto shrink-0", DUE_TONE[due.tone])}>{due.text}</span>}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
