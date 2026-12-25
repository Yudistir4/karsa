import { addDays, diffDays, weekday } from "@karsa/shared";
import { cn } from "cn";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { Button } from "@/components/ui/button";
import { dragSpan, ganttRange, span } from "@/lib/board-view";
import { dateRange, longDate, monthName } from "@/lib/format";
import { EmptyState } from "./common";
import { Segmented } from "./form";
import { Waiting } from "./task-card";

export interface GanttTask {
  id: string;
  title: string;
  code?: string;
  startDate: string | null;
  dueDate: string | null;
  done: boolean;
  blocked?: boolean;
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

interface Bar {
  row: number;
  left: number;
  width: number;
}
type Point = [x: number, y: number];
const STUB = 8;
const CORNER = 4;

/**
 * Garis dari ujung kanan `from` ke ujung kiri `to`, hanya mendatar dan tegak. Kalau `to` mulai sebelum `from` berakhir,
 * garisnya memutar lewat celah di antara baris.
 */
function linkPath(from: Bar, to: Bar): string {
  const [x1, y1] = [from.left + from.width, (from.row + 0.5) * ROW];
  const [x2, y2] = [to.left, (to.row + 0.5) * ROW];
  const gap = y2 + (y2 > y1 ? -0.4 : 0.4) * ROW;
  const bends: Point[] =
    x2 - x1 >= STUB * 2
      ? [[x1 + STUB, y1], [x1 + STUB, y2]]
      : [[x1 + STUB, y1], [x1 + STUB, gap], [x2 - STUB, gap], [x2 - STUB, y2]];
  const points: Point[] = [[x1, y1], ...bends, [x2 - 2, y2]];
  const towards = ([x, y]: Point, [tx, ty]: Point, by: number): Point => [x + Math.sign(tx - x) * by, y + Math.sign(ty - y) * by];
  const length = (a: Point, b: Point) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]);
  const corners = bends.map((point, i) => {
    const [before, after] = [points[i]!, points[i + 2]!];
    const radius = Math.min(CORNER, length(before, point) / 2, length(point, after) / 2);
    return `L${towards(point, before, radius)}Q${point} ${towards(point, after, radius)}`;
  });
  return `M${points[0]}${corners.join("")}L${points.at(-1)}`;
}

const arrowHead = ({ left, row }: Bar) => `M${left - 5},${(row + 0.5) * ROW - 3.5}l5,3.5l-5,3.5z`;

interface Props {
  tasks: GanttTask[];
  /** Pasangan "from menghalangi to". Garisnya hanya digambar kalau kedua baloknya tampil. */
  links?: { from: string; to: string }[];
  today: string;
  onOpen?: (id: string) => void;
  /** Kalau diisi, balok bisa digeser dan ditarik ujungnya. */
  onChange?: (id: string, dates: { startDate: string; dueDate: string }) => void;
}

interface Dated {
  task: GanttTask;
  span: { start: string; end: string };
}

export function Gantt(props: Props) {
  const { tasks } = props;
  const dated = useMemo(
    () =>
      tasks
        .map((task) => ({ task, span: span(task) }))
        .filter((r): r is Dated => r.span !== null)
        .sort((a, b) => a.span.start.localeCompare(b.span.start) || a.span.end.localeCompare(b.span.end)),
    [tasks],
  );
  if (!dated.length)
    return (
      <EmptyState title="Belum ada tugas yang dijadwalkan">
        Isi tanggal mulai atau tenggat pada tugas, lalu tugas itu muncul di garis waktu.
      </EmptyState>
    );
  return <Chart {...props} dated={dated} />;
}

/** Terpisah, supaya ukuran dan posisi awalnya dihitung saat baloknya memang sudah ada. */
function Chart({ tasks, dated, links = [], today, onOpen, onChange }: Props & { dated: Dated[] }) {
  const [zoom, setZoom] = useState<Zoom>(() => (window.innerWidth < 640 ? "minggu" : "hari"));
  const [drag, setDrag] = useState<Drag | null>(null);
  const [width, setWidth] = useState(0);
  const scroller = useRef<HTMLDivElement>(null);
  const moved = useRef(false);
  const cell = ZOOMS[zoom];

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

  // Kurung kurawalnya wajib: di Chrome baru scrollTo() mengembalikan Promise, dan React mengira nilai
  // yang dikembalikan sebuah efek adalah fungsi pembersih. Tanpa ini, meninggalkan Gantt merusak halaman.
  const showToday = () => {
    scroller.current?.scrollTo({ left: Math.max(0, (todayAt - 5) * cell) });
  };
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

  const bars = dated.map(({ task, span: saved }, row) => {
    const live = drag?.id === task.id ? dragSpan(drag.original, drag.part, drag.days) : saved;
    const room = (diffDays(live.start, live.end) + 1) * cell;
    return { task, saved, live, row, left: diffDays(range.start, live.start) * cell + 1, width: Math.max(room - 2, 5) };
  });
  const barOf = new Map(bars.map((bar) => [bar.task.id, bar]));
  const arrows = links
    .flatMap(({ from, to }) => {
      const [blocker, waiting] = [barOf.get(from), barOf.get(to)];
      if (!blocker || !waiting) return [];
      return { blocker, waiting, early: !blocker.task.done && waiting.live.start < blocker.live.end };
    })
    // Yang bermasalah digambar terakhir supaya tidak tertutup garis lain.
    .sort((a, b) => Number(a.early) - Number(b.early));
  const early = new Set(arrows.filter((a) => a.early).map((a) => a.waiting.task.id)).size;

  const undated = tasks.length - dated.length;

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
        {early > 0 && <span className="text-destructive text-xs">{early} tugas mulai sebelum yang ditunggunya selesai</span>}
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
                  <span className="text-muted-foreground hidden w-14 shrink-0 truncate text-xs sm:block">
                    {task.code}
                  </span>
                )}
                <span className={cn("truncate text-[13px]", task.done && "text-muted-foreground")}>{task.title}</span>
                {task.blocked && <Waiting brief className="ml-auto" />}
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

            {arrows.length > 0 && (
              <svg
                aria-hidden
                className="pointer-events-none absolute top-12 left-0 overflow-visible"
                width={range.days * cell}
                height={bars.length * ROW}
              >
                {arrows.map(({ blocker, waiting, early: wrong }) => (
                  <g key={`${blocker.task.id}-${waiting.task.id}`} className={wrong ? "text-destructive" : "text-muted-foreground opacity-70"}>
                    <path d={linkPath(blocker, waiting)} fill="none" stroke="currentColor" strokeWidth={1.25} />
                    <path d={arrowHead(waiting)} fill="currentColor" />
                  </g>
                ))}
              </svg>
            )}

            {bars.map(({ task, saved, live, left, width: barWidth }) => {
              const late = !task.done && live.end < today;
              const state = `${task.done ? ", selesai" : late ? ", lewat tenggat" : ""}${task.blocked ? ", menunggu tugas lain selesai" : ""}`;
              const label = `${task.title}, ${dateRange(live.start, live.end)}${state}`;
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
                    style={{ left, width: barWidth }}
                  >
                    <span
                      className={cn(
                        "h-full w-1 shrink-0 rounded-l-md",
                        task.done ? "bg-ok" : late ? "bg-destructive" : "bg-info",
                      )}
                    />
                    {barWidth > 68 && <span className="truncate px-1.5 text-xs">{task.title}</span>}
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
