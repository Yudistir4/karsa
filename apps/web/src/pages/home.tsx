import { addDays, localTime, mergeActivities, type Activity } from "@karsa/shared";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import { Plus } from "lucide-react";
import { CheckInCard } from "@/components/check-in";
import { DOT, EmptyState, ProgressBar, Skeleton, UserAvatar } from "@/components/common";
import { Fold } from "@/components/fold";
import { TaskRow } from "@/components/list-layout";
import { NewProjectDialog } from "@/components/new-project";
import { useNewTask } from "@/components/new-task";
import { PageHeader } from "@/components/shell";
import { Button } from "@/components/ui/button";
import { useNow } from "@/hooks/use-now";
import { useTaskPanel } from "@/hooks/use-task-panel";
import { ago, dayMonth, STATUS_LABEL, TIME_ZONE, today } from "@/lib/format";
import { can, isStaff, useActivities, useAway, useBlocks, useHolidays, useMe, useMyTasks, usePersonName, useProjects } from "@/lib/queries";

export function HomePage() {
  const me = useMe();
  const staff = isStaff(me);
  const newTask = useNewTask();
  const { data: projects } = useProjects();
  const hasProject = projects?.some((p) => !p.archived);
  return (
    <>
      <PageHeader title={dayMonth(today())}>
        {can(me, "tasks.edit") && hasProject && (
          <Button size="sm" onClick={() => newTask()} title="Tugas baru (C)">
            <Plus /> Tugas baru
          </Button>
        )}
      </PageHeader>
      <div className="thin-scroll flex-1 overflow-y-auto">
        <div className="mx-auto max-w-6xl p-4 sm:p-6">
          <div className={cn("grid items-start gap-6", staff && "lg:grid-cols-[1fr_21rem]")}>
            {staff && (
              <div className="min-w-0 lg:col-start-2 lg:row-start-1">
                <CheckInCard />
                <AwayToday />
              </div>
            )}
            <div className="min-w-0 space-y-8 lg:col-start-1 lg:row-span-2 lg:row-start-1">
              {staff && <TodayPlan />}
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

/** Siapa yang tidak bisa diharapkan hari ini, sebelum orang menunggu jawabannya. */
function AwayToday() {
  const now = today();
  const nameOf = usePersonName();
  const away = useAway(now, now).data?.filter((a) => !a.pending) ?? [];
  const holiday = useHolidays().data?.find((h) => h.date === now)?.name;
  if (holiday) return <p className="text-muted-foreground mt-3 px-1 text-[0.8125rem]">Hari ini libur: {holiday}</p>;
  if (!away.length) return null;
  return (
    <p className="text-muted-foreground mt-3 px-1 text-[0.8125rem] text-pretty">
      Tidak masuk hari ini: <span className="text-foreground">{away.map((a) => `${nameOf(a.userId)} (${STATUS_LABEL[a.type].toLowerCase()})`).join(", ")}</span>
    </p>
  );
}

/** Hari ini mengerjakan apa, dari jam berapa sampai jam berapa. */
function TodayPlan() {
  const me = useMe();
  const now = today();
  const panel = useTaskPanel();
  const time = localTime(useNow(), TIME_ZONE);
  const { data } = useBlocks(now, now);
  const mine = data?.filter((b) => b.userId === me.id && b.task);
  return (
    <section>
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-[0.9375rem] font-semibold">Jadwal hari ini</h2>
        <Link to="/jadwal" className="text-muted-foreground hover:text-foreground tap-area text-xs">
          Atur jadwal
        </Link>
      </div>
      {!mine && <Skeleton className="mt-3 h-12 rounded-xl" />}
      {mine?.length === 0 && <p className="text-muted-foreground mt-0.5 text-[0.8125rem]">Belum ada jam yang diatur untuk hari ini</p>}
      {mine && mine.length > 0 && (
        <Fold items={mine} limit={8} noun="jadwal" className="mt-1 -ml-2">
          {(shown) => (
            <ol className="mt-3 divide-y overflow-hidden rounded-xl border">
              {shown.map((b) => {
                const [task, live, past] = [b.task!, b.start <= time && time < b.end, b.end <= time];
                return (
                  <li key={b.id}>
                    <button
                      type="button"
                      data-tugas={task.id}
                      onClick={() => panel.open(task.id)}
                      aria-current={live ? "time" : undefined}
                      className={cn("hover:bg-accent/60 focus-visible:bg-accent flex w-full items-center gap-3 px-4 py-2.5 text-left text-[0.8125rem] outline-none", live && "bg-brand/8")}
                    >
                      <span className={cn("w-24 shrink-0 tabular-nums", live ? "text-brand font-medium" : "text-muted-foreground")}>
                        {b.start}–{b.end}
                      </span>
                      <span className={cn("size-2 shrink-0 rounded-full", DOT[task.projectColor])} aria-hidden />
                      <span className={cn("min-w-0 flex-1 truncate font-medium", past && "text-muted-foreground", task.done && "text-muted-foreground line-through")}>{task.title}</span>
                      {live ? <span className="text-brand shrink-0 text-xs">Sekarang</span> : <span className="text-muted-foreground shrink-0 text-xs max-sm:hidden">{task.projectName}</span>}
                    </button>
                  </li>
                );
              })}
            </ol>
          )}
        </Fold>
      )}
    </section>
  );
}

function Upcoming() {
  const { data } = useMyTasks();
  const panel = useTaskPanel();
  const open = data?.filter((t) => !t.done);
  const next = open
    ?.filter((t) => t.dueDate)
    .sort((a, b) => a.dueDate!.localeCompare(b.dueDate!))
    .slice(0, 6);
  return (
    <section>
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-[0.9375rem] font-semibold">Tenggatmu</h2>
        <Link to="/tugas-saya" className="text-muted-foreground hover:text-foreground tap-area text-xs">
          Lihat semua
        </Link>
      </div>
      {open && <p className="text-muted-foreground mt-0.5 text-[0.8125rem]">{urgency(open)}</p>}
      {!next && <Skeleton className="mt-3 h-20 rounded-xl" />}
      {next && next.length > 0 && (
        <div className="mt-3 overflow-hidden rounded-xl border [&>:last-child>button]:border-b-0">
          {next.map((t) => (
            <TaskRow key={t.id} task={t} note={t.projectName} onOpen={panel.open} />
          ))}
        </div>
      )}
    </section>
  );
}

/** Seberapa mendesak tugasku, dalam satu kalimat. */
function urgency(open: { dueDate: string | null }[]): string {
  const now = today();
  const count = (from: string, to: string) => open.filter((t) => t.dueDate && t.dueDate >= from && t.dueDate <= to).length;
  const late = count("", addDays(now, -1));
  const due = count(now, now);
  const soon = count(addDays(now, 1), addDays(now, 7));
  const parts = [late && `${late} tugas lewat tenggat`, due && `${due} jatuh tempo hari ini`, soon && `${soon} dalam 7 hari ke depan`];
  return parts.filter(Boolean).join(", ") || "Tidak ada yang jatuh tempo dalam 7 hari ke depan";
}

function Projects() {
  const me = useMe();
  const { data } = useProjects();
  const shown = data?.filter((p) => !p.archived);
  return (
    <section>
      <h2 className="text-[0.9375rem] font-semibold">Proyek</h2>
      {!shown && <Skeleton className="mt-3 h-24 rounded-xl" />}
      {shown?.length === 0 && (
        <div className="mt-3 rounded-xl border">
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
      {shown && shown.length > 0 && (
        <Fold items={shown} limit={6} noun="proyek" appends className="mt-1 -ml-2">
          {(some) => (
            <ul className="mt-3 divide-y overflow-hidden rounded-xl border">
              {some.map((p) => (
                <li key={p.id}>
                  <div data-proyek={p.id} className="hover:bg-accent/60 has-[a:focus-visible]:bg-accent relative flex min-h-12 flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 sm:py-2">
                    <span className={cn("size-2 shrink-0 rounded-full", DOT[p.color])} aria-hidden />
                    <Link
                      to="/proyek/$projectId"
                      params={{ projectId: p.id }}
                      className="min-w-0 flex-1 truncate text-sm font-medium outline-none after:absolute after:inset-0 sm:text-[0.8125rem]"
                    >
                      {p.name}
                    </Link>
                    <ProgressBar done={p.done} total={p.total} className="order-last basis-full max-sm:h-1 sm:order-none sm:basis-40" />
                    {p.late > 0 && (
                      <Link
                        to="/proyek/$projectId"
                        params={{ projectId: p.id }}
                        search={{ tenggat: "late" }}
                        className="text-destructive tap-area relative z-1 shrink-0 text-xs underline-offset-4 hover:underline focus-visible:underline"
                      >
                        {p.late} <span className="sm:hidden">telat</span>
                        <span className="max-sm:hidden">lewat tenggat</span>
                      </Link>
                    )}
                    <span className="text-muted-foreground shrink-0 text-right text-xs sm:w-17">
                      {p.done} dari {p.total}
                      <span className="sm:sr-only"> selesai</span>
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Fold>
      )}
    </section>
  );
}

function Recent() {
  const { data } = useActivities();
  const nameOf = usePersonName();
  const { data: projects = [] } = useProjects();
  const panel = useTaskPanel();
  // Satu orang yang sibuk di satu tugas cukup satu baris, supaya kabar anggota lain tidak tenggelam.
  const groups = mergeActivities(data ?? [], (a) => `${a.userId}|${a.taskId ?? a.id}`).slice(0, 20);
  const line = (a: Activity) => (
    <>
      <span className="font-medium">{nameOf(a.userId)}</span> <span className="text-muted-foreground">{a.text}</span>
      <span className="line-clamp-2">{a.taskTitle ?? projects.find((p) => p.id === a.projectId)?.name}</span>
    </>
  );
  return (
    <section>
      <h2 className="text-[0.9375rem] font-semibold">Aktivitas tim</h2>
      {data?.length === 0 && <p className="text-muted-foreground mt-2 text-[0.8125rem]">Belum ada aktivitas.</p>}
      <Fold items={groups} limit={6} noun="aktivitas lama" className="mt-1 -ml-2">
        {(shown) => (
          <ul className="mt-2 space-y-0.5">
            {shown.map(([a, ...earlier]) => a && (
              <li key={a.id} className="-mx-2 flex gap-2.5 rounded-md px-2 py-1.5 text-[0.8125rem]">
                <UserAvatar id={a.userId} name={nameOf(a.userId)} className="mt-0.5" />
                <div className="min-w-0 flex-1">
                  {a.taskId ? (
                    <button type="button" data-tugas={a.taskId} onClick={() => panel.open(a.taskId!)} className="block w-full text-left hover:underline">
                      {line(a)}
                    </button>
                  ) : (
                    <p>{line(a)}</p>
                  )}
                  <p className="text-muted-foreground text-xs">
                    <time dateTime={a.createdAt}>{ago(a.createdAt)}</time>
                    {earlier.length > 0 && ` · dan ${earlier.length} perubahan lain`}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Fold>
    </section>
  );
}
