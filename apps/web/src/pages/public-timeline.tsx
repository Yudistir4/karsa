import { useParams } from "@tanstack/react-router";
import { cn } from "cn";
import { Moon, Sun } from "lucide-react";
import { useEffect } from "react";
import { ColumnGlyph, DOT, EmptyState, ProgressBar, Skeleton } from "@/components/common";
import { Gantt } from "@/components/gantt";
import { Button } from "@/components/ui/button";
import { dateRange, longDate } from "@/lib/format";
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
  return (
    <main className="bg-background min-h-full">
      <div className="mx-auto max-w-6xl p-4 sm:p-8">
        <header className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <p className="text-muted-foreground text-[13px]">{data.workspaceName}</p>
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
          <div className="mb-2 flex items-baseline justify-between text-[13px]">
            <span>
              <span className="font-semibold tabular-nums">{data.total ? Math.round((data.done / data.total) * 100) : 0}%</span> selesai
            </span>
            <span className="text-muted-foreground tabular-nums">
              {data.done} dari {data.total} tugas
            </span>
          </div>
          <ProgressBar done={data.done} total={data.total} />
        </div>

        <section aria-label="Garis waktu" className="mt-8 flex max-h-[75dvh] flex-col overflow-hidden rounded-xl border">
          <Gantt tasks={data.tasks} today={data.today} />
        </section>

        <div className="mt-8 grid items-start gap-6 sm:grid-cols-2 lg:grid-cols-4">
          {data.columns.map((c) => {
            const items = data.tasks.filter((t) => t.columnId === c.id);
            return (
              <section key={c.id}>
                <h2 className="flex items-center gap-2 border-b pb-2 text-[13px] font-semibold">
                  <ColumnGlyph icon={c.icon} /> {c.name}
                  <span className="text-muted-foreground font-normal tabular-nums">{items.length}</span>
                </h2>
                <ul className="mt-2 space-y-2">
                  {items.map((t) => (
                    <li key={t.id} className="text-[13px]">
                      <p className="text-pretty wrap-anywhere">{t.title}</p>
                      {(t.startDate ?? t.dueDate) && (
                        <p className="text-muted-foreground text-xs">{dateRange((t.startDate ?? t.dueDate)!, (t.dueDate ?? t.startDate)!)}</p>
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
        <footer className="text-muted-foreground mt-10 border-t pt-4 text-xs">Data per {longDate(data.today)}, diperbarui otomatis.</footer>
      </div>
    </main>
  );
}
