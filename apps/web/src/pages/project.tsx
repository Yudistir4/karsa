import { addDays, type Board } from "@karsa/shared";
import { Link, useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { cn } from "cn";
import {
  Archive,
  CalendarDays,
  ChartGantt,
  Columns3,
  List,
  Pin,
  Plus,
  Settings2,
  SlidersHorizontal,
  type LucideIcon,
} from "lucide-react";
import { startTransition, useEffect, useMemo, useState, ViewTransition } from "react";
import { BoardLayout } from "@/components/board-layout";
import { CalendarLayout } from "@/components/calendar-layout";
import { ShareButton } from "@/components/client-link";
import { DOT, EmptyState, LoadError, Skeleton } from "@/components/common";
import { Gantt } from "@/components/gantt";
import { HolidayHint } from "@/components/holiday-hint";
import { Fold } from "@/components/fold";
import { FamilyRows, FOLD_ROW, ListLayout } from "@/components/list-layout";
import { useNewTask } from "@/components/new-task";
import { filterChips, FilterChips, FilterMenu, NO_FILTER } from "@/components/task-filters";
import { PageHeader } from "@/components/shell";
import { ViewBar } from "@/components/view-bar";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { usePin } from "@/hooks/use-pin";
import { useReschedule } from "@/hooks/use-reschedule";
import { useStored } from "@/hooks/use-stored";
import { useTaskPanel } from "@/hooks/use-task-panel";
import { api } from "@/lib/api";
import { DEFAULT_VIEW, families, LAYOUTS, visibleTasks, type Layout, type SortBy, type ViewOptions } from "@/lib/board-view";
import { today } from "@/lib/format";
import { can, isStaff, TASK_KEYS, useAway, useBoard, useMe, usePeopleNames, useSend } from "@/lib/queries";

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
  const pin = usePin();
  const staff = isStaff(me);
  // Klien datang untuk membaca kemajuan, dan daftar lebih mudah dibaca daripada papan yang harus digeser.
  const [view, setView] = useStored<ViewOptions>(`karsa-tampilan-${projectId}`, staff ? DEFAULT_VIEW : { ...DEFAULT_VIEW, layout: "daftar" });
  // Dari Beranda bisa langsung ke tugas yang terlambat. Setelah dipakai, alamatnya dibersihkan supaya saringannya bisa dilepas.
  useEffect(() => {
    if (!tenggat) return;
    setView({ ...view, ...NO_FILTER, due: tenggat });
    void navigate({ to: ".", search: tab ? { tab } : {}, replace: true, viewTransition: false });
  }, [tenggat]); // eslint-disable-line react-hooks/exhaustive-deps
  const [query, setQuery] = useState("");
  const now = today();
  const project = board?.project;
  const canEdit = can(me, "tasks.edit") && project !== undefined && !project.archived;
  const backlog = tab === "backlog" && staff;
  // Di papan subtugas terlipat di kartu induknya, jadi tidak perlu disembunyikan.
  const inCards = view.layout === "papan" && !backlog;
  const tasks = useMemo(
    () => visibleTasks(board?.tasks ?? [], inCards ? { ...view, subtasks: true } : view, query, now),
    [board?.tasks, view, inCards, query, now],
  );
  if (error && !board)
    return (
      <>
        <PageHeader title="Proyek" />
        <LoadError error={error} retry={() => void refetch()} />
      </>
    );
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
        ownSearch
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
        {project && !project.archived && (
          <Button
            variant="ghost"
            size="icon-sm"
            aria-pressed={project.pinned}
            aria-label={project.pinned ? "Lepas sematan" : "Sematkan di atas"}
            title={project.pinned ? "Lepas sematan" : "Sematkan di urutan atas menu"}
            className={cn("max-sm:hidden", !project.pinned && "text-muted-foreground")}
            onClick={() => pin({ id: projectId, pinned: !project.pinned })}
          >
            <Pin className={cn(project.pinned && "fill-current")} />
          </Button>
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
        <div className="bg-muted flex flex-wrap items-center gap-x-3 gap-y-1 border-b px-4 py-1.5 text-[0.8125rem]">
          <p className="text-muted-foreground flex-1">Proyek ini diarsipkan, jadi isinya hanya bisa dilihat.</p>
          {project.canManage && <Unarchive projectId={projectId} />}
        </div>
      )}

      <ViewBar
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
        summary={board && `${shown.length - subtasks} tugas${subtasks ? ` · ${subtasks} subtugas` : ""}`}
        searchLabel="Cari di proyek ini"
        query={query}
        onQuery={setQuery}
      >
        <FilterMenu view={view} onChange={setView} />
        <DisplayMenu view={view} onChange={setView} subtasks={!inCards} />
      </ViewBar>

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
                    }}
                  >
                    Tampilkan semua tugas
                  </Button>
                }
              >
                Saringan atau pencariannya menyembunyikan semua tugas di sini.
              </EmptyState>
            ) : backlog ? (
              <Backlog board={board} tasks={inBacklog} canEdit={canEdit} onOpen={panel.open} />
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
    return <ListLayout board={board} tasks={tasks} canEdit={canEdit} onOpen={onOpen} />;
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

function Backlog({ board, tasks, canEdit, onOpen }: Omit<ContentProps, "view">) {
  const newTask = useNewTask();
  return (
    <div className="thin-scroll min-h-0 flex-1 overflow-y-auto">
      <Fold items={families(tasks)} limit={30} noun="tugas" appends className={FOLD_ROW}>
        {(shown) => <FamilyRows board={board} items={shown} onOpen={onOpen} />}
      </Fold>
      {!tasks.length && (
        <EmptyState
          title="Backlog kosong"
          action={
            canEdit && (
              <Button variant="outline" size="sm" onClick={() => newTask({ projectId: board.project.id, columnId: null })}>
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

const LAYOUT: Record<Layout | "backlog", [LucideIcon, string]> = {
  papan: [Columns3, "Papan"],
  daftar: [List, "Daftar"],
  kalender: [CalendarDays, "Kalender"],
  gantt: [ChartGantt, "Gantt"],
  backlog: [Archive, "Backlog"],
};
const SORTS: Record<SortBy, string> = { manual: "Urutan manual", priority: "Prioritas", due: "Tenggat", title: "Judul" };

function DisplayMenu({ view, onChange, subtasks }: { view: ViewOptions; onChange: (view: ViewOptions) => void; subtasks: boolean }) {
  const name = subtasks ? "Urutan dan subtugas" : "Urutan";
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon-sm" className="text-muted-foreground" aria-label={name} title={name}>
          <SlidersHorizontal />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72 space-y-4 p-3">
        {subtasks && (
          <div className="flex items-center justify-between">
            <Label htmlFor="subtugas" className="text-[0.8125rem] font-normal">
              Tampilkan subtugas
            </Label>
            <Switch id="subtugas" checked={view.subtasks} onCheckedChange={(shown) => onChange({ ...view, subtasks: shown })} />
          </div>
        )}
        <div className="flex items-center justify-between gap-3">
          <Label htmlFor="urutan" className="text-[0.8125rem] font-normal">
            Urutkan
          </Label>
          <Select value={view.sort} onValueChange={(sort) => onChange({ ...view, sort: sort as SortBy })}>
            <SelectTrigger id="urutan" size="sm" className="w-40 text-[0.8125rem]">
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
