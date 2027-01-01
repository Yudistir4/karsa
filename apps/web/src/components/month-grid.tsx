import type { WorkBlock, Workdays } from "@karsa/shared";
import { cn } from "cn";
import { Plus } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useCarry, type Under } from "@/hooks/use-carry";
import { calendarDays } from "@/lib/board-view";
import { hasEnded, isContinuing, lateSession } from "@/lib/day-plan";
import { longDate, mediumDate, moment, weekdayName } from "@/lib/format";
import { isDraft } from "@/lib/queries";
import { textScale } from "@/lib/text-size";
import { besides } from "./block-dialog";
import { DOT } from "./common";
import { isRecord, nextText, SessionTick } from "./done-tick";
import { lateText } from "./late-mark";
import { Carried, Edge, HoldHint, isCopyKey, type Turn } from "./hour-grid";

interface Props {
  month: string;
  blocks: WorkBlock[];
  now: string;
  workdays: Workdays | undefined;
  goneOn: (day: string) => boolean;
  canEdit: boolean;
  turn: Turn;
  onTurn: (by: 1 | -1) => void;
  onMove: (block: WorkBlock, date: string) => void;
  onCopy: (block: WorkBlock, date: string) => void;
  onRemove: (block: WorkBlock) => void;
  onPlace: (taskId: string, date: string) => void;
  onOpen: (block: WorkBlock, at: DOMRect) => void;
  onCreate: (date: string) => void;
  onDay: (date: string) => void;
  side?: ReactNode;
}
interface Held {
  block?: WorkBlock;
  taskId?: string;
  title: string;
}
interface Drag extends Held {
  x: number;
  y: number;
  under: Under;
  copy: boolean;
}

/** Sebulan penuh. Pekerjaannya diseret ke tanggal lain, dan jamnya tetap sama. */
export function MonthGrid({ month, blocks, now, workdays, goneOn, canEdit, turn, onTurn, onMove, onCopy, onRemove, onPlace, onOpen, onCreate, onDay, side }: Props) {
  const days = calendarDays(month);
  const cells = useRef<HTMLDivElement>(null);
  const press = useRef<(Held & { x: number; y: number; pointerId: number }) | null>(null);
  const suppressClick = useRef(false);
  const carry = useCarry();
  const [drag, setDrag] = useState<Drag | null>(null);
  const [room, setRoom] = useState(3);
  // Sebanyak yang muat, supaya layar besar tidak berisi "+5 lagi" di petak yang setengah kosong.
  useLayoutEffect(() => {
    const el = cells.current;
    if (!el) return;
    const measure = () => setRoom(Math.max(2, Math.floor((el.clientHeight / 6 / textScale() - 36) / 23)));
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  const active = drag !== null;
  useEffect(() => {
    if (!active) return;
    const cancel = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      press.current = null;
      setDrag(null);
    };
    /** Ctrl ditekan atau dilepas selagi kursornya diam. */
    const mode = (e: KeyboardEvent) => {
      if (!isCopyKey(e)) return;
      e.preventDefault();
      setDrag((d) => d && { ...d, copy: e.ctrlKey || e.altKey });
    };
    window.addEventListener("keydown", cancel, true);
    window.addEventListener("keydown", mode);
    window.addEventListener("keyup", mode);
    return () => {
      carry.clear();
      window.removeEventListener("keydown", cancel, true);
      window.removeEventListener("keydown", mode);
      window.removeEventListener("keyup", mode);
    };
  }, [active, carry]);

  const onPointerDown = (e: PointerEvent) => {
    // Dengan jari dipindah lewat menunya: petak di HP terlalu kecil untuk menyeret.
    if (e.button !== 0 || e.pointerType === "touch" || !canEdit) return;
    const el = e.target as HTMLElement;
    const block = blocks.find((b) => b.id === el.closest<HTMLElement>("[data-block]")?.dataset.block);
    const task = el.closest<HTMLElement>("[data-task]")?.dataset;
    const at = { x: e.clientX, y: e.clientY, pointerId: e.pointerId };
    if (block?.task && !isDraft(block.id)) press.current = { ...at, block, title: block.task.title };
    else if (task?.task) press.current = { ...at, taskId: task.task, title: task.title ?? "" };
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const held = press.current;
    const { clientX: x, clientY: y } = e;
    if (!held || (!drag && Math.hypot(x - held.x, y - held.y) < 4)) return;
    if (!drag) e.currentTarget.setPointerCapture(held.pointerId);
    suppressClick.current = true;
    const { block, taskId, title } = held;
    setDrag({ ...(block && { block }), ...(taskId && { taskId }), title, x, y, under: carry.look(x, y, { bin: Boolean(block) }), copy: e.ctrlKey || e.altKey });
  };
  const release = (done: boolean) => {
    press.current = null;
    setTimeout(() => (suppressClick.current = false), 0);
    if (!drag) return;
    setDrag(null);
    const { block, taskId, under, copy } = drag;
    if (!done) return;
    if (block && under.bin) onRemove(block);
    else if (block && under.date && copy) onCopy(block, under.date);
    else if (block && under.date && under.date !== block.date) onMove(block, under.date);
    else if (taskId && under.date) onPlace(taskId, under.date);
  };
  const at = moment();
  /** Yang dibawa sudah dijalani, jadi bisa dilanjutkan. Baru benar dilanjutkan kalau Ctrl ditahan. */
  const resumable = Boolean(drag?.block && drag.under.date && isContinuing(drag.block, { ...drag.block, date: drag.under.date }, at));
  const chip = (b: WorkBlock) => {
    const ended = hasEnded(b, at);
    const record = isRecord(b, ended);
    const late = lateSession(b, at);
    return (
      <div
        key={b.id}
        {...(b.task && !isDraft(b.id) ? { "data-block": b.id } : {})}
        title={`${b.start}–${b.end} ${b.task?.title ?? "Terisi"}${record ? `, dilanjutkan ${nextText(b.next!)}` : ""}${late ? `. ${lateText(late)}` : ""}`}
        className={cn(
          "bg-card has-focus-visible:ring-ring/50 relative flex h-5.5 w-full items-center gap-1.5 overflow-hidden rounded border text-xs has-focus-visible:ring-[3px]",
          b.task && canEdit && "cursor-grab",
          b.task?.done ? "opacity-55 hover:opacity-100" : record ? "opacity-70 hover:opacity-100" : ended && "opacity-80 hover:opacity-100",
          drag?.block?.id === b.id && !drag.copy && "opacity-35",
        )}
      >
        {b.task && <span aria-hidden className={cn("absolute inset-0 opacity-12 dark:opacity-20", DOT[b.task.projectColor])} />}
        <span aria-hidden className={cn("relative h-full w-1 shrink-0", b.task ? DOT[b.task.projectColor] : "bg-foreground/20")} />
        <SessionTick block={b} ended={ended} className="size-3.5" />
        <button
          type="button"
          disabled={!b.task}
          onClick={(e) => b.task && onOpen(b, besides(e.currentTarget.parentElement!, { x: e.clientX, y: e.clientY }))}
          className="relative flex h-full min-w-0 flex-1 cursor-[inherit] items-center gap-1.5 pr-1.5 text-left outline-none"
        >
          {/* Tidak ada tempat untuk tandanya, jadi jamnya yang merah. */}
          <span className={cn("shrink-0 tabular-nums", late ? "text-destructive font-medium" : "text-muted-foreground")}>{b.start}</span>
          {late && <span className="sr-only">{lateText(late)}</span>}
          <span className={cn("truncate", b.task?.done && "text-muted-foreground line-through")}>{b.task?.title ?? "Terisi"}</span>
        </button>
      </div>
    );
  };
  const note = !drag
    ? ""
    : drag.under.bin
      ? "Lepas untuk mengosongkan jamnya"
      : drag.under.date
        ? `${drag.copy ? (resumable ? "Lanjutkan" : "Salin ke") : "Ke"} ${mediumDate(drag.under.date)}${drag.block ? `, ${drag.block.start}` : ", jam kosong pertama"}`
        : "Lepas untuk batal";

  return (
    <div
      className={cn("flex min-h-0 flex-1 flex-col select-none lg:flex-row", drag && "**:cursor-grabbing!")}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={() => release(true)}
      onPointerCancel={() => release(false)}
      onClickCapture={(e) => suppressClick.current && !carry.pressing() && e.stopPropagation()}
    >
      <div className="relative order-2 flex min-h-0 min-w-0 flex-1 flex-col lg:order-1">
        {drag && (
          <>
            <Edge side="left" name={turn.back} onTurn={() => onTurn(-1)} />
            <Edge side="right" name={turn.next} onTurn={() => onTurn(1)} />
          </>
        )}
        <div className="grid shrink-0 grid-cols-7 border-b" aria-hidden>
          {days.slice(0, 7).map((d) => (
            <span key={d} className="text-muted-foreground px-2 py-1.5 text-xs max-sm:text-center">
              {weekdayName(d)}
            </span>
          ))}
        </div>
        <div ref={cells} className="thin-scroll grid min-h-0 flex-1 auto-rows-[minmax(5rem,1fr)] grid-cols-7 overflow-y-auto max-sm:auto-rows-[minmax(4rem,1fr)]">
          {days.map((day) => {
            const items = blocks.filter((b) => b.date === day).toSorted((a, b) => a.start.localeCompare(b.start));
            const holiday = workdays?.holiday(day);
            const isToday = day === now;
            return (
              <section
                key={day}
                data-tanggal={day}
                aria-label={longDate(day)}
                onClick={(e) => {
                  if (window.innerWidth < 640) onDay(day);
                  else if (canEdit && !(e.target as HTMLElement).closest("button,[role=dialog]")) onCreate(day);
                }}
                className={cn(
                  "group/hari min-w-0 border-r border-b p-1",
                  canEdit && "sm:cursor-copy",
                  isToday ? "bg-brand/10 dark:bg-brand/16" : (goneOn(day) || workdays?.works(day) === false) && "bg-foreground/[0.03]",
                  day.slice(0, 7) !== month && "text-muted-foreground bg-lane",
                )}
              >
                <div className="mb-1 flex h-6 items-center gap-1 max-sm:justify-center">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDay(day);
                    }}
                    title="Buka hari ini per jam"
                    aria-label={longDate(day)}
                    className={cn(
                      "focus-visible:ring-ring/50 grid h-6 min-w-6 cursor-pointer place-items-center rounded-full px-1 text-xs tabular-nums outline-none hover:underline focus-visible:ring-[3px]",
                      holiday && "text-destructive font-semibold",
                      isToday && "bg-primary text-primary-foreground font-semibold",
                    )}
                  >
                    {Number(day.slice(8))}
                  </button>
                  {isToday && <span className="text-brand truncate text-[0.6875rem] font-medium max-sm:hidden">Hari ini</span>}
                  {holiday && (
                    <span className="text-destructive min-w-0 truncate text-[0.6875rem] max-sm:hidden" title={holiday}>
                      {holiday}
                    </span>
                  )}
                  {canEdit && (
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      className="text-muted-foreground ml-auto opacity-0 group-hover/hari:opacity-100 focus-visible:opacity-100 max-sm:hidden"
                      aria-label={`Atur jam di ${longDate(day)}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onCreate(day);
                      }}
                    >
                      <Plus />
                    </Button>
                  )}
                </div>
                <div className="space-y-0.5 max-sm:hidden">
                  {items.slice(0, items.length > room ? room - 1 : room).map(chip)}
                  {items.length > room && (
                    <Popover>
                      <PopoverTrigger className="text-muted-foreground hover:text-foreground cursor-pointer px-1.5 text-xs">+{items.length - room + 1} lagi</PopoverTrigger>
                      <PopoverContent className="thin-scroll max-h-[50vh] w-64 space-y-1 overflow-y-auto p-2">
                        <p className="px-1 pb-1 text-xs font-medium">{longDate(day)}</p>
                        {items.map(chip)}
                      </PopoverContent>
                    </Popover>
                  )}
                </div>
                <div aria-hidden className="flex flex-wrap justify-center gap-0.5 px-1 sm:hidden">
                  {items.slice(0, 6).map((b) => (
                    <span key={b.id} className={cn("size-1.5 rounded-full", b.task ? DOT[b.task.projectColor] : "bg-foreground/30", b.task?.done && "opacity-40")} />
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      </div>
      {side}
      {drag && <Carried x={drag.x} y={drag.y} title={drag.title} note={note} />}
      {resumable && <HoldHint held={drag!.copy} />}
    </div>
  );
}
