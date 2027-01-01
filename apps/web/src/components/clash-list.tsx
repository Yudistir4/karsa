import { diffDays, formatDuration, hoursOverlap, takeTurns, type MyTask, type Overlap } from "@karsa/shared";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import { CalendarDays, Clock } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import type { Clashes } from "@/hooks/use-clashes";
import { useReschedule, useRescheduleAll } from "@/hooks/use-reschedule";
import { dateRange, shortDate } from "@/lib/format";
import { afterBlocker, crowdedSpans, daysIn, span, toDates } from "@/lib/gantt";
import { usePersonName } from "@/lib/queries";
import { DOT, EmptyState, UserAvatar } from "./common";
import { Fold } from "./fold";
import { RangePicker } from "./pickers";

interface Props {
  clashes: Clashes;
  /** Hanya yang menyangkut tugas ini yang tampil. */
  shown: Set<string>;
  /** Orang yang sedang disaring. Kosong = semua. */
  people: string[];
  canEdit: boolean;
  onOpen: (id: string) => void;
}

/** Yang menyangkut tugas atau orang yang sedang disaring. */
export function visibleClashes(clashes: Clashes, shown: Set<string>, people: string[]): Pick<Clashes, "overlaps" | "away" | "order"> {
  const mine = (userId: string) => !people.length || people.includes(userId);
  return {
    overlaps: clashes.overlaps.filter((o) => mine(o.userId) && o.taskIds.some((id) => shown.has(id))),
    away: clashes.away.filter((a) => mine(a.userId) && shown.has(a.taskId)),
    order: clashes.order.filter((o) => shown.has(o.task.id)),
  };
}
export const countClashes = (c: Pick<Clashes, "overlaps" | "away" | "order">) => c.overlaps.length + c.away.length + c.order.length;

export function ClashList({ clashes, shown, people, canEdit, onOpen }: Props) {
  const { overlaps, away, order } = visibleClashes(clashes, shown, people);
  const nameOf = usePersonName();
  const reschedule = useReschedule();
  const { byId, workdays } = clashes;
  const sameHour = overlaps.filter((o) => o.reason === "jam");
  const tooMuch = overlaps.filter((o) => o.reason === "beban");
  if (!overlaps.length && !away.length && !order.length)
    return (
      <EmptyState title="Tidak ada yang bentrok">
        Diperiksa mulai hari ini: sesi di jam yang sama, pekerjaan lebih dari 8 jam sehari, cuti, dan tugas yang mulai sebelum yang ditunggunya selesai.
      </EmptyState>
    );
  return (
    <div className="thin-scroll min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto max-w-4xl space-y-8 p-4 sm:p-6">
        {sameHour.length > 0 && (
          <Section title="Dua sesi di jam yang sama">
            <Fold items={sameHour} limit={8} noun="bentrok lain" className="-ml-2">
              {(some) => some.map((o) => <SameHourCard key={`${o.userId}-${o.start}`} overlap={o} clashes={clashes} onOpen={onOpen} />)}
            </Fold>
          </Section>
        )}
        {tooMuch.length > 0 && (
          <Section title="Lebih dari 8 jam sehari">
            <Fold items={tooMuch} limit={8} noun="bentrok lain" className="-ml-2">
              {(some) => some.map((o) => <OverlapCard key={`${o.userId}-${o.start}`} overlap={o} clashes={clashes} canEdit={canEdit} onOpen={onOpen} />)}
            </Fold>
          </Section>
        )}
        {away.length > 0 && (
          <Section title="Jatuh saat orangnya tidak masuk">
            <Fold items={away} limit={8} noun="bentrok lain" className="-ml-2">
              {(some) =>
                some.map(({ taskId, userId, away: gone }) => {
                  const task = byId.get(taskId)!;
                  return (
                    <Card key={`${taskId}-${userId}-${gone.start}`}>
                      <TaskLine task={task} clashes={clashes} canEdit={canEdit} onOpen={onOpen} />
                      <p className="text-muted-foreground px-4 pb-3 text-[0.8125rem]">
                        {nameOf(userId)} tidak masuk {dateRange(gone.start, gone.end)}
                      </p>
                    </Card>
                  );
                })
              }
            </Fold>
          </Section>
        )}
        {order.length > 0 && (
          <Section title="Mulai sebelum yang ditunggunya selesai">
            <Fold items={order} limit={8} noun="bentrok lain" className="-ml-2">
              {(some) =>
                some.map(({ task, blocker, end }) => {
                  const next = afterBlocker(span(task)!, end, workdays);
                  return (
                    <Card key={task.id}>
                      <TaskLine task={task} clashes={clashes} canEdit={canEdit} onOpen={onOpen} />
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 pb-3 text-[0.8125rem]">
                        <p className="text-muted-foreground min-w-0 flex-1 basis-56 text-pretty">
                          Menunggu{" "}
                          <button type="button" className="text-foreground hover:underline" onClick={() => onOpen(blocker.id)}>
                            {blocker.title}
                          </button>
                          , yang baru selesai {shortDate(end)}
                        </p>
                        {canEdit && (
                          <Button variant="outline" size="sm" onClick={() => reschedule(task, toDates(task, "move", next))}>
                            Geser ke {dateRange(next.start, next.end)}
                          </Button>
                        )}
                      </div>
                    </Card>
                  );
                })
              }
            </Fold>
          </Section>
        )}
      </div>
    </div>
  );
}

const Section = ({ title, children }: { title: string; children: ReactNode }) => (
  <section>
    <h2 className="text-[0.9375rem] font-semibold">{title}</h2>
    <div className="mt-3 space-y-3">{children}</div>
  </section>
);
const Card = ({ children }: { children: ReactNode }) => <article className="overflow-hidden rounded-xl border">{children}</article>;

interface TaskLineProps {
  task: MyTask;
  clashes: Clashes;
  canEdit: boolean;
  onOpen: (id: string) => void;
}
const TaskName = ({ task, onOpen, children }: Pick<TaskLineProps, "task" | "onOpen"> & { children: ReactNode }) => (
  <div className="flex items-center gap-2 py-2 pr-2 pl-4">
    <span className={cn("size-2 shrink-0 rounded-full", DOT[task.projectColor])} aria-hidden />
    <button type="button" onClick={() => onOpen(task.id)} className="min-w-0 flex-1 text-left">
      <span className="block text-[0.8125rem] font-medium break-words hover:underline sm:truncate">{task.title}</span>
      <span className="text-muted-foreground block truncate text-xs">{task.projectName}</span>
    </button>
    {children}
  </div>
);
function TaskLine({ task, clashes, canEdit, onOpen }: TaskLineProps) {
  const reschedule = useReschedule();
  const now = span(task);
  return (
    <TaskName task={task} onOpen={onOpen}>
      <Dates task={task}>
        {canEdit ? (
          <RangePicker workdays={clashes.workdays} onChange={(next) => reschedule(task, toDates(task, "new", next))}>
            <Button variant="ghost" size="sm" className="shrink-0 px-2 text-xs font-normal tabular-nums has-[>svg]:px-2" aria-label={`Ubah jadwal ${task.title}`}>
              <CalendarDays className="text-muted-foreground" /> {now && dateRange(now.start, now.end)}
            </Button>
          </RangePicker>
        ) : (
          <span className="text-muted-foreground shrink-0 px-2 text-xs tabular-nums">{now && dateRange(now.start, now.end)}</span>
        )}
      </Dates>
    </TaskName>
  );
}
/** Tugas yang hanya punya jam bisa saja belum bertanggal. */
const Dates = ({ task, children }: { task: MyTask; children: ReactNode }) => (span(task) ? children : <span className="text-muted-foreground shrink-0 px-2 text-xs">Belum bertanggal</span>);

function CardHeader({ overlap, children }: { overlap: Overlap; children: ReactNode }) {
  const name = usePersonName()(overlap.userId);
  return (
    <header className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b px-4 py-2.5 text-[0.8125rem]">
      <UserAvatar id={overlap.userId} name={name} className="size-5 text-[0.5625rem]" />
      <span className="font-medium">{name}</span>
      <span className="text-destructive">{children}</span>
    </header>
  );
}
const SetHours = ({ overlap }: { overlap: Overlap }) => (
  <Button asChild variant="ghost" size="sm">
    <Link to="/jadwal" search={{ tanggal: overlap.start, orang: overlap.userId }}>
      <Clock /> Atur jamnya
    </Link>
  </Button>
);

/** Yang perlu dilihat di sini jam sesinya, bukan tanggal tugasnya. */
function SameHourCard({ overlap, clashes, onOpen }: { overlap: Overlap; clashes: Clashes; onOpen: (id: string) => void }) {
  // Sesi tugas yang sudah selesai tidak ikut.
  const days = new Map(overlap.days.map((d) => [d.date, d.taskIds]));
  const mine = clashes.hours.filter((h) => h.userId === overlap.userId && days.get(h.date)?.includes(h.taskId));
  const sessions = mine
    .filter((a) => mine.some((b) => b !== a && b.date === a.date && hoursOverlap(a, b)))
    .sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start));
  return (
    <Card>
      <CardHeader overlap={overlap}>{dateRange(overlap.start, overlap.end)}</CardHeader>
      <ul className="divide-y">
        {sessions.map((s) => (
          <li key={`${s.taskId}-${s.date}-${s.start}`}>
            <TaskName task={clashes.byId.get(s.taskId)!} onOpen={onOpen}>
              <span className="shrink-0 px-2 text-xs tabular-nums">
                {days.size > 1 && `${shortDate(s.date)}, `}
                {s.start}–{s.end}
              </span>
            </TaskName>
          </li>
        ))}
      </ul>
      <footer className="bg-muted/50 flex justify-end border-t px-4 py-2.5">
        <SetHours overlap={overlap} />
      </footer>
    </Card>
  );
}

/** Yang tidak muat sehari: siapa, kapan, tugas apa saja di garis waktu kecil, dan usul supaya bergantian. */
function OverlapCard({ overlap, clashes, canEdit, onOpen }: Omit<TaskLineProps, "task"> & { overlap: Overlap }) {
  const move = useRescheduleAll();
  const { byId, workdays } = clashes;
  const tasks = overlap.taskIds.map((id) => byId.get(id)!).sort((a, b) => (span(a)?.start ?? "").localeCompare(span(b)?.start ?? ""));
  const spans = tasks.flatMap((t) => span(t) ?? []);
  // Tugas yang sudah lama berjalan tidak perlu digambar dari awalnya; yang penting sekitar hari yang bentrok.
  const first = spans.reduce((min, s) => (s.start < min ? s.start : min), overlap.start);
  const last = spans.reduce((max, s) => (s.end > max ? s.end : max), overlap.end);
  const total = daysIn({ start: first, end: last });
  const at = (date: string) => (diffDays(first, date) / total) * 100;
  const wide = (s: { start: string; end: string }) => (daysIn(s) / total) * 100;
  const turns = takeTurns(tasks, workdays);
  return (
    <Card>
      <CardHeader overlap={overlap}>
        {overlap.start !== overlap.end && "Sampai "}
        {formatDuration(overlap.minutes)} sehari, {dateRange(overlap.start, overlap.end)}
      </CardHeader>
      <ul className="divide-y">
        {tasks.map((task) => {
          const now = span(task);
          return (
            <li key={task.id}>
              <TaskLine task={task} clashes={clashes} canEdit={canEdit} onOpen={onOpen} />
              {now && total > 1 && (
                <div aria-hidden className="bg-muted relative mx-4 mb-3 h-2 overflow-hidden rounded-full">
                  <span className="bg-info/45 absolute inset-y-0 rounded-full" style={{ left: `${at(now.start)}%`, width: `${wide(now)}%` }} />
                  {crowdedSpans(task.id, [overlap]).map((s) => (
                    <span key={s.start} className="bg-destructive absolute inset-y-0" style={{ left: `${at(s.start)}%`, width: `${wide(s)}%` }} />
                  ))}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <footer className="bg-muted/50 flex flex-wrap items-center gap-x-3 gap-y-2 border-t px-4 py-2.5 text-[0.8125rem]">
        {turns.length > 0 && (
          <p className="text-muted-foreground min-w-0 flex-1 basis-64 text-pretty">
            Kalau bergantian:{" "}
            {turns.map(({ task, span: next }, i) => (
              <span key={task.id}>
                {i > 0 && ", "}
                <span className="text-foreground">{task.title}</span> jadi {dateRange(next.start, next.end)}
              </span>
            ))}
          </p>
        )}
        <div className="ml-auto flex flex-wrap gap-2">
          <SetHours overlap={overlap} />
          {canEdit && turns.length > 0 && (
            <Button variant="outline" size="sm" onClick={() => move(turns.map(({ task, span: next }) => ({ task, dates: toDates(task, "move", next) })))}>
              Kerjakan bergantian
            </Button>
          )}
        </div>
      </footer>
    </Card>
  );
}
