import { toMinutes, type WorkBlock } from "@karsa/shared";
import { cn } from "cn";
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { clickSlot, drawSlot, dragSlot, lanes, overlapping, SNAP, type Slot } from "@/lib/day-plan";
import { sized } from "@/lib/text-size";
import { DOT } from "./common";
import { useQuickMenu } from "./quick-menu";

/** Tinggi satu jam. */
const hour = () => sized(52);
const px = (minutes: number) => (minutes / 60) * hour();
/** Jari harus ditahan selama ini di jadwal, supaya menggulir tidak dikira menggeser. */
const HOLD = 280;
/** Tepi yang membuat jamnya bergulir sendiri selama digeser. */
const EDGE = 36;

/** Satu lajur: satu orang di satu hari. */
export interface GridColumn {
  key: string;
  date: string;
  userId: string;
  head: ReactNode;
  label: string;
  /** Akhir pekan, hari libur, atau sedang cuti. */
  off: boolean;
  canEdit: boolean;
}
interface Props {
  columns: GridColumn[];
  blocks: WorkBlock[];
  /** Jam kerja tim. */
  work: Slot;
  /** Garis jam sekarang. */
  now: { date: string; minutes: number };
  onCreate: (column: GridColumn, slot: Slot, taskId?: string) => void;
  onChange: (block: WorkBlock, next: Place) => void;
  onOpen: (block: WorkBlock) => void;
  onRemove: (block: WorkBlock) => void;
  /** Daftar di samping. Isinya yang bertanda `data-task` bisa ditarik ke jamnya. */
  side?: ReactNode;
}

type Place = Slot & { date: string; userId: string };
const same = (a: Place, b: Place) => a.start === b.start && a.end === b.end && a.date === b.date && a.userId === b.userId;

type Part = "move" | "start" | "end" | "new" | "task";
interface Drag {
  part: Part;
  block?: WorkBlock;
  taskId?: string;
  title?: string;
  /** Menit dan lajur saat mulai digeser. */
  from: number;
  origin: number;
  length: number;
  column: number;
  at: number;
  /** Kursornya sedang di atas jam, bukan di luar. */
  inside: boolean;
}
interface Press {
  x: number;
  y: number;
  touch: boolean;
  pointerId: number;
  start: Omit<Drag, "at" | "inside"> | null;
  timer?: number;
}

export function HourGrid({ columns, blocks, work, now, onCreate, onChange, onOpen, onRemove, side }: Props) {
  const scroller = useRef<HTMLDivElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const press = useRef<Press | null>(null);
  const pointer = useRef({ x: 0, y: 0 });
  const suppressClick = useRef(false);
  const menu = useQuickMenu();
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragging = useRef<Drag | null>(null);
  /** Hasil geseran, dipakai sampai data yang baru tampil. */
  const [settled, setSettled] = useState<(Place & { id: string }) | null>(null);
  useEffect(() => setSettled(null), [blocks]);

  const firstShown = Math.max(0, toMinutes(work.start) - 60);
  useLayoutEffect(() => {
    // Kurung kurawal: scrollTo di Chrome baru mengembalikan Promise.
    scroller.current?.scrollTo({ top: Math.max(0, px(firstShown) - 10) });
  }, [firstShown]);

  const update = (next: Drag | null) => {
    dragging.current = next;
    setDrag(next);
  };
  /** Menit dan lajur di bawah titik layar. */
  const where = (x: number, y: number) => {
    const box = grid.current!.getBoundingClientRect();
    const view = scroller.current!.getBoundingClientRect();
    const column = Math.floor(((x - box.left) / box.width) * columns.length);
    return {
      at: ((y - box.top) / hour()) * 60,
      column: Math.max(0, Math.min(columns.length - 1, column)),
      inside: x >= Math.max(box.left, view.left) && x <= Math.min(box.right, view.right) && y >= view.top && y <= view.bottom,
    };
  };
  const latest = useRef(where);
  latest.current = where;

  const slotOf = (d: Drag): Slot | null => {
    if (d.part === "new") return drawSlot(d.from, d.at);
    if (d.part === "task") return d.inside ? dragSlot(clickSlot(0, d.length), "move", d.at - d.length / 2) : null;
    return dragSlot(d.block!, d.part, d.at - d.from);
  };
  /** Mengubah lamanya tidak pernah memindahkan harinya. */
  const columnOf = (d: Drag) => (d.part === "move" || d.part === "task" ? d.column : d.origin);

  const active = drag !== null;
  useEffect(() => {
    const el = scroller.current;
    if (!active || !el) return;
    let frame = 0;
    const tick = () => {
      const current = dragging.current;
      if (!current) return;
      const { top, bottom } = el.getBoundingClientRect();
      const { x, y } = pointer.current;
      const by = y > bottom - EDGE ? 1 : y < top + EDGE + 40 ? -1 : 0;
      if (by && current.inside) {
        el.scrollTop += by * 5;
        update({ ...current, ...latest.current(x, y) });
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    const hold = (e: TouchEvent) => e.preventDefault();
    const cancel = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      suppressClick.current = true;
      press.current = null;
      update(null);
    };
    el.addEventListener("touchmove", hold, { passive: false });
    window.addEventListener("keydown", cancel, true);
    return () => {
      cancelAnimationFrame(frame);
      el.removeEventListener("touchmove", hold);
      window.removeEventListener("keydown", cancel, true);
    };
  }, [active]);

  const find = (target: EventTarget) => {
    const el = target as HTMLElement;
    const block = blocks.find((b) => b.id === el.closest<HTMLElement>("[data-block]")?.dataset.block);
    const task = el.closest<HTMLElement>("[data-task]")?.dataset;
    return { block, task, part: el.closest<HTMLElement>("[data-part]")?.dataset.part as Part | undefined, inGrid: grid.current!.contains(el) };
  };
  const mayMove = (block: WorkBlock) => block.task !== null && (columns.find((c) => c.date === block.date && c.userId === block.userId)?.canEdit ?? false);

  const onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0 || press.current) return;
    const touch = e.pointerType === "touch";
    const { block, task, part, inGrid } = find(e.target);
    const { at, column } = where(e.clientX, e.clientY);
    let start: Press["start"] = null;
    if (block) {
      if (!mayMove(block)) return;
      start = { part: part ?? "move", block, from: at, origin: column, column, length: 0 };
    } else if (task?.task && !touch) start = { part: "task", taskId: task.task, title: task.title ?? "", length: Number(task.length), from: at, origin: column, column };
    else if (inGrid && !touch && columns[column]!.canEdit) start = { part: "new", from: at, origin: column, column, length: 0 };
    else return;
    pointer.current = { x: e.clientX, y: e.clientY };
    press.current = { x: e.clientX, y: e.clientY, touch, pointerId: e.pointerId, start };
    if (touch) {
      const from = start;
      press.current.timer = window.setTimeout(() => {
        navigator.vibrate?.(12);
        update({ ...from, at: from.from, inside: true });
      }, HOLD);
    }
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    pointer.current = { x: e.clientX, y: e.clientY };
    const current = dragging.current;
    if (current) return update({ ...current, ...where(e.clientX, e.clientY) });
    const pressed = press.current;
    if (!pressed || Math.hypot(e.clientX - pressed.x, e.clientY - pressed.y) < (pressed.touch ? 9 : 4)) return;
    if (pressed.touch) {
      clearTimeout(pressed.timer);
      press.current = null;
      return;
    }
    e.currentTarget.setPointerCapture(pressed.pointerId);
    suppressClick.current = true;
    if (pressed.start) update({ ...pressed.start, ...where(e.clientX, e.clientY) });
  };
  const release = (done: boolean) => {
    clearTimeout(press.current?.timer);
    const held = press.current;
    press.current = null;
    const now = dragging.current;
    if (now) {
      suppressClick.current = true;
      update(null);
      const slot = slotOf(now);
      const column = columns[columnOf(now)]!;
      if (done && slot && column.canEdit) {
        const next = { ...slot, date: column.date, userId: column.userId };
        // Dengan jari: ditahan lalu dilepas di tempat yang sama berarti minta menunya.
        if (now.block && held?.touch && same(now.block, next)) menu.open({ kind: "jam", block: now.block }, held);
        else if (now.block) move(now.block, next);
        else onCreate(column, slot, now.taskId);
      }
    }
    // Klik yang menyusul geseran bukan perintah membuka jadwal.
    setTimeout(() => (suppressClick.current = false), 0);
  };
  const move = (block: WorkBlock, next: Place) => {
    if (same(block, next)) return;
    setSettled({ id: block.id, ...next });
    onChange(block, next);
  };
  const onClick = (e: React.MouseEvent) => {
    if (suppressClick.current) return e.stopPropagation();
    const { block, inGrid } = find(e.target);
    if (block) return block.task ? onOpen(block) : undefined;
    if (!inGrid) return;
    const { at, column } = where(e.clientX, e.clientY);
    const target = columns[column]!;
    if (target.canEdit) onCreate(target, clickSlot(at));
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const { block } = find(e.target);
    if (!block?.task) return;
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      return onOpen(block);
    }
    if (!mayMove(block)) return;
    if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      return onRemove(block);
    }
    const by = e.key === "ArrowDown" ? SNAP : e.key === "ArrowUp" ? -SNAP : 0;
    if (!by) return;
    e.preventDefault();
    move(block, { ...dragSlot(block, e.shiftKey ? "end" : "move", by), date: block.date, userId: block.userId });
  };

  const placed = settled ? blocks.map((b) => (b.id === settled.id ? { ...b, ...settled } : b)) : blocks;
  const ghost = drag && slotOf(drag);
  const hours = Array.from({ length: 24 }, (_, i) => i);
  const [workStart, workEnd] = [toMinutes(work.start), toMinutes(work.end)];

  return (
    <div
      className={cn("flex min-h-0 flex-1 flex-col select-none lg:flex-row", drag && (drag.part === "start" || drag.part === "end" ? "**:cursor-ns-resize!" : "**:cursor-grabbing!"))}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={() => release(true)}
      onPointerCancel={() => release(false)}
      onClickCapture={(e) => suppressClick.current && e.stopPropagation()}
      onClick={onClick}
      onKeyDown={onKeyDown}
      onContextMenu={(e) => press.current?.touch && e.preventDefault()}
    >
      <div ref={scroller} className="thin-scroll isolate order-2 min-h-0 flex-1 overflow-auto lg:order-1">
        <div className="min-w-full" style={{ width: columns.length > 1 ? `max(100%, ${3 + columns.length * 7}rem)` : "100%" }}>
          <div className="bg-background sticky top-0 z-30 flex border-b">
            <div className="bg-background sticky left-0 z-10 w-12 shrink-0" />
            {columns.map((c) => (
              <div key={c.key} className="min-w-0 flex-1 border-l px-2 py-1.5">
                {c.head}
              </div>
            ))}
          </div>
          <div className="flex" style={{ height: 24 * hour() }}>
            <div aria-hidden className="bg-background text-muted-foreground sticky left-0 z-20 w-12 shrink-0 text-right text-[0.6875rem] tabular-nums">
              {hours.slice(1).map((h) => (
                <span key={h} className="absolute right-2 -translate-y-1/2" style={{ top: h * hour() }}>
                  {String(h).padStart(2, "0")}:00
                </span>
              ))}
            </div>
            <div ref={grid} className="relative flex min-w-0 flex-1">
              {columns.map((c, i) => {
                const own = placed.filter((b) => b.date === c.date && b.userId === c.userId);
                const others = own.filter((b) => b.id !== drag?.block?.id);
                const place = lanes(own);
                const here = drag && ghost && columnOf(drag) === i ? ghost : null;
                return (
                  <section
                    key={c.key}
                    aria-label={c.label}
                    className={cn("relative min-w-0 flex-1 border-l", c.canEdit && "cursor-copy", c.off && "bg-foreground/[0.045]")}
                    style={{
                      backgroundImage: "linear-gradient(to bottom, var(--border) 1px, transparent 1px)",
                      backgroundSize: `100% ${hour()}px`,
                    }}
                  >
                    {!c.off && (
                      <>
                        <div aria-hidden className="bg-foreground/[0.035] absolute inset-x-0 top-0" style={{ height: px(workStart) }} />
                        <div aria-hidden className="bg-foreground/[0.035] absolute inset-x-0 bottom-0" style={{ top: px(workEnd) }} />
                      </>
                    )}
                    {own.map((b) => {
                      const { lane, of } = place.get(b)!;
                      // Yang sedang digeser tetap di tempat asalnya: kalau dihapus, layar sentuh kehilangan pegangannya dan geserannya batal.
                      return <Block key={b.id} block={b} lane={lane} of={of} clash={overlapping(own, b).length > 0} movable={mayMove(b)} lifted={b.id === drag?.block?.id} />;
                    })}
                    {here && (
                      <div
                        className={cn(
                          "pointer-events-none absolute inset-x-0.5 z-20 overflow-hidden rounded-md border px-1.5 py-0.5 text-xs shadow-lg",
                          c.canEdit ? "border-brand bg-background" : "border-destructive bg-background",
                          overlapping(others, here).length > 0 && "border-destructive",
                        )}
                        style={{ top: px(toMinutes(here.start)), height: Math.max(px(toMinutes(here.end) - toMinutes(here.start)) - 1, sized(16)) }}
                      >
                        <span className="font-medium tabular-nums">
                          {here.start}–{here.end}
                        </span>{" "}
                        <span className="text-muted-foreground">{drag!.block?.task?.title ?? drag!.title}</span>
                      </div>
                    )}
                    {c.date === now.date && (
                      <div aria-hidden className="bg-brand pointer-events-none absolute inset-x-0 z-10 h-0.5" style={{ top: px(now.minutes) - 1 }}>
                        <span className="bg-brand absolute top-1/2 -left-1 size-2 -translate-y-1/2 rounded-full" />
                      </div>
                    )}
                  </section>
                );
              })}
            </div>
          </div>
        </div>
      </div>
      {side}
    </div>
  );
}

interface BlockProps {
  block: WorkBlock;
  lane: number;
  of: number;
  clash: boolean;
  movable: boolean;
  /** Sedang digeser; gambarnya ada di bawah kursor. */
  lifted: boolean;
}
function Block({ block, lane, of, clash, movable, lifted }: BlockProps) {
  const { task } = block;
  const [start, end] = [toMinutes(block.start), toMinutes(block.end)];
  const height = Math.max(px(end - start) - 2, sized(16));
  const time = `${block.start}–${block.end}`;
  const style = { top: px(start) + 1, height, left: `calc(${(lane / of) * 100}% + 2px)`, width: `calc(${100 / of}% - 4px)` };
  if (!task)
    return (
      <div
        title={`Terisi ${time}`}
        className="text-muted-foreground bg-secondary absolute z-[5] cursor-default overflow-hidden rounded-md border border-dashed px-2 py-0.5 text-xs"
        data-block={block.id}
        style={style}
      >
        Terisi
      </div>
    );
  return (
    <div
      role="button"
      tabIndex={0}
      data-block={block.id}
      {...(movable ? { "data-seret": "" } : {})}
      aria-label={`${time}, ${task.title}, ${task.projectName}${clash ? ", bertumpuk" : ""}${task.done ? ", selesai" : ""}`}
      aria-description={movable ? "Panah atas atau bawah menggeser 15 menit, Shift dan panah mengubah lamanya, Delete menghapus" : undefined}
      title={`${time} ${task.title}`}
      className={cn(
        "group/blok bg-card focus-visible:ring-ring/50 absolute z-[5] flex overflow-hidden rounded-md border text-left text-xs leading-tight outline-none [-webkit-touch-callout:none] focus-visible:ring-[3px]",
        movable ? "cursor-grab" : "cursor-pointer",
        clash && "border-destructive",
        lifted && "opacity-35",
      )}
      style={style}
    >
      <span className={cn("w-1 shrink-0", DOT[task.projectColor])} aria-hidden />
      <span className={cn("min-w-0 flex-1 px-1.5", height >= sized(30) ? "py-1" : "flex items-center gap-1.5")}>
        <span className={cn("block truncate font-medium", height >= sized(62) && "line-clamp-2 whitespace-normal", task.done && "text-muted-foreground line-through")}>{task.title}</span>
        {(height >= sized(30) || of === 1) && <span className={cn("block truncate tabular-nums", of > 1 && "text-[0.6875rem] tracking-tight", clash ? "text-destructive" : "text-muted-foreground")}>{time}</span>}
        {height >= sized(76) && <span className="text-muted-foreground block truncate">{task.projectName}</span>}
      </span>
      {movable && (
        <>
          <span data-part="start" className="absolute inset-x-0 top-0 h-1.5 cursor-ns-resize" />
          <span data-part="end" className="absolute inset-x-0 bottom-0 flex h-2 cursor-ns-resize items-end justify-center pb-0.5 pointer-coarse:h-3.5">
            <span className="bg-foreground/35 h-0.5 w-5 rounded-full opacity-0 transition-opacity group-hover/blok:opacity-100 pointer-coarse:opacity-100" />
          </span>
        </>
      )}
    </div>
  );
}
