import { addDays, RECENT_DAYS, type MyTask, type ProjectColumn } from "@karsa/shared";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { cn } from "cn";
import { Plus, SlidersHorizontal, TriangleAlert } from "lucide-react";
import { startTransition, useMemo, useState, ViewTransition } from "react";
import { BoardLayout } from "@/components/board-layout";
import { CalendarLayout } from "@/components/calendar-layout";
import { ClashList, countClashes, visibleClashes } from "@/components/clash-list";
import { DOT, EmptyState, LoadError, Skeleton, UserAvatar } from "@/components/common";
import { Fold } from "@/components/fold";
import { Gantt } from "@/components/gantt";
import { FOLD_ROW, TaskRow } from "@/components/list-layout";
import { useNewTask } from "@/components/new-task";
import { PageHeader } from "@/components/shell";
import { filterChips, FilterChips, FilterMenu, NO_FILTER } from "@/components/task-filters";
import { TaskScope } from "@/components/task-scope";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { layoutOptions, ViewBar } from "@/components/view-bar";
import { toHours, useClashes } from "@/hooks/use-clashes";
import { useReschedule } from "@/hooks/use-reschedule";
import { useStored } from "@/hooks/use-stored";
import { useTaskPanel } from "@/hooks/use-task-panel";
import { boardCards, boardLanes, columnsByProject, laneOf } from "@/lib/all-board";
import { visibleTasks, type Filters, type Layout } from "@/lib/board-view";
import { today } from "@/lib/format";
import { can, useAllTasks, useAway, useBlocks, useBoardTasks, useDoneTasks, useMe, useOnlyPerson, usePeopleNames, useProjects, useTeam } from "@/lib/queries";
import { groupByDue, groupByPerson, groupByProject, GROUPINGS, type Grouping, type TaskGroup } from "@/lib/task-groups";

interface View extends Filters {
  layout: Layout | "backlog";
  subtasks: boolean;
  grouping: Grouping;
  done: boolean;
}
const START: View = { ...NO_FILTER, layout: "papan", subtasks: true, grouping: "tenggat", done: false };

/** Tugas dari semua proyek yang bisa dibuka, dengan tampilan yang sama seperti satu proyek. */
export function AllTasksPage() {
  const me = useMe();
  const { tab: asked } = useSearch({ from: "/app/tugas" });
  const navigate = useNavigate();
  const newTask = useNewTask();
  const panel = useTaskPanel();
  const [view, setView] = useStored<View>("karsa-semua-tugas", START);
  const [query, setQuery] = useState("");
  const now = today();
  const { data, error, refetch } = useAllTasks();
  // Alamatnya hanya dipakai untuk bentrok dan tautan dari luar; tampilan yang dipilih diingat di perangkat ini.
  const tab = asked ?? view.layout;
  const showDone = view.done && tab === "daftar";
  const { data: onBoard } = useBoardTasks(tab === "papan");
  const { data: finished } = useDoneTasks(showDone);
  const { data: projects = [] } = useProjects();
  const active = useMemo(() => projects.filter((p) => !p.archived), [projects]);
  const clashes = useClashes();
  const canEdit = can(me, "tasks.edit");

  const pick = (tasks: MyTask[] | undefined) => visibleTasks(tasks ?? [], { ...view, sort: "due" }, query, now);
  const found = useMemo(() => pick(data?.tasks), [data, view, query, now]); // eslint-disable-line react-hooks/exhaustive-deps
  // Di papan subtugas terlipat di kartu induknya, jadi tidak perlu disembunyikan.
  const cards = useMemo(
    () => boardCards(visibleTasks(onBoard?.tasks ?? [], { ...view, subtasks: true, sort: "due" }, query, now), now),
    [onBoard, view, query, now],
  );
  const tasks = tab === "papan" ? cards : found.filter((t) => (t.columnId === null) === (tab === "backlog"));
  const doneTasks = useMemo(() => pick(finished?.tasks), [finished, view, query, now]); // eslint-disable-line react-hooks/exhaustive-deps
  const ids = useMemo(() => new Set(found.map((t) => t.id)), [found]);
  const count = clashes ? countClashes(visibleClashes(clashes, ids, view.assignees)) : 0;
  const filtering = filterChips(view).length > 0 || query.trim() !== "";
  const show = (next: Layout | "backlog") =>
    startTransition(() => {
      setView({ ...view, layout: next });
      if (asked) void navigate({ to: ".", search: {}, replace: true });
    });
  const showClashes = () => startTransition(() => void navigate({ to: ".", search: tab === "bentrok" ? {} : { tab: "bentrok" }, replace: true }));
  const onOpen = panel.open;

  const content = () => {
    if (error && !data) return <LoadError error={error} retry={() => void refetch()} />;
    if (!data || (tab === "papan" && !onBoard))
      return tab === "papan" ? (
        <div className="grid flex-1 gap-3 p-3 sm:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-72 rounded-xl" />
          ))}
        </div>
      ) : (
        <Skeleton className="m-4 h-72" />
      );
    if (filtering && !tasks.length && !(showDone && doneTasks.length))
      return (
        <EmptyState
          title="Tidak ada tugas yang cocok"
          action={
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setView({ ...view, ...NO_FILTER });
                setQuery("");
              }}
            >
              Tampilkan semua tugas
            </Button>
          }
        >
          Saringan atau pencariannya menyembunyikan semua tugas di sini.
        </EmptyState>
      );
    if (tab === "papan") return <CombinedBoard tasks={cards} everyTask={onBoard!.tasks} columns={onBoard!.columns} view={view} canEdit={canEdit} onOpen={onOpen} />;
    if (tab === "kalender") return <CalendarLayout tasks={tasks} calendar={data.calendar} canEdit={canEdit} onOpen={onOpen} />;
    if (tab === "gantt") return <CombinedGantt tasks={tasks} view={view} setView={setView} canEdit={canEdit} onOpen={onOpen} />;
    if (tab === "bentrok")
      return clashes ? <ClashList clashes={clashes} shown={ids} people={view.assignees} canEdit={canEdit} onOpen={onOpen} /> : <Skeleton className="m-4 h-72" />;
    if (tab === "backlog" && !tasks.length)
      return (
        <EmptyState
          title="Backlog kosong"
          action={
            canEdit &&
            active.length > 0 && (
              <Button variant="outline" size="sm" onClick={() => newTask({ columnId: null })}>
                <Plus /> Catat ide
              </Button>
            )
          }
        >
          Ide atau permintaan yang belum pasti dikerjakan, dari semua proyek.
        </EmptyState>
      );
    return <GroupedList tasks={tasks} done={showDone ? doneTasks : undefined} view={tab === "backlog" ? { ...view, grouping: "proyek" } : view} onOpen={onOpen} />;
  };

  return (
    <>
      <PageHeader ownSearch title={<TaskScope current="/tugas" />}>
        {canEdit && active.length > 0 && (
          <Button size="sm" onClick={() => newTask(tab === "backlog" ? { columnId: null } : {})} title="Tugas baru (C)">
            <Plus /> <span className="max-sm:sr-only">Tugas baru</span>
          </Button>
        )}
      </PageHeader>
      <ViewBar
        label="Tampilan"
        value={tab === "bentrok" ? null : tab}
        onChange={show}
        summary={data && `${tasks.filter((t) => !t.done).length} ${tab === "backlog" ? "tugas" : "belum selesai"}`}
        searchLabel="Cari di semua proyek"
        query={query}
        onQuery={setQuery}
        options={layoutOptions(true)}
      >
        {(count > 0 || tab === "bentrok") && (
          <Button
            variant="ghost"
            size="sm"
            aria-pressed={tab === "bentrok"}
            title={tab === "bentrok" ? "Kembali ke tampilan sebelumnya" : "Jadwal yang bentrok"}
            className={cn("text-destructive hover:text-destructive h-8 gap-1.5 px-2 tabular-nums has-[>svg]:px-2", tab === "bentrok" && "bg-destructive/10")}
            onClick={showClashes}
          >
            <TriangleAlert /> {count} <span className="max-lg:sr-only">bentrok</span>
          </Button>
        )}
        <FilterMenu view={view} onChange={setView} projects={active} />
        {tab !== "bentrok" && tab !== "papan" && <DisplayMenu view={view} onChange={setView} list={tab === "daftar"} />}
      </ViewBar>
      <FilterChips view={view} onChange={setView} projects={active} />
      <ViewTransition key={tab} default="none" enter="halaman" exit="halaman">
        <div className="flex min-h-0 flex-1 flex-col">{content()}</div>
      </ViewTransition>
    </>
  );
}

function GroupedList({ tasks, done, view, onOpen }: { tasks: MyTask[]; done: MyTask[] | undefined; view: View; onOpen: (id: string) => void }) {
  const { data: projects = [] } = useProjects();
  const team = useTeam();
  const groups: TaskGroup[] = [
    ...(view.grouping === "proyek" ? groupByProject(tasks, projects) : view.grouping === "orang" ? groupByPerson(tasks, team, view.assignees) : groupByDue(tasks, today())),
    ...(done?.length ? [{ key: "selesai", name: "Selesai", tasks: done }] : []),
  ];
  if (!groups.length)
    return <EmptyState title="Belum ada tugas">Tugas dari semua proyek yang bisa kamu buka terkumpul di sini.</EmptyState>;
  return (
    <div className="thin-scroll min-h-0 flex-1 overflow-y-auto">
      {groups.map(({ key, name, tasks: items, project, userId }) => (
        <section key={key} aria-label={name}>
          <h2 className="bg-muted sticky top-0 z-10 flex h-9 items-center gap-2 border-b px-4 text-[0.8125rem] font-semibold">
            {project && <span className={cn("size-2 shrink-0 rounded-full", DOT[project.color])} aria-hidden />}
            {userId && <UserAvatar id={userId} name={name} className="size-5 text-[0.5625rem]" />}
            {project ? (
              <Link to="/proyek/$projectId" params={{ projectId: project.id }} className="truncate hover:underline">
                {name}
              </Link>
            ) : (
              name
            )}
            <span className="text-muted-foreground text-xs font-normal tabular-nums">{items.length}</span>
          </h2>
          <Fold items={items} limit={key === "selesai" ? 5 : 15} noun="tugas" className={FOLD_ROW}>
            {(shown) =>
              shown.map((t) => (
                <TaskRow key={t.id} task={t} {...(project ? t.columnName && { note: t.columnName } : { note: `${t.projectName} · ${t.columnName ?? "Backlog"}` })} onOpen={onOpen} />
              ))
            }
          </Fold>
        </section>
      ))}
    </div>
  );
}

interface CombinedBoardProps {
  /** Yang tampil sebagai kartu. */
  tasks: MyTask[];
  everyTask: MyTask[];
  columns: ProjectColumn[];
  view: View;
  canEdit: boolean;
  onOpen: (id: string) => void;
}
/** Kolom yang sejenis dari semua proyek dijadikan satu lajur. Menggeser kartunya mengubah kolom di proyeknya sendiri. */
function CombinedBoard({ tasks, everyTask, columns, view, canEdit, onOpen }: CombinedBoardProps) {
  const newTask = useNewTask();
  const lanes = useMemo(() => boardLanes(columns), [columns]);
  const byProject = useMemo(() => columnsByProject(columns), [columns]);
  const byId = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks]);
  const columnById = useMemo(() => new Map(columns.map((c) => [c.id, c])), [columns]);
  if (!lanes.length) return <EmptyState title="Belum ada tugas">Tugas dari semua proyek yang bisa kamu buka terkumpul di sini.</EmptyState>;
  const sourceOf = (id: string) => {
    const { projectName, projectColor, columnId } = byId.get(id)!;
    const column = columnById.get(columnId!);
    // Nama kolomnya hanya disebut kalau lain dari lajurnya.
    const own = column && lanes.every((l) => l.name !== column.name || l.id !== laneOf(column)) ? ` · ${column.name}` : "";
    return { name: projectName + own, color: projectColor };
  };
  const only = view.projects?.length === 1 ? view.projects[0] : undefined;
  return (
    <BoardLayout
      tasks={tasks}
      everyTask={everyTask}
      lanes={lanes}
      canEdit={canEdit}
      manual={false}
      columnsOf={(t) => byProject.get(t.projectId) ?? NO_COLUMNS}
      laneOf={laneOf}
      sourceOf={(t) => sourceOf(t.id)}
      noteOf={(lane) => (lane.isDone ? `${RECENT_DAYS} hari terakhir` : undefined)}
      onAdd={(lane) => newTask({ lane, ...(only && { projectId: only }) })}
      onOpen={onOpen}
    />
  );
}
const NO_COLUMNS: ProjectColumn[] = [];

function CombinedGantt({ tasks, view, setView, canEdit, onOpen }: { tasks: MyTask[]; view: View; setView: (view: View) => void; canEdit: boolean; onOpen: (id: string) => void }) {
  const now = today();
  const { data } = useAllTasks();
  const { data: projects = [] } = useProjects();
  const { data: blocks } = useBlocks(now, addDays(now, 61));
  const { data: away } = useAway(addDays(now, -30), addDays(now, 60));
  const people = usePeopleNames();
  const alone = useOnlyPerson();
  const reschedule = useReschedule();
  const newTask = useNewTask();
  const hours = useMemo(() => toHours(blocks ?? []), [blocks]);
  if (!data) return null;
  const onPick = (id: string) => setView({ ...view, assignees: view.assignees.includes(id) ? view.assignees.filter((x) => x !== id) : [id] });
  return (
    <Gantt
      tasks={tasks}
      everyTask={data.tasks}
      links={data.links}
      columns={data.columns}
      groups={projects}
      crowd={{ hours, alone, picked: view.assignees, onPick }}
      calendar={data.calendar}
      today={now}
      onOpen={onOpen}
      {...(people ? { people } : {})}
      {...(away ? { away } : {})}
      {...(canEdit
        ? {
            onChange: reschedule,
            onCreate: ({ startDate, dueDate }) => newTask({ ...(startDate ? { startDate } : {}), ...(dueDate ? { dueDate } : {}) }),
          }
        : {})}
    />
  );
}

function DisplayMenu({ view, onChange, list }: { view: View; onChange: (view: View) => void; list: boolean }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon-sm" className="text-muted-foreground" aria-label="Pengelompokan dan subtugas" title="Pengelompokan dan subtugas">
          <SlidersHorizontal />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72 space-y-4 p-3">
        {list && (
          <div className="flex items-center justify-between gap-3">
            <Label htmlFor="kelompok" className="text-[0.8125rem] font-normal">
              Kelompokkan
            </Label>
            <Select value={view.grouping} onValueChange={(grouping) => onChange({ ...view, grouping: grouping as Grouping })}>
              <SelectTrigger id="kelompok" size="sm" className="w-44 text-[0.8125rem]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(Object.keys(GROUPINGS) as Grouping[]).map((g) => (
                  <SelectItem key={g} value={g}>
                    {GROUPINGS[g]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
        <div className="flex items-center justify-between">
          <Label htmlFor="subtugas" className="text-[0.8125rem] font-normal">
            Tampilkan subtugas
          </Label>
          <Switch id="subtugas" checked={view.subtasks} onCheckedChange={(subtasks) => onChange({ ...view, subtasks })} />
        </div>
        {list && (
          <div className="flex items-center justify-between">
            <Label htmlFor="selesai" className="text-[0.8125rem] font-normal">
              Tampilkan yang selesai
            </Label>
            <Switch id="selesai" checked={view.done} onCheckedChange={(done) => onChange({ ...view, done })} />
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
