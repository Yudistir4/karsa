import { addDays, PRIORITIES, type Board, type Priority } from "@karsa/shared";
import { Link, useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { cn } from "cn";
import {
  Archive,
  CalendarDays,
  ChartGantt,
  Check,
  Columns3,
  List,
  ListFilter,
  Plus,
  Search,
  Settings2,
  SlidersHorizontal,
  X,
  type LucideIcon,
} from "lucide-react";
import { startTransition, useEffect, useMemo, useState, ViewTransition } from "react";
import { BoardLayout } from "@/components/board-layout";
import { CalendarLayout } from "@/components/calendar-layout";
import { ShareButton } from "@/components/client-link";
import { DOT, EmptyState, LoadError, PriorityIcon, Skeleton, UserAvatar } from "@/components/common";
import { Tabs } from "@/components/form";
import { Gantt } from "@/components/gantt";
import { HolidayHint } from "@/components/holiday-hint";
import { Fold } from "@/components/fold";
import { FOLD_ROW, ListLayout, TaskRow } from "@/components/list-layout";
import { useNewTask } from "@/components/new-task";
import { PageHeader } from "@/components/shell";
import { Button } from "@/components/ui/button";
import { Command, CommandGroup, CommandItem, CommandList } from "@/components/ui/command";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { useReschedule } from "@/hooks/use-reschedule";
import { useStored } from "@/hooks/use-stored";
import { useTaskPanel } from "@/hooks/use-task-panel";
import { api } from "@/lib/api";
import { DEFAULT_VIEW, LAYOUTS, NOBODY, visibleTasks, type Layout, type SortBy, type ViewOptions } from "@/lib/board-view";
import { PRIORITY_LABEL, today } from "@/lib/format";
import { can, isStaff, TASK_KEYS, useAway, useBoard, useLabels, useMe, usePeople, usePeopleNames, usePersonName, useSend } from "@/lib/queries";

/** Ditambah saringan "hanya yang menunggu", yang hanya ada untuk tim. */
type View = ViewOptions & { blocked?: boolean };

export function ProjectPage() {
  const { projectId } = useParams({ from: "/app/proyek/$projectId" });
  // Kunci per proyek supaya saringan dan pencarian tidak terbawa ke proyek lain.
  return <ProjectView key={projectId} projectId={projectId} />;
}

function ProjectView({ projectId }: { projectId: string }) {
  const me = useMe();
  const { data: board, error, refetch } = useBoard(projectId);
  const { tab, tenggat } = useSearch({ from: "/app/proyek/$projectId" });
  const navigate = useNavigate();
  const newTask = useNewTask();
  const panel = useTaskPanel();
  const staff = isStaff(me);
  // Klien datang untuk membaca kemajuan, dan daftar lebih mudah dibaca daripada papan yang harus digeser.
  const [view, setView] = useStored<View>(`karsa-tampilan-${projectId}`, staff ? DEFAULT_VIEW : { ...DEFAULT_VIEW, layout: "daftar" });
  // Dari Beranda bisa langsung ke tugas yang terlambat. Setelah dipakai, alamatnya dibersihkan supaya saringannya bisa dilepas.
  useEffect(() => {
    if (!tenggat) return;
    setView({ ...view, ...NO_FILTER, due: tenggat });
    void navigate({ to: ".", search: tab ? { tab } : {}, replace: true, viewTransition: false });
  }, [tenggat]); // eslint-disable-line react-hooks/exhaustive-deps
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const now = today();
  const tasks = useMemo(
    () => visibleTasks(board?.tasks ?? [], view, query, now).filter((t) => !view.blocked || t.blocked),
    [board?.tasks, view, query, now],
  );
  if (error && !board)
    return (
      <>
        <PageHeader title="Proyek" />
        <LoadError error={error} retry={() => void refetch()} />
      </>
    );
  const project = board?.project;
  const canEdit = can(me, "tasks.edit") && project !== undefined && !project.archived;
  const backlog = tab === "backlog" && staff;
  const onBoard = tasks.filter((t) => t.columnId !== null);
  const inBacklog = tasks.filter((t) => t.columnId === null);
  const shown = backlog ? inBacklog : onBoard;
  const subtasks = shown.filter((t) => t.parentId).length;
  const filtering = filterChips(view).length > 0 || query.trim() !== "";
  const show = (next: Layout | "backlog") =>
    startTransition(() => {
      if (next !== "backlog") setView({ ...view, layout: next });
      if ((next === "backlog") !== backlog) void navigate({ to: ".", search: next === "backlog" ? { tab: "backlog" } : {}, replace: true });
    });

  return (
    <>
      <PageHeader
        title={
          project ? (
            <span className="flex items-center gap-2">
              <span className={cn("size-2 shrink-0 rounded-full", DOT[project.color])} aria-hidden />
              <span className="truncate">{project.name}</span>
            </span>
          ) : (
            "…"
          )
        }
      >
        {project && !project.archived && (project.canPublish || project.isPublic) && staff && <ShareButton project={project} />}
        {(project?.canManage || project?.canPublish) && (
          <Button asChild variant="ghost" size="icon-sm" className="text-muted-foreground">
            <Link to="/proyek/$projectId/pengaturan" params={{ projectId }} aria-label="Pengaturan proyek" title="Pengaturan proyek">
              <Settings2 />
            </Link>
          </Button>
        )}
        {canEdit && (
          <Button size="sm" onClick={() => newTask({ projectId, ...(backlog ? { columnId: null } : {}) })} title="Tugas baru (C)">
            <Plus /> <span className="hidden sm:inline">Tugas baru</span>
          </Button>
        )}
      </PageHeader>

      {project?.archived && (
        <div className="bg-muted flex flex-wrap items-center gap-x-3 gap-y-1 border-b px-4 py-1.5 text-[13px]">
          <p className="text-muted-foreground flex-1">Proyek ini diarsipkan, jadi isinya hanya bisa dilihat.</p>
          {project.canManage && <Unarchive projectId={projectId} />}
        </div>
      )}

      <div className="flex shrink-0 items-center gap-1.5 border-b px-2 py-1.5 sm:px-3">
          <Tabs
            box={cn("min-w-0", searching && "max-sm:hidden")}
            label="Tampilan proyek"
            value={backlog ? "backlog" : view.layout}
            onChange={show}
            options={[...LAYOUTS, ...(staff ? (["backlog"] as const) : [])].map((value) => {
              const [Icon, text] = LAYOUT[value];
              return {
                value,
                label: (
                  <>
                    <Icon className="hidden size-3.5 lg:block" /> {text}
                  </>
                ),
              };
            })}
          />
        <span className="text-muted-foreground hidden px-1 text-xs whitespace-nowrap tabular-nums xl:inline">
          {board && `${shown.length - subtasks} tugas${subtasks ? ` · ${subtasks} subtugas` : ""}`}
        </span>
        <div className={cn("ml-auto flex shrink-0 items-center gap-0.5", searching && "max-sm:flex-1")}>
          {searching ? (
            <div className="flex min-w-0 items-center rounded-md border max-sm:flex-1">
              <input
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== "Escape") return;
                  setQuery("");
                  setSearching(false);
                }}
                placeholder="Cari di proyek ini"
                aria-label="Cari di proyek ini"
                className="h-7 w-32 min-w-0 flex-1 bg-transparent px-2 text-base outline-none sm:w-48 sm:text-[13px] pointer-coarse:h-9"
              />
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label="Tutup pencarian"
                onClick={() => {
                  setQuery("");
                  setSearching(false);
                }}
              >
                <X />
              </Button>
            </div>
          ) : (
            <Button variant="ghost" size="icon-sm" className="text-muted-foreground" aria-label="Cari di proyek ini" onClick={() => setSearching(true)}>
              <Search />
            </Button>
          )}
          <FilterMenu view={view} onChange={setView} />
          <DisplayMenu view={view} onChange={setView} />
        </div>
      </div>

      <FilterChips view={view} onChange={setView} />

      {!board ? (
        <div className="grid flex-1 gap-3 p-3 sm:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-72 rounded-xl" />
          ))}
        </div>
      ) : (
        <ViewTransition key={backlog ? "backlog" : view.layout} default="none" enter="halaman" exit="halaman">
          <div className="flex min-h-0 flex-1 flex-col">
            {filtering && !shown.length ? (
              <EmptyState
                title="Tidak ada tugas yang cocok"
                action={
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setView({ ...view, ...NO_FILTER });
                      setQuery("");
                      setSearching(false);
                    }}
                  >
                    Tampilkan semua tugas
                  </Button>
                }
              >
                Saringan atau pencariannya menyembunyikan semua tugas di sini.
              </EmptyState>
            ) : backlog ? (
              <Backlog tasks={inBacklog} canEdit={canEdit} projectId={projectId} onOpen={panel.open} />
            ) : (
              <Content board={board} tasks={onBoard} view={view} canEdit={canEdit} onOpen={panel.open} />
            )}
          </div>
        </ViewTransition>
      )}
    </>
  );
}

interface ContentProps {
  board: Board;
  /** Yang lolos saringan. */
  tasks: Board["tasks"];
  view: ViewOptions;
  canEdit: boolean;
  onOpen: (id: string) => void;
}

function Content({ board, tasks, view, canEdit, onOpen }: ContentProps) {
  const projectId = board.project.id;
  if (view.layout === "daftar")
    return <ListLayout projectId={projectId} columns={board.columns} tasks={tasks} canEdit={canEdit} onOpen={onOpen} />;
  if (view.layout === "kalender")
    return (
      <>
        <HolidayHint calendar={board.calendar} />
        <CalendarLayout projectId={projectId} tasks={tasks} calendar={board.calendar} canEdit={canEdit} onOpen={onOpen} />
      </>
    );
  if (view.layout === "gantt") return <ProjectGantt board={board} tasks={tasks} canEdit={canEdit} onOpen={onOpen} />;
  return <BoardLayout board={board} tasks={tasks} canEdit={canEdit} manual={view.sort === "manual"} onOpen={onOpen} />;
}

function ProjectGantt({ board, tasks, canEdit, onOpen }: Omit<ContentProps, "view">) {
  const now = today();
  const people = usePeopleNames();
  const { data: away } = useAway(addDays(now, -30), addDays(now, 60), isStaff(useMe()));
  const reschedule = useReschedule();
  const newTask = useNewTask();
  const projectId = board.project.id;
  return (
    <>
      <HolidayHint calendar={board.calendar} />
      <Gantt
        tasks={tasks}
        everyTask={board.tasks}
        links={board.links}
        columns={board.columns}
        calendar={board.calendar}
        today={now}
        onOpen={onOpen}
        {...(people ? { people } : {})}
        {...(away ? { away } : {})}
        {...(canEdit
          ? {
              onChange: reschedule,
              onCreate: ({ startDate, dueDate }) =>
                newTask({ projectId, ...(startDate ? { startDate } : {}), ...(dueDate ? { dueDate } : {}) }),
            }
          : {})}
      />
    </>
  );
}

function Unarchive({ projectId }: { projectId: string }) {
  const send = useSend(() => api.patch(`/projects/${projectId}`, { archived: false }), TASK_KEYS, "Proyek diaktifkan lagi");
  return (
    <Button variant="outline" size="sm" disabled={send.isPending} onClick={() => send.mutate(undefined)}>
      Aktifkan lagi
    </Button>
  );
}

function Backlog({ tasks, projectId, canEdit, onOpen }: { tasks: Board["tasks"]; projectId: string; canEdit: boolean; onOpen: (id: string) => void }) {
  const newTask = useNewTask();
  return (
    <div className="thin-scroll min-h-0 flex-1 overflow-y-auto">
      <Fold items={tasks} limit={30} noun="tugas" appends className={FOLD_ROW}>
        {(shown) => shown.map((t) => <TaskRow key={t.id} task={t} onOpen={onOpen} />)}
      </Fold>
      {!tasks.length && (
        <EmptyState
          title="Backlog kosong"
          action={
            canEdit && (
              <Button variant="outline" size="sm" onClick={() => newTask({ projectId, columnId: null })}>
                <Plus /> Catat ide
              </Button>
            )
          }
        >
          Simpan di sini ide atau permintaan yang belum pasti dikerjakan. Backlog tidak tampil di link klien.
        </EmptyState>
      )}
    </div>
  );
}

const NO_FILTER = { assignees: [], priorities: [], labels: [], due: "all", blocked: false } satisfies Partial<View>;
const DUES = { late: "Lewat tenggat", week: "7 hari ke depan", none: "Tanpa tenggat" } as const;

type Chip = { key: string; kind: "due" } | { key: string; kind: "blocked" } | { key: string; kind: "assignees"; id: string } | { key: string; kind: "labels"; id: string } | { key: string; kind: "priorities"; id: string };
const filterChips = (view: View): Chip[] => [
  ...(view.due === "all" ? [] : [{ key: "due", kind: "due" as const }]),
  ...(view.blocked ? [{ key: "blocked", kind: "blocked" as const }] : []),
  ...(["assignees", "priorities", "labels"] as const).flatMap((kind) => view[kind].map((id) => ({ key: `${kind}-${id}`, kind, id }))),
];

/** Saringan yang sedang aktif selalu terlihat, supaya tugas yang tersembunyi tidak dikira hilang. */
function FilterChips({ view, onChange }: { view: View; onChange: (view: View) => void }) {
  const nameOf = usePersonName();
  const { data: labels = [] } = useLabels();
  const chips = filterChips(view);
  if (!chips.length) return null;
  const text = (chip: Chip) => {
    if (chip.kind === "due") return view.due === "all" ? "" : DUES[view.due];
    if (chip.kind === "blocked") return "Menunggu tugas lain";
    if (chip.kind === "assignees") return chip.id === NOBODY ? "Belum ada orangnya" : nameOf(chip.id);
    if (chip.kind === "priorities") return PRIORITY_LABEL[chip.id as Priority];
    return labels.find((l) => l.id === chip.id)?.name ?? "Label";
  };
  const drop = (chip: Chip) => {
    if (chip.kind === "due") onChange({ ...view, due: "all" });
    else if (chip.kind === "blocked") onChange({ ...view, blocked: false });
    else onChange({ ...view, [chip.kind]: (view[chip.kind] as string[]).filter((id) => id !== chip.id) });
  };
  return (
    <div className="flex flex-wrap items-center gap-1.5 border-b px-3 py-1.5" role="group" aria-label="Saringan aktif">
      {chips.map((chip) => (
        <button
          key={chip.key}
          type="button"
          aria-label={`Hapus saringan ${text(chip)}`}
          onClick={() => drop(chip)}
          className="bg-muted hover:bg-accent focus-visible:ring-ring/50 inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-xs outline-none focus-visible:ring-[3px] pointer-coarse:h-9"
        >
          {text(chip)} <X className="text-muted-foreground size-3.5" />
        </button>
      ))}
      <Button variant="ghost" size="sm" className="text-muted-foreground h-7 px-2 text-xs pointer-coarse:h-9" onClick={() => onChange({ ...view, ...NO_FILTER })}>
        Hapus semua
      </Button>
    </div>
  );
}

const toggled = <T,>(list: T[], value: T) => (list.includes(value) ? list.filter((x) => x !== value) : [...list, value]);

function FilterMenu({ view, onChange }: { view: View; onChange: (view: View) => void }) {
  const me = useMe();
  const { data: people = [] } = usePeople();
  const { data: labels = [] } = useLabels();
  const count = filterChips(view).length;
  const tick = (on: boolean) => on && <Check className="ml-auto" />;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="sm" className={cn("px-2 has-[>svg]:px-2", !count && "text-muted-foreground")} aria-label={count ? `Saring, ${count} aktif` : "Saring"}>
          <ListFilter />
          <span className="hidden sm:inline">Saring</span>
          {count > 0 && <span className="text-xs tabular-nums">{count}</span>}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-60 p-0">
        <Command>
          <CommandList className="max-h-[60vh]">
            <CommandGroup heading="Tenggat">
              {(Object.keys(DUES) as (keyof typeof DUES)[]).map((value) => (
                <CommandItem key={value} onSelect={() => onChange({ ...view, due: view.due === value ? "all" : value })}>
                  {DUES[value]} {tick(view.due === value)}
                </CommandItem>
              ))}
            </CommandGroup>
            {isStaff(me) && (
              <CommandGroup heading="Kaitan">
                <CommandItem onSelect={() => onChange({ ...view, blocked: !view.blocked })}>
                  Menunggu tugas lain {tick(view.blocked === true)}
                </CommandItem>
              </CommandGroup>
            )}
            <CommandGroup heading="Penanggung jawab">
              <CommandItem value={NOBODY} onSelect={() => onChange({ ...view, assignees: toggled(view.assignees, NOBODY) })}>
                Belum ada {tick(view.assignees.includes(NOBODY))}
              </CommandItem>
              {people
                .filter((p) => p.active && !p.external)
                .map((p) => (
                  <CommandItem key={p.id} value={p.id} onSelect={() => onChange({ ...view, assignees: toggled(view.assignees, p.id) })}>
                    <UserAvatar id={p.id} name={p.name} className="size-5 text-[9px]" />
                    <span className="truncate">{p.name}</span> {tick(view.assignees.includes(p.id))}
                  </CommandItem>
                ))}
            </CommandGroup>
            <CommandGroup heading="Prioritas">
              {[...PRIORITIES].reverse().map((p) => (
                <CommandItem key={p} value={p} onSelect={() => onChange({ ...view, priorities: toggled(view.priorities, p) })}>
                  <PriorityIcon priority={p} />
                  {PRIORITY_LABEL[p]} {tick(view.priorities.includes(p))}
                </CommandItem>
              ))}
            </CommandGroup>
            {labels.length > 0 && (
              <CommandGroup heading="Label">
                {labels.map((l) => (
                  <CommandItem key={l.id} value={l.id} onSelect={() => onChange({ ...view, labels: toggled(view.labels, l.id) })}>
                    <span className={cn("size-2 rounded-full", DOT[l.color])} />
                    {l.name} {tick(view.labels.includes(l.id))}
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
          </CommandList>
        </Command>
        {count > 0 && (
          <div className="border-t p-1.5">
            <Button
              variant="ghost"
              size="sm"
              className="w-full"
              onClick={() => onChange({ ...view, ...NO_FILTER })}
            >
              Hapus saringan
            </Button>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}

const LAYOUT: Record<Layout | "backlog", [LucideIcon, string]> = {
  papan: [Columns3, "Papan"],
  daftar: [List, "Daftar"],
  kalender: [CalendarDays, "Kalender"],
  gantt: [ChartGantt, "Gantt"],
  backlog: [Archive, "Backlog"],
};
const SORTS: Record<SortBy, string> = { manual: "Urutan manual", priority: "Prioritas", due: "Tenggat", title: "Judul" };

function DisplayMenu({ view, onChange }: { view: View; onChange: (view: View) => void }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon-sm" className="text-muted-foreground" aria-label="Urutan dan subtugas" title="Urutan dan subtugas">
          <SlidersHorizontal />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72 space-y-4 p-3">
        <div className="flex items-center justify-between">
          <Label htmlFor="subtugas" className="text-[13px] font-normal">
            Tampilkan subtugas
          </Label>
          <Switch id="subtugas" checked={view.subtasks} onCheckedChange={(subtasks) => onChange({ ...view, subtasks })} />
        </div>
        <div className="flex items-center justify-between gap-3">
          <Label htmlFor="urutan" className="text-[13px] font-normal">
            Urutkan
          </Label>
          <Select value={view.sort} onValueChange={(sort) => onChange({ ...view, sort: sort as SortBy })}>
            <SelectTrigger id="urutan" size="sm" className="w-40 text-[13px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {(Object.keys(SORTS) as SortBy[]).map((s) => (
                <SelectItem key={s} value={s}>
                  {SORTS[s]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </PopoverContent>
    </Popover>
  );
}
