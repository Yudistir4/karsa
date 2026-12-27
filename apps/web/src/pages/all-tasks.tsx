import { addDays, type MyTask } from "@karsa/shared";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { cn } from "cn";
import { ChartGantt, List, Plus, SlidersHorizontal, TriangleAlert } from "lucide-react";
import { startTransition, useMemo, useState } from "react";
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
import { ViewBar } from "@/components/view-bar";
import { toHours, useClashes } from "@/hooks/use-clashes";
import { useReschedule } from "@/hooks/use-reschedule";
import { useStored } from "@/hooks/use-stored";
import { useTaskPanel } from "@/hooks/use-task-panel";
import { visibleTasks, type Filters } from "@/lib/board-view";
import { today } from "@/lib/format";
import { can, useAllTasks, useAway, useBlocks, useDoneTasks, useMe, useOnlyPerson, usePeopleNames, useProjects, useTeam } from "@/lib/queries";
import type { AllTasksTab } from "@/lib/tabs";
import { groupByDue, groupByPerson, groupByProject, GROUPINGS, type Grouping, type TaskGroup } from "@/lib/task-groups";

interface View extends Filters {
  subtasks: boolean;
  grouping: Grouping;
  done: boolean;
}
const START: View = { ...NO_FILTER, subtasks: true, grouping: "tenggat", done: false };

/** Tugas dari semua proyek yang bisa dibuka: daftarnya, garis waktunya, dan yang jadwalnya bertabrakan. */
export function AllTasksPage() {
  const me = useMe();
  const { tab = "daftar" } = useSearch({ from: "/app/tugas" });
  const navigate = useNavigate();
  const newTask = useNewTask();
  const panel = useTaskPanel();
  const [view, setView] = useStored<View>("karsa-semua-tugas", START);
  const [query, setQuery] = useState("");
  const now = today();
  const { data, error, refetch } = useAllTasks();
  const showDone = view.done && tab === "daftar";
  const { data: finished } = useDoneTasks(showDone);
  const { data: projects = [] } = useProjects();
  const active = useMemo(() => projects.filter((p) => !p.archived), [projects]);
  const clashes = useClashes();
  const canEdit = can(me, "tasks.edit");

  const pick = (tasks: MyTask[] | undefined) => visibleTasks(tasks ?? [], { ...view, sort: "due" }, query, now);
  const tasks = useMemo(() => pick(data?.tasks), [data, view, query, now]); // eslint-disable-line react-hooks/exhaustive-deps
  const doneTasks = useMemo(() => pick(finished?.tasks), [finished, view, query, now]); // eslint-disable-line react-hooks/exhaustive-deps
  const ids = useMemo(() => new Set(tasks.map((t) => t.id)), [tasks]);
  const count = clashes ? countClashes(visibleClashes(clashes, ids, view.assignees)) : 0;
  const filtering = filterChips(view).length > 0 || query.trim() !== "";
  const show = (next: AllTasksTab) => startTransition(() => void navigate({ to: ".", search: next === "daftar" ? {} : { tab: next }, replace: true }));
  const onOpen = panel.open;

  const content = () => {
    if (error && !data) return <LoadError error={error} retry={() => void refetch()} />;
    if (!data) return <Skeleton className="m-4 h-72" />;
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
    if (tab === "gantt") return <CombinedGantt tasks={tasks} view={view} setView={setView} canEdit={canEdit} onOpen={onOpen} />;
    if (tab === "tabrakan")
      return clashes ? <ClashList clashes={clashes} shown={ids} people={view.assignees} canEdit={canEdit} onOpen={onOpen} /> : <Skeleton className="m-4 h-72" />;
    return <GroupedList tasks={tasks} done={showDone ? doneTasks : undefined} view={view} onOpen={onOpen} />;
  };

  return (
    <>
      <PageHeader ownSearch title={<TaskScope current="/tugas" />}>
        {canEdit && active.length > 0 && (
          <Button size="sm" onClick={() => newTask()} title="Tugas baru (C)">
            <Plus /> <span className="max-sm:sr-only">Tugas baru</span>
          </Button>
        )}
      </PageHeader>
      <ViewBar
        label="Tampilan"
        value={tab}
        onChange={show}
        summary={data && `${tasks.length} belum selesai`}
        searchLabel="Cari di semua proyek"
        query={query}
        onQuery={setQuery}
        options={[
          { value: "daftar", label: <><List className="hidden size-3.5 lg:block" /> Daftar</> },
          { value: "gantt", label: <><ChartGantt className="hidden size-3.5 lg:block" /> Gantt</> },
          {
            value: "tabrakan",
            label: (
              <>
                <TriangleAlert className="hidden size-3.5 lg:block" /> Tabrakan
                {count > 0 && <span className="text-destructive font-semibold tabular-nums">{count}</span>}
              </>
            ),
          },
        ]}
      >
        <FilterMenu view={view} onChange={setView} projects={active} />
        {tab !== "tabrakan" && <DisplayMenu view={view} onChange={setView} list={tab === "daftar"} />}
      </ViewBar>
      <FilterChips view={view} onChange={setView} projects={active} />
      <div className="flex min-h-0 flex-1 flex-col">{content()}</div>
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
                <TaskRow key={t.id} task={t} note={project ? (t.columnName ?? "Backlog") : `${t.projectName} · ${t.columnName ?? "Backlog"}`} onOpen={onOpen} />
              ))
            }
          </Fold>
        </section>
      ))}
    </div>
  );
}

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
  // Tiap proyek punya kolomnya sendiri, dan yang perlu diketahui di sini hanya nama serta gambarnya.
  const columns = useMemo(
    () => [...new Map(tasks.flatMap((t) => (t.columnId && t.columnIcon ? [[t.columnId, { id: t.columnId, name: t.columnName ?? "", icon: t.columnIcon }] as const] : []))).values()],
    [tasks],
  );
  if (!data) return null;
  const onPick = (id: string) => setView({ ...view, assignees: view.assignees.includes(id) ? view.assignees.filter((x) => x !== id) : [id] });
  return (
    <Gantt
      tasks={tasks}
      everyTask={data.tasks}
      links={data.links}
      columns={columns}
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
