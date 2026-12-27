import { addDays, type PublicTimeline } from "@karsa/shared";
import { useParams } from "@tanstack/react-router";
import { cn } from "cn";
import { Moon, Sun } from "lucide-react";
import { useEffect } from "react";
import { ColumnGlyph, DOT, EmptyState, ProgressBar, Skeleton } from "@/components/common";
import { Fold } from "@/components/fold";
import { Gantt } from "@/components/gantt";
import { Button } from "@/components/ui/button";
import { dateRange, longDate } from "@/lib/format";
import { PAST_LIMIT, pastTasks } from "@/lib/gantt";
import { usePublicTimeline } from "@/lib/queries";
import { useTheme } from "@/lib/theme";

/** Halaman untuk klien. Dibuka tanpa login, dan hanya memuat yang memang boleh mereka lihat. */
export function PublicTimelinePage() {
  const { token } = useParams({ from: "/t/$token" });
  const { data, error } = usePublicTimeline(token);
  const { dark, toggle } = useTheme();
  useEffect(() => {
    if (data) document.title = `${data.projectName} · ${data.workspaceName}`;
  }, [data]);

  if (error && !data)
    return <EmptyState title="Link ini tidak bisa dibuka">{error.message} Minta link terbaru ke tim yang mengerjakan proyekmu.</EmptyState>;
  if (!data)
    return (
      <div className="mx-auto max-w-6xl space-y-4 p-6">
        <Skeleton className="h-8 w-60" />
        <Skeleton className="h-96" />
      </div>
    );
  const past = pastTasks(data.tasks, data.today).size;
  // Tinggi Gantt mengikuti isinya. Tugas lama yang dilipat hanya satu baris.
  const rows = data.tasks.length - (past > PAST_LIMIT ? past - 1 : 0);
  return (
    <main className="bg-background min-h-full">
      <div className="mx-auto max-w-6xl p-4 sm:p-8">
        <header className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <p className="text-muted-foreground text-[0.8125rem]">{data.workspaceName}</p>
            <h1 className="mt-1 flex items-center gap-2.5 text-2xl font-semibold text-balance wrap-anywhere">
              <span className={cn("size-2.5 shrink-0 rounded-full", DOT[data.color])} aria-hidden />
              {data.projectName}
            </h1>
            {data.description && (
              <p className="text-muted-foreground mt-2 max-w-prose text-sm text-pretty wrap-anywhere whitespace-pre-wrap">{data.description}</p>
            )}
          </div>
          <Button variant="ghost" size="icon-sm" aria-label={dark ? "Pakai mode terang" : "Pakai mode gelap"} onClick={toggle}>
            {dark ? <Sun /> : <Moon />}
          </Button>
        </header>

        <div className="mt-6 max-w-md">
          <div className="mb-2 flex items-baseline justify-between text-[0.8125rem]">
            <span>
              <span className="font-semibold tabular-nums">{data.total ? Math.round((data.done / data.total) * 100) : 0}%</span> selesai
            </span>
            <span className="text-muted-foreground tabular-nums">
              {data.done} dari {data.total} tugas
            </span>
          </div>
          <ProgressBar done={data.done} total={data.total} />
        </div>
        <Summary data={data} />

        <div className="flex flex-col gap-8 pt-8">
          <section
            aria-label="Garis waktu"
            className="flex max-h-[75dvh] flex-col overflow-hidden rounded-xl border max-sm:order-last"
            style={{ height: `${rows * 2.5 + 9}rem` }}
          >
            <Gantt tasks={data.tasks} columns={data.columns} calendar={data.calendar} today={data.today} />
          </section>

          <div className="grid items-start gap-6 sm:grid-cols-2 lg:grid-cols-4">
            {data.columns.map((c) => {
              const items = data.tasks.filter((t) => t.columnId === c.id);
              return (
                <section key={c.id}>
                  <h2 className="flex items-center gap-2 border-b pb-2 text-[0.8125rem] font-semibold">
                    <ColumnGlyph icon={c.icon} /> {c.name}
                    <span className="text-muted-foreground font-normal tabular-nums">{items.length}</span>
                  </h2>
                  <Fold items={items} limit={5} noun="tugas" className="mt-1 -ml-2">
                    {(shown) => (
                      <ul className="mt-2 space-y-2">
                        {shown.map((t) => (
                          <li key={t.id} className="text-sm sm:text-[0.8125rem]">
                            <p className="text-pretty wrap-anywhere">{t.title}</p>
                            {(t.startDate ?? t.dueDate) && (
                              <p className="text-muted-foreground text-[0.8125rem] sm:text-xs">
                                {dateRange((t.startDate ?? t.dueDate)!, (t.dueDate ?? t.startDate)!)}
                                {isLate(t, data.today) && <span className="text-destructive"> · lewat tenggat</span>}
                              </p>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                  </Fold>
                </section>
              );
            })}
          </div>
        </div>
        <footer className="text-muted-foreground mt-10 border-t pt-4 text-xs">Data per {longDate(data.today)}, diperbarui otomatis.</footer>
      </div>
    </main>
  );
}

type Task = PublicTimeline["tasks"][number];
const isLate = (t: Task, today: string) => !t.done && t.dueDate !== null && t.dueDate < today;

/** Yang ditanyakan klien lebih dulu: kapan selesai, ada yang terlambat tidak, dan sekarang sedang mengerjakan apa. */
function Summary({ data }: { data: PublicTimeline }) {
  const { tasks, today } = data;
  const last = tasks.reduce<string | null>((max, t) => (t.dueDate && (!max || t.dueDate > max) ? t.dueDate : max), null);
  const late = tasks.filter((t) => isLate(t, today)).length;
  const weekEnd = addDays(today, 6);
  const running = tasks.filter((t) => !t.done && (t.startDate ?? t.dueDate ?? "9") <= weekEnd && (t.dueDate ?? t.startDate ?? "0") >= today);
  if (!tasks.length) return null;
  const facts: [string, string, string?][] = [
    ["Target selesai", last ? longDate(last) : "Belum dijadwalkan"],
    ["Lewat tenggat", late ? `${late} tugas` : "Tidak ada", late ? "text-destructive" : undefined],
    [
      "7 hari ke depan",
      running.length ? running.slice(0, 3).map((t) => t.title).join(", ") + (running.length > 3 ? `, dan ${running.length - 3} lainnya` : "") : "Tidak ada yang dijadwalkan",
    ],
  ];
  return (
    <dl className="mt-6 grid gap-x-8 gap-y-4 sm:grid-cols-[auto_auto_1fr]">
      {facts.map(([name, value, tone]) => (
        <div key={name} className="min-w-0">
          <dt className="text-muted-foreground text-xs">{name}</dt>
          <dd className={cn("mt-0.5 text-sm font-medium text-pretty wrap-anywhere", tone)}>{value}</dd>
        </div>
      ))}
    </dl>
  );
}
