import { addDays, diffDays, weekday } from "@karsa/shared";
import { cn } from "cn";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { Button } from "@/components/ui/button";
import { dragSpan, ganttRange, span } from "@/lib/board-view";
import { dateRange, longDate, monthName } from "@/lib/format";
import { EmptyState } from "./common";
import { Segmented } from "./form";

export interface GanttTask {
  id: string;
  title: string;
  code?: string;
  startDate: string | null;
  dueDate: string | null;
  done: boolean;
}

const ZOOMS = { hari: 36, minggu: 16, bulan: 6 } as const;
type Zoom = keyof typeof ZOOMS;
const ZOOM_LABEL: Record<Zoom, string> = { hari: "Hari", minggu: "Minggu", bulan: "Bulan" };
const ROW = 40;

type Part = "move" | "start" | "end";
interface Drag {
  id: string;
  part: Part;
  originX: number;
  original: { start: string; end: string };
  days: number;
}

interface Props {
  tasks: GanttTask[];
  today: string;
  onOpen?: (id: string) => void;
  /** Kalau diisi, balok bisa digeser dan ditarik ujungnya. */
  onChange?: (id: string, dates: { startDate: string; dueDate: string }) => void;
}

export function Gantt({ tasks, today, onOpen, onChange }: Props) {
  const [zoom, setZoom] = useState<Zoom>(() => (window.innerWidth < 640 ? "minggu" : "hari"));
  const [drag, setDrag] = useState<Drag | null>(null);
  const [width, setWidth] = useState(0);
  const scroller = useRef<HTMLDivElement>(null);
  const moved = useRef(false);
  const cell = ZOOMS[zoom];

  const dated = useMemo(
    () =>
      tasks
        .map((task) => ({ task, span: span(task) }))
        .filter((r): r is { task: GanttTask; span: { start: string; end: string } } => r.span !== null)
        .sort((a, b) => a.span.start.localeCompare(b.span.start) || a.span.end.localeCompare(b.span.end)),
    [tasks],
  );
  const range = useMemo(() => ganttRange(tasks, today, Math.ceil(width / cell)), [tasks, today, width, cell]);
  const days = useMemo(() => Array.from({ length: range.days }, (_, i) => addDays(range.start, i)), [range]);
  const months = useMemo(() => {
    const out: { month: string; from: number; count: number }[] = [];
    days.forEach((day, i) => {
      const last = out.at(-1);
      if (last?.month === day.slice(0, 7)) last.count++;
      else out.push({ month: day.slice(0, 7), from: i, count: 1 });
    });
    return out;
  }, [days]);
  const todayAt = diffDays(range.start, today);

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setWidth(el.clientWidth));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const showToday = () => scroller.current?.scrollTo({ left: Math.max(0, (todayAt - 5) * cell) });
  // Posisi awal: hari ini terlihat. Diulang hanya saat ganti skala.
  useLayoutEffect(showToday, [zoom]); // eslint-disable-line react-hooks/exhaustive-deps

  const startDrag = (event: ReactPointerEvent, id: string, original: Drag["original"], part: Part) => {
    if (!onChange || event.button !== 0 || event.pointerType === "touch") return;
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    moved.current = false;
    setDrag({ id, part, originX: event.clientX, original, days: 0 });
  };
  const onDrag = (event: ReactPointerEvent) => {
    if (!drag) return;
    const by = Math.round((event.clientX - drag.originX) / cell);
    if (by !== drag.days) {
      moved.current = true;
      setDrag({ ...drag, days: by });
    }
  };
  const endDrag = () => {
    if (!drag) return;
    const next = dragSpan(drag.original, drag.part, drag.days);
    if (next.start !== drag.original.start || next.end !== drag.original.end)
      onChange?.(drag.id, { startDate: next.start, dueDate: next.end });
    setDrag(null);
  };

  const undated = tasks.length - dated.length;
  if (!dated.length)
    return (
      <EmptyState title="Belum ada tugas yang dijadwalkan">
        Isi tanggal mulai atau tenggat pada tugas, lalu tugas itu muncul di garis waktu.
      </EmptyState>
    );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b px-3 py-1.5">
        <Button variant="outline" size="sm" className="h-7" onClick={showToday}>
          Hari ini
        </Button>
        <Segmented
          label="Skala waktu"
          value={zoom}
          onChange={setZoom}
          options={(Object.keys(ZOOMS) as Zoom[]).map((z) => ({ value: z, label: ZOOM_LABEL[z] }))}
        />
        {undated > 0 && <span className="text-muted-foreground text-xs">{undated} tugas belum punya tanggal</span>}
      </div>

      <div className="thin-scroll flex min-h-0 flex-1 overflow-y-auto">
        <div className="w-32 shrink-0 border-r sm:w-60">
          <div className="bg-background sticky top-0 z-20 flex h-12 items-end border-b px-3 pb-1.5">
            <span className="text-muted-foreground text-xs">Tugas</span>
          </div>
          {dated.map(({ task }) => {
            const content = (
              <>
                {task.code && (
                  <span className="text-muted-foreground hidden w-14 shrink-0 truncate font-mono text-[11px] sm:block">
                    {task.code}
                  </span>
                )}
                <span className={cn("truncate text-[13px]", task.done && "text-muted-foreground")}>{task.title}</span>
              </>
            );
            const style = "flex w-full items-center gap-2 border-b px-3 text-left";
            return onOpen ? (
              <button
                key={task.id}
                type="button"
                onClick={() => onOpen(task.id)}
                className={cn(style, "hover:bg-accent/60")}
                style={{ height: ROW }}
              >
                {content}
              </button>
            ) : (
              <div key={task.id} className={style} style={{ height: ROW }}>
                {content}
              </div>
            );
          })}
        </div>

        <div ref={scroller} className="thin-scroll min-w-0 flex-1 overflow-x-auto overflow-y-clip">
          <div className="relative" style={{ width: range.days * cell }}>
            <div className="relative h-12 border-b">
              {months.map((m) => (
                <span
                  key={m.month}
                  className="absolute top-1.5 truncate border-l pl-2 text-xs font-medium whitespace-nowrap"
                  style={{ left: m.from * cell, width: m.count * cell }}
                >
                  {m.count * cell > 60 && monthName(m.month)}
                </span>
              ))}
              {days.map((day, i) => {
                const show = zoom === "hari" || (zoom === "minggu" && weekday(day) === 1);
                if (!show) return null;
                return (
                  <span
                    key={day}
                    className={cn(
                      "text-muted-foreground absolute bottom-1 text-center text-[11px] tabular-nums",
                      day === today && "text-foreground font-semibold",
                    )}
                    style={{ left: i * cell, width: cell }}
                  >
                    {Number(day.slice(8))}
                  </span>
                );
              })}
            </div>

            <div className="absolute inset-x-0 top-12 bottom-0" aria-hidden>
              {zoom !== "bulan" &&
                days.map((day, i) =>
                  weekday(day) % 6 === 0 ? (
                    <span key={day} className="bg-lane absolute inset-y-0" style={{ left: i * cell, width: cell }} />
                  ) : null,
                )}
              <span className="bg-destructive absolute inset-y-0 w-px" style={{ left: (todayAt + 0.5) * cell }} />
            </div>

            {dated.map(({ task, span: saved }) => {
              const live = drag?.id === task.id ? dragSpan(drag.original, drag.part, drag.days) : saved;
              const left = diffDays(range.start, live.start) * cell;
              const barWidth = (diffDays(live.start, live.end) + 1) * cell;
              const late = !task.done && live.end < today;
              const label = `${task.title}, ${dateRange(live.start, live.end)}${task.done ? ", selesai" : late ? ", lewat tenggat" : ""}`;
              return (
                <div key={task.id} className="relative border-b" style={{ height: ROW }}>
                  <div
                    role={onOpen ? "button" : "img"}
                    tabIndex={onOpen ? 0 : undefined}
                    aria-label={label}
                    title={`${task.title}\n${longDate(live.start)} – ${longDate(live.end)}`}
                    onClick={() => !moved.current && onOpen?.(task.id)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") onOpen?.(task.id);
                    }}
                    onPointerDown={(e) => startDrag(e, task.id, saved, "move")}
                    onPointerMove={onDrag}
                    onPointerUp={endDrag}
                    onPointerCancel={() => setDrag(null)}
                    className={cn(
                      "group focus-visible:ring-ring/50 absolute top-2 flex h-6 items-center rounded-md outline-none select-none focus-visible:ring-[3px]",
                      task.done ? "bg-ok/25 text-foreground" : late ? "bg-destructive/25" : "bg-info/30",
                      onChange && "cursor-grab active:cursor-grabbing",
                    )}
                    style={{ left: left + 1, width: Math.max(barWidth - 2, 5) }}
                  >
                    <span
                      className={cn(
                        "h-full w-1 shrink-0 rounded-l-md",
                        task.done ? "bg-ok" : late ? "bg-destructive" : "bg-info",
                      )}
                    />
                    {barWidth > 70 && <span className="truncate px-1.5 text-xs">{task.title}</span>}
                    {onChange && (
                      <>
                        <span
                          onPointerDown={(e) => startDrag(e, task.id, saved, "start")}
                          className="absolute inset-y-0 left-0 w-2 cursor-ew-resize"
                        />
                        <span
                          onPointerDown={(e) => startDrag(e, task.id, saved, "end")}
                          className="group-hover:bg-foreground/20 absolute inset-y-0 right-0 w-2 cursor-ew-resize rounded-r-md"
                        />
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
