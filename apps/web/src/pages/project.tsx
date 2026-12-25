import { PRIORITIES, type Board } from "@karsa/shared";
import { Link, useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { cn } from "cn";
import {
  CalendarDays,
  ChartGantt,
  Check,
  Columns3,
  Globe,
  List,
  ListFilter,
  Plus,
  Search,
  Settings2,
  SlidersHorizontal,
  X,
  type LucideIcon,
} from "lucide-react";
import { useMemo, useState } from "react";
import { BoardLayout } from "@/components/board-layout";
import { CalendarLayout } from "@/components/calendar-layout";
import { DOT, EmptyState, LoadError, PriorityIcon, Skeleton, UserAvatar } from "@/components/common";
import { Segmented } from "@/components/form";
import { Gantt } from "@/components/gantt";
import { ListLayout, TaskRow } from "@/components/list-layout";
import { useNewTask } from "@/components/new-task";
import { PageHeader } from "@/components/shell";
import { Button } from "@/components/ui/button";
import { Command, CommandGroup, CommandItem, CommandList } from "@/components/ui/command";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { useStored } from "@/hooks/use-stored";
import { useTaskPanel } from "@/hooks/use-task-panel";
import { api } from "@/lib/api";
import { activeFilters, DEFAULT_VIEW, LAYOUTS, NOBODY, visibleTasks, type Layout, type SortBy, type ViewOptions } from "@/lib/board-view";
import { PRIORITY_LABEL, today } from "@/lib/format";
import { can, isStaff, TASK_KEYS, useBoard, useLabels, useMe, usePeople, useSend } from "@/lib/queries";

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
  const { tab } = useSearch({ from: "/app/proyek/$projectId" });
  const navigate = useNavigate();
  const newTask = useNewTask();
  const panel = useTaskPanel();
  const [view, setView] = useStored<View>(`karsa-tampilan-${projectId}`, DEFAULT_VIEW);
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const now = today();
  const tasks = useMemo(
    () => visibleTasks(board?.tasks ?? [], view, query, now).filter((t) => !view.blocked || t.blocked),
    [board?.tasks, view, query, now],
  );
  const reschedule = useSend(
    ({ id, ...dates }: { id: string; startDate: string; dueDate: string }) => api.patch(`/tasks/${id}`, dates),
    TASK_KEYS,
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
  const backlog = tab === "backlog";
  const onBoard = tasks.filter((t) => t.columnId !== null);
  const inBacklog = tasks.filter((t) => t.columnId === null);
  const shown = backlog ? inBacklog : onBoard;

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
        {project?.isPublic && isStaff(me) && (
          <span className="text-muted-foreground hidden items-center gap-1.5 text-xs sm:inline-flex">
            <Globe className="size-3.5" /> Link klien aktif
          </span>
        )}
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
        <p className="bg-muted text-muted-foreground border-b px-4 py-2 text-[13px]">
          Proyek ini diarsipkan, jadi isinya hanya bisa dilihat.
        </p>
      )}

      <div className="flex shrink-0 items-center gap-1.5 border-b px-2 py-1.5 sm:px-3">
        <Segmented
          label="Isi proyek"
          value={backlog ? "backlog" : "tugas"}
          onChange={(v) => void navigate({ to: ".", search: v === "backlog" ? { tab: "backlog" } : {} })}
          options={[
            { value: "tugas", label: "Tugas" },
            { value: "backlog", label: "Backlog" },
          ]}
        />
        <span className="text-muted-foreground hidden px-1 text-xs tabular-nums sm:inline">{board && `${shown.length} tugas`}</span>
        <div className="ml-auto flex min-w-0 items-center gap-0.5">
          {searching ? (
            <div className="flex min-w-0 items-center rounded-md border">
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
                className="h-7 w-32 min-w-0 bg-transparent px-2 text-base outline-none sm:w-48 sm:text-[13px]"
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

      {!board ? (
        <div className="grid flex-1 gap-3 p-3 sm:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-72 rounded-xl" />
          ))}
        </div>
      ) : backlog ? (
        <Backlog tasks={inBacklog} onOpen={panel.open} />
      ) : (
        <Content board={board} tasks={onBoard} view={view} canEdit={canEdit} onOpen={panel.open} onReschedule={reschedule.mutate} />
      )}
    </>
  );
}

function Content({
  board,
  tasks,
  view,
  canEdit,
  onOpen,
  onReschedule,
}: {
  board: Board;
  tasks: Board["tasks"];
  view: ViewOptions;
  canEdit: boolean;
  onOpen: (id: string) => void;
  onReschedule: (input: { id: string; startDate: string; dueDate: string }) => void;
}) {
  const projectId = board.project.id;
  if (view.layout === "daftar")
    return <ListLayout projectId={projectId} columns={board.columns} tasks={tasks} canEdit={canEdit} onOpen={onOpen} />;
  if (view.layout === "kalender") return <CalendarLayout projectId={projectId} tasks={tasks} canEdit={canEdit} onOpen={onOpen} />;
  if (view.layout === "gantt")
    return (
      <Gantt
        tasks={tasks}
        links={board.links}
        today={today()}
        onOpen={onOpen}
        {...(canEdit ? { onChange: (id, dates) => onReschedule({ id, ...dates }) } : {})}
      />
    );
  return <BoardLayout board={board} tasks={tasks} canEdit={canEdit} manual={view.sort === "manual"} onOpen={onOpen} />;
}

function Backlog({ tasks, onOpen }: { tasks: Board["tasks"]; onOpen: (id: string) => void }) {
  return (
    <div className="thin-scroll min-h-0 flex-1 overflow-y-auto">
      {tasks.map((t) => (
        <TaskRow key={t.id} task={t} onOpen={onOpen} />
      ))}
      {!tasks.length && (
        <EmptyState title="Backlog kosong">
          Simpan di sini ide atau permintaan yang belum dijadwalkan. Backlog tidak tampil di link publik klien.
        </EmptyState>
      )}
    </div>
  );
}

const toggled = <T,>(list: T[], value: T) => (list.includes(value) ? list.filter((x) => x !== value) : [...list, value]);

function FilterMenu({ view, onChange }: { view: View; onChange: (view: View) => void }) {
  const me = useMe();
  const { data: people = [] } = usePeople();
  const { data: labels = [] } = useLabels();
  const count = activeFilters(view) + (view.blocked ? 1 : 0);
  const tick = (on: boolean) => on && <Check className="ml-auto" />;
  const dues = [
    ["late", "Lewat tenggat"],
    ["week", "7 hari ke depan"],
    ["none", "Tanpa tenggat"],
  ] as const;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="sm" className={cn("px-2 has-[>svg]:px-2", !count && "text-muted-foreground")} aria-label={count ? `Saring, ${count} aktif` : "Saring"}>
          <ListFilter />
          {count > 0 && <span className="text-xs tabular-nums">{count}</span>}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-60 p-0">
        <Command>
          <CommandList className="max-h-[60vh]">
            <CommandGroup heading="Tenggat">
              {dues.map(([value, text]) => (
                <CommandItem key={value} onSelect={() => onChange({ ...view, due: view.due === value ? "all" : value })}>
                  {text} {tick(view.due === value)}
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
              onClick={() => onChange({ ...view, assignees: [], priorities: [], labels: [], due: "all", blocked: false })}
            >
              Hapus saringan
            </Button>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}

const LAYOUT: Record<Layout, [LucideIcon, string]> = {
  papan: [Columns3, "Papan"],
  daftar: [List, "Daftar"],
  kalender: [CalendarDays, "Kalender"],
  gantt: [ChartGantt, "Gantt"],
};
const SORTS: Record<SortBy, string> = { manual: "Urutan manual", priority: "Prioritas", due: "Tenggat", title: "Judul" };

function DisplayMenu({ view, onChange }: { view: View; onChange: (view: View) => void }) {
  const [Current, name] = LAYOUT[view.layout];
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm" className="h-7 text-xs">
          <SlidersHorizontal className="size-3.5" />
          <span className="hidden sm:inline">Tampilan</span>
          <span className="text-muted-foreground inline-flex items-center gap-1">
            <Current className="size-3.5" /> <span className="hidden sm:inline">{name}</span>
          </span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72 space-y-4 p-3">
        <div role="group" aria-label="Bentuk tampilan" className="grid grid-cols-4 gap-1">
          {LAYOUTS.map((l) => {
            const [Icon, text] = LAYOUT[l];
            const on = view.layout === l;
            return (
              <button
                key={l}
                type="button"
                aria-pressed={on}
                onClick={() => onChange({ ...view, layout: l })}
                className={cn(
                  "focus-visible:ring-ring/50 flex flex-col items-center gap-1.5 rounded-md border py-2.5 text-xs outline-none focus-visible:ring-[3px]",
                  on ? "bg-accent font-medium" : "text-muted-foreground hover:text-foreground",
                )}
              >
                <Icon className="size-4" /> {text}
              </button>
            );
          })}
        </div>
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
