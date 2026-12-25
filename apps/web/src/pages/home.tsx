import { addDays, type Activity } from "@karsa/shared";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import { Plus } from "lucide-react";
import { CheckInCard } from "@/components/check-in";
import { DOT, EmptyState, ProgressBar, Skeleton, UserAvatar } from "@/components/common";
import { TaskRow } from "@/components/list-layout";
import { NewProjectDialog } from "@/components/new-project";
import { useNewTask } from "@/components/new-task";
import { PageHeader } from "@/components/shell";
import { Button } from "@/components/ui/button";
import { useTaskPanel } from "@/hooks/use-task-panel";
import { ago, longDate, today, weekdayName } from "@/lib/format";
import { can, isStaff, useActivities, useMe, useMyTasks, usePersonName, useProjects } from "@/lib/queries";

function greeting() {
  const hour = new Date().getHours();
  if (hour >= 4 && hour < 11) return "Selamat pagi";
  if (hour >= 11 && hour < 15) return "Selamat siang";
  return hour >= 15 && hour < 19 ? "Selamat sore" : "Selamat malam";
}

export function HomePage() {
  const me = useMe();
  const staff = isStaff(me);
  const newTask = useNewTask();
  const { data: projects } = useProjects();
  const hasProject = projects?.some((p) => !p.archived);
  return (
    <>
      <PageHeader title="Beranda">
        {can(me, "tasks.edit") && hasProject && (
          <Button size="sm" onClick={() => newTask()} title="Tugas baru (C)">
            <Plus /> Tugas baru
          </Button>
        )}
      </PageHeader>
      <div className="thin-scroll flex-1 overflow-y-auto">
        <div className="mx-auto max-w-6xl p-4 sm:p-6">
          <p className="text-muted-foreground text-[13px]">{longDate(today())}</p>
          <p className="text-xl font-semibold tracking-tight">
            {greeting()}, {me.name.split(" ")[0]}
          </p>
          <div className={cn("mt-5 grid items-start gap-6", staff && "lg:grid-cols-[1fr_21rem]")}>
            {staff && (
              <div className="lg:col-start-2 lg:row-start-1">
                <CheckInCard />
              </div>
            )}
            <div className="min-w-0 space-y-7 lg:col-start-1 lg:row-span-2 lg:row-start-1">
              {staff && <Upcoming />}
              <Projects />
            </div>
            {staff && (
              <div className="lg:col-start-2">
                <Recent />
              </div>
            )}
          </div>
        </div>
      </div>
    </>
  );
}

function Upcoming() {
  const { data } = useMyTasks();
  const panel = useTaskPanel();
  const now = today();
  const open = data?.filter((t) => !t.done);
  const next = open
    ?.filter((t) => t.dueDate)
    .sort((a, b) => a.dueDate!.localeCompare(b.dueDate!))
    .slice(0, 6);
  return (
    <section aria-label="Tugas terdekat">
      <ol className="grid grid-cols-7 gap-1 sm:gap-1.5">
        {Array.from({ length: 7 }, (_, i) => addDays(now, i)).map((day) => {
          const count = open?.filter((t) => t.dueDate === day).length ?? 0;
          return (
            <li key={day} className={cn("rounded-lg border px-1 py-2 text-center", day === now && "bg-accent")}>
              <span className="text-muted-foreground block text-[11px]">{day === now ? "Hari ini" : weekdayName(day)}</span>
              <span className="block text-base font-semibold tabular-nums">{Number(day.slice(8))}</span>
              <span className={cn("block text-[11px]", count ? "font-medium" : "text-muted-foreground")}>
                {count || "–"}
                {count > 0 && <span className="sr-only sm:not-sr-only"> tugas</span>}
              </span>
            </li>
          );
        })}
      </ol>
      <div className="mt-5 flex items-baseline justify-between">
        <h2 className="text-[13px] font-semibold">Tenggat terdekat</h2>
        <Link to="/tugas-saya" className="text-muted-foreground hover:text-foreground text-xs">
          Lihat semua
        </Link>
      </div>
      <div className="mt-2 overflow-hidden rounded-xl border [&>button:last-child]:border-b-0">
        {!next && <Skeleton className="m-3 h-20" />}
        {next?.map((t) => <TaskRow key={t.id} task={t} note={t.projectName} onOpen={panel.open} />)}
        {next?.length === 0 && (
          <p className="text-muted-foreground px-4 py-8 text-center text-[13px]">Tidak ada tugasmu yang punya tenggat.</p>
        )}
      </div>
    </section>
  );
}

function Projects() {
  const me = useMe();
  const { data } = useProjects();
  const shown = data?.filter((p) => !p.archived);
  return (
    <section>
      <h2 className="text-[13px] font-semibold">Proyek</h2>
      {!shown && <Skeleton className="mt-2 h-24" />}
      {shown?.length === 0 && (
        <div className="mt-2 rounded-xl border">
          <EmptyState
            title="Belum ada proyek"
            action={
              can(me, "projects.create") && (
                <NewProjectDialog>
                  <Button size="sm">
                    <Plus /> Buat proyek
                  </Button>
                </NewProjectDialog>
              )
            }
          >
            {can(me, "projects.create") ? "Buat proyek pertama untuk mulai membagi tugas." : "Proyekmu akan muncul di sini setelah dibagikan ke kamu."}
          </EmptyState>
        </div>
      )}
      <ul className="mt-2 grid gap-2 sm:grid-cols-2">
        {shown?.map((p) => (
          <li key={p.id}>
            <Link
              to="/proyek/$projectId"
              params={{ projectId: p.id }}
              className="hover:border-ring/50 focus-visible:ring-ring/50 block rounded-xl border p-4 outline-none focus-visible:ring-[3px]"
            >
              <span className="flex items-center gap-2">
                <span className={cn("size-2 rounded-full", DOT[p.color])} aria-hidden />
                <span className="truncate font-medium">{p.name}</span>
              </span>
              <span className="text-muted-foreground mt-3 mb-1.5 flex justify-between text-xs tabular-nums">
                <span>
                  {p.done} dari {p.total} selesai
                </span>
                <span>{p.total ? Math.round((p.done / p.total) * 100) : 0}%</span>
              </span>
              <ProgressBar done={p.done} total={p.total} />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Recent() {
  const { data } = useActivities();
  const nameOf = usePersonName();
  const { data: projects = [] } = useProjects();
  const panel = useTaskPanel();
  const line = (a: Activity) => (
    <>
      <span className="font-medium">{nameOf(a.userId)}</span> <span className="text-muted-foreground">{a.text}</span>
      <span className="block truncate">{a.taskTitle ?? projects.find((p) => p.id === a.projectId)?.name}</span>
    </>
  );
  return (
    <section>
      <h2 className="text-[13px] font-semibold">Aktivitas tim</h2>
      {data?.length === 0 && <p className="text-muted-foreground mt-2 text-[13px]">Belum ada aktivitas.</p>}
      <ul className="mt-2 space-y-0.5">
        {data?.map((a) => (
          <li key={a.id} className="-mx-2 flex gap-2.5 rounded-md px-2 py-1.5 text-[13px]">
            <UserAvatar id={a.userId} name={nameOf(a.userId)} className="mt-0.5" />
            <div className="min-w-0 flex-1">
              {a.taskId ? (
                <button type="button" onClick={() => panel.open(a.taskId!)} className="block w-full text-left hover:underline">
                  {line(a)}
                </button>
              ) : (
                <p>{line(a)}</p>
              )}
              <time dateTime={a.createdAt} className="text-muted-foreground text-xs">
                {ago(a.createdAt)}
              </time>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
