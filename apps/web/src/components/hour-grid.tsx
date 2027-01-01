import { addDays, formatDuration, toClock, toMinutes, type WorkBlock } from "@karsa/shared";
import { cn } from "cn";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { NOTHING, useCarry, type Under } from "@/hooks/use-carry";
import { clickSlot, drawSlot, dragSlot, hasEnded, isContinuing, lanes, lateSession, overlapping, SNAP, type Slot } from "@/lib/day-plan";
import { mediumDate } from "@/lib/format";
import { isDraft } from "@/lib/queries";
import { sized } from "@/lib/text-size";
import { besides } from "./block-dialog";
import { DOT } from "./common";
import { isRecord, nextText, SessionTick } from "./done-tick";
import { LateMark, lateText } from "./late-mark";
import { calm } from "./flip";
import { useQuickMenu } from "./quick-menu";

/** Tinggi satu jam. */
const hour = () => sized(52);
const px = (minutes: number) => (minutes / 60) * hour();
/** Jari harus ditahan selama ini di jadwal, supaya menggulir tidak dikira menggeser. */
const HOLD = 280;
/** Tepi yang membuat jamnya bergulir sendiri selama digeser. */
const EDGE = 36;
/** Sejauh ini jari mengusap ke samping sampai harinya berganti. */
const SWIPE = 56;

/** Satu lajur: satu orang di satu hari. */
export interface GridColumn {
  key: string;
  date: string;
  userId: string;
  head: ReactNode;
  label: string;
  /** Akhir pekan, hari libur, atau sedang cuti. */
  off: boolean;
  today: boolean;
  past: boolean;
  canEdit: boolean;
}
/** Minggu atau hari di sebelah yang sedang tampil. */
export interface Turn {
  days: number;
  back: string;
  next: string;
}
interface Props {
  date: string;
  turn: Turn;
  go: (date: string) => void;
  /** Bertambah tiap "Hari ini" ditekan: gulir ke jam sekarang. */
  jump: number;
  columns: GridColumn[];
  blocks: WorkBlock[];
  /** Jam kerja tim. */
  work: Slot;
  /** Garis jam sekarang. */
  now: { date: string; minutes: number };
  onCreate: (column: GridColumn, slot: Slot, taskId?: string) => void;
  onChange: (block: WorkBlock, next: Place) => void;
  /** Digeser sambil menahan Ctrl atau Alt: yang asli tetap di tempatnya. */
  onCopy: (block: WorkBlock, next: Place) => void;
  /** Tugas tanpa jam dijatuhkan ke sebuah tanggal, bukan ke jamnya. */
  onPlace: (taskId: string, date: string) => void;
  onOpen: (block: WorkBlock, at: DOMRect) => void;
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
  /** Di atas jam, atau tepat di atas maupun di bawahnya. */
  beside: boolean;
  /** Tanggal atau tempat lain di luar jamnya yang sedang ditunjuk. */
  under: Under;
  copy: boolean;
}
interface Press {
  x: number;
  y: number;
  touch: boolean;
  pointerId: number;
  start: Omit<Drag, "at" | "inside" | "beside" | "under" | "copy"> | null;
  /** Layar sentuh terus mengirim geserannya ke elemen ini, juga setelah minggunya berganti dan elemennya hilang. */
  el: HTMLElement;
  timer?: number;
}

export function HourGrid({ date, turn, go, jump, columns, blocks, work, now, onCreate, onChange, onCopy, onPlace, onOpen, onRemove, side }: Props) {
  const root = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const press = useRef<Press | null>(null);
  const pointer = useRef({ x: 0, y: 0 });
  const suppressClick = useRef(false);
  const menu = useQuickMenu();
  const carry = useCarry();
  /** Tanggal yang tampil saat geseran dimulai. Dibatalkan berarti kembali ke sana. */
  const began = useRef(date);
  const swipe = useRef<{ x: number; y: number } | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragging = useRef<Drag | null>(null);
  /** Hasil geseran, dipakai sampai data yang baru tampil. */
  const [settled, setSettled] = useState<WorkBlock | null>(null);
  useEffect(() => setSettled(null), [blocks]);

  const firstShown = Math.max(0, toMinutes(work.start) - 60);
  const hasToday = columns.some((c) => c.today);
  const jumped = useRef<number | null>(null);
  useLayoutEffect(() => {
    const el = scroller.current;
    const pressed = jumped.current !== null;
    // Minggu yang memuat hari ini bisa baru tampil sesaat setelah tombolnya ditekan.
    if (!el || jumped.current === jump || (pressed && !hasToday)) return;
    jumped.current = jump;
    // Mulai dari awal jam kerja, kecuali jam sekarang jadi tidak kelihatan.
    const top = Math.max(0, px(firstShown) - 10);
    const line = px(now.minutes);
    const seen = !hasToday || line < top + el.clientHeight - sized(120);
    // Di HP seminggu tidak muat, jadi lajur hari ini ikut dituju.
    const [column, gutter] = [el.querySelector("[data-hari-ini]"), el.querySelector("[data-angka-jam]")].map((x) => x?.getBoundingClientRect());
    const hidden = column && gutter && (column.left < gutter.right || column.right > el.getBoundingClientRect().right);
    // Kurung kurawal: scrollTo di Chrome baru mengembalikan Promise.
    el.scrollTo({
      top: pressed || !seen ? Math.max(0, line - el.clientHeight / 3) : top,
      left: el.scrollLeft + (hidden ? column.left - gutter.right : 0),
      behavior: pressed && !calm() ? "smooth" : "instant",
    });
  }, [jump, hasToday]); // eslint-disable-line react-hooks/exhaustive-deps
  // Berbalik ke minggu depan selagi menyeret di HP: mulai lagi dari Senin, bukan dari ujung kanan yang tadi ditunggu.
  const turned = useRef(date);
  useLayoutEffect(() => {
    const before = turned.current;
    turned.current = date;
    if (before !== date && dragging.current) scroller.current!.scrollLeft = date > before ? 0 : scroller.current!.scrollWidth;
  }, [date]);
  /** Balok yang dipindah dengan panah tetap difokus, walau dibuat baru di lajur lain. */
  const refocus = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (!refocus.current) return;
    const el = root.current?.querySelector<HTMLElement>(`[data-block="${refocus.current}"]`);
    if (!el) return;
    el.focus({ preventScroll: true });
    el.scrollIntoView({ block: "nearest", inline: "nearest" });
    refocus.current = null;
  });

  const update = (next: Drag | null) => {
    dragging.current = next;
    setDrag(next);
  };
  /** Menit dan lajur di bawah titik layar. */
  const where = (x: number, y: number) => {
    const box = grid.current!.getBoundingClientRect();
    const view = scroller.current!.getBoundingClientRect();
    const column = Math.floor(((x - box.left) / box.width) * columns.length);
    const beside = x >= view.left && x <= view.right;
    return {
      beside,
      at: ((y - box.top) / hour()) * 60,
      column: Math.max(0, Math.min(columns.length - 1, column)),
      inside: x >= Math.max(box.left, view.left) && x <= Math.min(box.right, view.right) && y >= view.top && y <= view.bottom,
    };
  };
  /** Yang ditunjuk sekarang, termasuk di luar jamnya. Tepinya baru membalik minggu setelah tidak ada lagi yang bisa digulir. */
  const point = (current: Pick<Drag, "part">, x: number, y: number, scrolling = false) => ({
    ...where(x, y),
    under: current.part === "move" || current.part === "task" ? carry.look(x, y, { bin: current.part === "move", turn: !scrolling }) : NOTHING,
  });
  const latest = useRef({ point, go });
  latest.current = { point, go };

  const slotOf = (d: Drag): Slot | null => {
    if (d.part === "new") return drawSlot(d.from, d.at);
    if (d.part === "task") return d.inside ? dragSlot(clickSlot(0, d.length), "move", d.at - d.length / 2) : null;
    // Di luar jamnya, geseran hanya berlaku kalau kursornya masih sejajar dengan lajurnya.
    if (d.part === "move" && (d.under.date || d.under.bin || !d.beside)) return null;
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
      const { top, bottom, left, right } = el.getBoundingClientRect();
      const { x, y } = pointer.current;
      const by = y > bottom - EDGE ? 1 : y < top + EDGE + 40 ? -1 : 0;
      const across = current.part !== "move" && current.part !== "task" ? 0 : x > right - EDGE ? 1 : x < left + EDGE ? -1 : 0;
      if (current.inside && (by || across)) {
        const before = [el.scrollTop, el.scrollLeft];
        el.scrollBy(across * 8, by * 5);
        const aside = before[1] !== el.scrollLeft;
        if (aside || before[0] !== el.scrollTop) update({ ...current, ...latest.current.point(current, x, y, aside) });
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
      latest.current.go(began.current);
    };
    /** Ctrl ditekan atau dilepas selagi kursornya diam. */
    const mode = (e: globalThis.KeyboardEvent) => {
      if (!isCopyKey(e) || !dragging.current) return;
      e.preventDefault();
      update({ ...dragging.current, copy: e.ctrlKey || e.altKey });
    };
    const touched = press.current?.el;
    el.addEventListener("touchmove", hold, { passive: false });
    touched?.addEventListener("touchmove", hold, { passive: false });
    window.addEventListener("keydown", cancel, true);
    window.addEventListener("keydown", mode);
    window.addEventListener("keyup", mode);
    return () => {
      cancelAnimationFrame(frame);
      carry.clear();
      el.removeEventListener("touchmove", hold);
      touched?.removeEventListener("touchmove", hold);
      window.removeEventListener("keydown", cancel, true);
      window.removeEventListener("keydown", mode);
      window.removeEventListener("keyup", mode);
    };
  }, [active, carry]);

  const find = (target: EventTarget) => {
    const el = target as HTMLElement;
    const block = blocks.find((b) => b.id === el.closest<HTMLElement>("[data-block]")?.dataset.block);
    const task = el.closest<HTMLElement>("[data-task]")?.dataset;
    return { block, task, part: el.closest<HTMLElement>("[data-part]")?.dataset.part as Part | undefined, inGrid: grid.current!.contains(el) };
  };
  const mayMove = (block: WorkBlock) => block.task !== null && !isDraft(block.id) && (columns.find((c) => c.date === block.date && c.userId === block.userId)?.canEdit ?? false);

  const onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0 || press.current) return;
    const touch = e.pointerType === "touch";
    const el = e.target as HTMLElement;
    const { block, task, part, inGrid } = find(el);
    // Satu lajur di HP: usapan ke samping mengganti harinya.
    swipe.current = touch && columns.length === 1 && scroller.current!.contains(el) ? { x: e.clientX, y: e.clientY } : null;
    const { at, column } = where(e.clientX, e.clientY);
    let start: Press["start"] = null;
    if (block) {
      if (!mayMove(block)) return;
      start = { part: part ?? "move", block, from: at, origin: column, column, length: 0 };
    } else if (task?.task && !touch) start = { part: "task", taskId: task.task, title: task.title ?? "", length: Number(task.length), from: at, origin: column, column };
    else if (inGrid && !touch && columns[column]!.canEdit) start = { part: "new", from: at, origin: column, column, length: 0 };
    else return;
    pointer.current = { x: e.clientX, y: e.clientY };
    press.current = { x: e.clientX, y: e.clientY, touch, pointerId: e.pointerId, start, el };
    began.current = date;
    if (touch) {
      const from = start;
      press.current.timer = window.setTimeout(() => {
        navigator.vibrate?.(12);
        swipe.current = null;
        root.current?.setPointerCapture(e.pointerId);
        update({ ...from, at: from.from, inside: true, beside: true, under: NOTHING, copy: false });
      }, HOLD);
    }
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    pointer.current = { x: e.clientX, y: e.clientY };
    const current = dragging.current;
    const copy = e.ctrlKey || e.altKey;
    if (current) return update({ ...current, ...point(current, e.clientX, e.clientY), copy });
    const pressed = press.current;
    if (!pressed || Math.hypot(e.clientX - pressed.x, e.clientY - pressed.y) < (pressed.touch ? 9 : 4)) return;
    if (pressed.touch) {
      clearTimeout(pressed.timer);
      press.current = null;
      return;
    }
    e.currentTarget.setPointerCapture(pressed.pointerId);
    suppressClick.current = true;
    if (pressed.start) update({ ...pressed.start, ...point(pressed.start, e.clientX, e.clientY), copy });
  };
  const release = (done: boolean, at?: { x: number; y: number }) => {
    const from = swipe.current;
    swipe.current = null;
    if (from && done && at && !dragging.current && Math.abs(at.x - from.x) > SWIPE && Math.abs(at.x - from.x) > 2 * Math.abs(at.y - from.y)) {
      suppressClick.current = true;
      go(addDays(date, at.x < from.x ? turn.days : -turn.days));
    }
    clearTimeout(press.current?.timer);
    const held = press.current;
    press.current = null;
    const now = dragging.current;
    if (now) {
      suppressClick.current = true;
      update(null);
      const slot = slotOf(now);
      const column = columns[columnOf(now)]!;
      const { date: day, bin } = now.under;
      const put = (block: WorkBlock, next: Place) => (now.copy ? onCopy(block, next) : move(block, next));
      if (done && now.block && bin) onRemove(now.block);
      else if (done && now.block && day) put(now.block, { start: now.block.start, end: now.block.end, userId: now.block.userId, date: day });
      else if (done && now.taskId && day) onPlace(now.taskId, day);
      else if (done && !slot) go(began.current);
      else if (done && slot && column.canEdit) {
        const next = { ...slot, date: column.date, userId: column.userId };
        // Dengan jari: ditahan lalu dilepas di tempat yang sama berarti minta menunya.
        if (now.block && held?.touch && same(now.block, next)) menu.open({ kind: "jam", block: now.block }, held);
        else if (now.block) put(now.block, next);
        else onCreate(column, slot, now.taskId);
      }
    }
    // Klik yang menyusul geseran bukan perintah membuka jadwal.
    setTimeout(() => (suppressClick.current = false), 0);
  };
  const move = (block: WorkBlock, next: Place) => {
    if (same(block, next)) return;
    setSettled({ ...block, ...next });
    onChange(block, next);
  };
  const onClick = (e: React.MouseEvent) => {
    if (suppressClick.current) return e.stopPropagation();
    if ((e.target as HTMLElement).closest("[data-centang]")) return;
    const { block, inGrid } = find(e.target);
    if (block) return block.task ? onOpen(block, besides((e.target as HTMLElement).closest("[data-block]")!, { x: e.clientX, y: e.clientY })) : undefined;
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
      return onOpen(block, besides(e.target as HTMLElement));
    }
    if (!mayMove(block)) return;
    if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      return onRemove(block);
    }
    const days = (e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0) * (e.shiftKey ? 7 : 1);
    if (days) {
      e.preventDefault();
      const next = addDays(block.date, days);
      refocus.current = block.id;
      move(block, { start: block.start, end: block.end, userId: block.userId, date: next });
      if (!columns.some((c) => c.date === next)) go(next);
      return;
    }
    const by = e.key === "ArrowDown" ? SNAP : e.key === "ArrowUp" ? -SNAP : 0;
    if (!by) return;
    e.preventDefault();
    move(block, { ...dragSlot(block, e.shiftKey ? "end" : "move", by), date: block.date, userId: block.userId });
  };

  const placed = settled ? [...blocks.filter((b) => b.id !== settled.id), settled] : blocks;
  const ghost = drag && slotOf(drag);
  const hours = Array.from({ length: 24 }, (_, i) => i);
  const [workStart, workEnd] = [toMinutes(work.start), toMinutes(work.end)];
  /** Hari ini baru perlu dibedakan kalau ada hari lain di sebelahnya. */
  const mixed = hasToday && columns.some((c) => !c.today);
  const carrying = drag?.part === "move" || drag?.part === "task" ? drag : null;
  const target = ghost ? { ...ghost, date: columns[columnOf(drag)]!.date } : drag?.block && drag.under.date ? { ...drag.block, date: drag.under.date } : null;
  /** Yang dibawa sudah dijalani, jadi bisa dilanjutkan. Baru benar dilanjutkan kalau Ctrl ditahan. */
  const resumable = Boolean(drag?.block && target && isContinuing(drag.block, target, now));
  /** Keterangan di samping kursor, saat yang dibawa sedang tidak di atas jamnya. */
  const note = !carrying || ghost
    ? null
    : carrying.under.bin
      ? "Lepas untuk mengosongkan jamnya"
      : carrying.under.date
        ? `${carrying.copy ? (resumable ? "Lanjutkan" : "Salin ke") : "Ke"} ${mediumDate(carrying.under.date)}${carrying.block ? `, ${carrying.block.start}` : ", jam kosong pertama"}`
        : "Lepas untuk batal";

  return (
    <div
      ref={root}
      className={cn("flex min-h-0 flex-1 flex-col select-none lg:flex-row", drag && (drag.part === "start" || drag.part === "end" ? "**:cursor-ns-resize!" : "**:cursor-grabbing!"))}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={(e) => release(true, { x: e.clientX, y: e.clientY })}
      onPointerCancel={() => release(false)}
      onClickCapture={(e) => suppressClick.current && !carry.pressing() && e.stopPropagation()}
      onClick={onClick}
      onKeyDown={onKeyDown}
      onContextMenu={(e) => press.current?.touch && e.preventDefault()}
    >
      <div className="relative order-2 flex min-h-0 min-w-0 flex-1 lg:order-1">
      {carrying && (
        <>
          <Edge side="left" name={turn.back} onTurn={() => go(addDays(date, -turn.days))} />
          <Edge side="right" name={turn.next} onTurn={() => go(addDays(date, turn.days))} />
        </>
      )}
      <div ref={scroller} className={cn("thin-scroll isolate min-h-0 min-w-0 flex-1 overflow-auto", columns.length === 1 && "touch-pan-y")}>
        <div className="min-w-full" style={{ width: columns.length > 1 ? `max(100%, ${3 + columns.length * 7}rem)` : "100%" }}>
          <div className="bg-background sticky top-0 z-30 flex border-b">
            <div data-angka-jam="" className="bg-background sticky left-0 z-10 w-12 shrink-0" />
            {columns.map((c) => (
              <div key={c.key} className={cn("group/kepala min-w-0 flex-1 border-l", c.past && "text-muted-foreground")} {...(c.today ? { "data-hari-ini": "" } : {})}>
                <div className={cn("h-full border-t-2 px-2 py-1.5", c.today && mixed ? "border-brand bg-brand/14 dark:bg-brand/24" : "border-transparent")}>{c.head}</div>
              </div>
            ))}
          </div>
          <div className="flex" style={{ height: 24 * hour() }}>
            <div aria-hidden className="bg-background text-muted-foreground sticky left-0 z-20 w-12 shrink-0 text-right text-[0.6875rem] tabular-nums">
              {hours.slice(1).map((h) => (
                <span key={h} className={cn("absolute right-2 -translate-y-1/2", hasToday && Math.abs(h * 60 - now.minutes) < 16 && "invisible")} style={{ top: h * hour() }}>
                  {String(h).padStart(2, "0")}:00
                </span>
              ))}
              {hasToday && (
                <span className="bg-brand text-background absolute right-1 -translate-y-1/2 rounded px-1 font-semibold" style={{ top: px(now.minutes) }}>
                  {toClock(now.minutes)}
                </span>
              )}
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
                    className={cn("relative min-w-0 flex-1 border-l", c.canEdit && "cursor-copy", c.today && mixed ? "bg-brand/8 dark:bg-brand/13" : c.off && "bg-foreground/[0.045]")}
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
                      return <Block key={b.id} block={b} lane={lane} of={of} clash={overlapping(own, b).length > 0} movable={mayMove(b)} lifted={b.id === drag?.block?.id && !drag.copy} now={now} />;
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
                        <span className="text-muted-foreground">
                          {drag!.copy && drag!.block && (resumable ? "Lanjutan " : "Salinan ")}
                          {drag!.block?.task?.title ?? drag!.title}
                        </span>
                      </div>
                    )}
                    {hasToday && !c.today && <div aria-hidden className="bg-brand/35 pointer-events-none absolute inset-x-0 h-px" style={{ top: px(now.minutes) }} />}
                    {c.today && (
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
      </div>
      {side}
      {note && <Carried x={pointer.current.x} y={pointer.current.y} title={carrying!.block?.task?.title ?? carrying!.title ?? ""} note={note} />}
      {resumable && <HoldHint held={drag!.copy} />}
    </div>
  );
}

/** Tepi yang membalik ke minggu atau hari sebelahnya selama kursor yang membawa sesuatu diam di sana. */
export function Edge({ side, name, onTurn }: { side: "left" | "right"; name: string; onTurn: () => void }) {
  const Arrow = side === "left" ? ChevronLeft : ChevronRight;
  return (
    <button
      type="button"
      tabIndex={-1}
      data-tahan=""
      onClick={onTurn}
      className={cn(
        "group/tepi text-brand border-brand/40 data-menunggu:bg-background/85 absolute inset-y-0 z-40 flex w-9 flex-col items-center gap-2 border-dashed pt-4 text-xs font-medium",
        // Yang kiri menumpang di angka jamnya, jadi keterangannya baru muncul saat dituju.
        side === "left" ? "left-0 border-r" : "bg-background/85 right-0 border-l",
      )}
    >
      <Arrow className="size-5" />
      <span className={cn("[writing-mode:vertical-rl]", side === "left" && "opacity-0 group-data-menunggu/tepi:opacity-100")}>{name}</span>
    </button>
  );
}
export const isCopyKey = (e: { key: string }) => e.key === "Control" || e.key === "Alt";
/** Muncul hanya selama jam yang sudah dijalani digeser ke nanti: satu-satunya saat tombolnya perlu diingat. */
export function HoldHint({ held }: { held: boolean }) {
  return (
    <p
      role="status"
      className={cn(
        "bg-popover text-popover-foreground pointer-events-none fixed bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-full border px-3.5 py-2 text-xs whitespace-nowrap shadow-lg pointer-coarse:hidden",
        held && "border-brand",
      )}
    >
      {held ? (
        "Dilanjutkan. Jam lamanya tetap tercatat"
      ) : (
        <>
          Sudah sempat dikerjakan? Tahan <kbd className="bg-secondary rounded border px-1 font-sans font-medium">Ctrl</kbd> untuk melanjutkan
        </>
      )}
    </p>
  );
}
/** Yang sedang dibawa, menempel di kursor. */
export function Carried({ x, y, title, note }: { x: number; y: number; title: string; note: string }) {
  return (
    <div className="kartu-dibawa bg-card border-brand pointer-events-none fixed z-50 w-52 rounded-md border px-2 py-1.5 text-xs" style={{ left: Math.min(x + 12, window.innerWidth - sized(216)), top: y + 14 }}>
      <span className="block truncate font-medium">{title}</span>
      <span className="text-brand block tabular-nums">{note}</span>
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
  now: { date: string; minutes: number };
}
function Block({ block, lane, of, clash, movable, lifted, now }: BlockProps) {
  const { task } = block;
  const [start, end] = [toMinutes(block.start), toMinutes(block.end)];
  const height = Math.max(px(end - start) - 2, sized(16));
  const [tall, roomy] = [height >= sized(30), height >= sized(46)];
  const time = `${block.start}–${block.end}`;
  const current = block.date === now.date && start <= now.minutes && now.minutes < end;
  const past = hasEnded(block, now);
  const record = isRecord(block, past);
  const late = lateSession(block, now);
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
      aria-label={`${time}, ${task.title}, ${task.projectName}${clash ? ", bertumpuk" : ""}${task.done ? ", selesai" : record ? `, dilanjutkan ${nextText(block.next!)}` : ""}${late ? `, ${lateText(late)}` : ""}`}
      aria-description={movable ? "Panah atas atau bawah menggeser 15 menit, kiri atau kanan sehari, Shift dan kanan seminggu, Shift dan bawah mengubah lamanya, Delete menghapus" : undefined}
      title={`${time} ${task.title}`}
      className={cn(
        "group/blok @container/jam bg-card focus-visible:ring-ring/50 absolute z-[5] flex overflow-hidden rounded-md border text-left text-xs leading-tight outline-none [-webkit-touch-callout:none] focus-visible:ring-[3px]",
        movable ? "cursor-grab" : "cursor-pointer",
        current && "border-brand ring-brand ring-1",
        clash && "border-destructive",
        // Yang sudah lewat tapi belum dicentang tetap cukup jelas, karena masih perlu diurus.
        task.done ? "opacity-55 hover:opacity-100 focus-visible:opacity-100" : record ? "opacity-70 hover:opacity-100 focus-visible:opacity-100" : past && "opacity-80 hover:opacity-100 focus-visible:opacity-100",
        lifted && "opacity-35",
      )}
      style={style}
    >
      <span className={cn("absolute inset-0 opacity-12 dark:opacity-20", DOT[task.projectColor])} aria-hidden />
      <span className={cn("relative w-1 shrink-0", DOT[task.projectColor])} aria-hidden />
      {/* Kalau baloknya sempit karena berdempetan, judulnya pindah ke bawah centangnya. */}
      <div className={cn("flex min-w-0 flex-1", roomy && "@max-[5rem]/jam:flex-col")}>
        {height >= sized(20) && <SessionTick block={block} ended={past} className={cn("ml-1.5", tall ? "mt-1" : "self-center", !roomy && "@max-[5rem]/jam:hidden")} />}
        <span className={cn("@container relative min-w-0 flex-1 px-1.5 @max-[5rem]/jam:w-full @max-[5rem]/jam:px-1", tall ? "py-1" : "flex items-center gap-1.5")}>
          <span className={cn("block truncate font-medium", height >= sized(62) && "line-clamp-2 whitespace-normal", task.done && "text-muted-foreground line-through")}>
            {late && <LateMark due={late} className="mr-1 align-[-0.125em]" />}
            {task.title}
          </span>
          {(tall || of === 1) && (
            <span className={cn("block truncate tabular-nums", !tall && "hidden @[9.5rem]:block", roomy && height < sized(80) && "@max-[5rem]/jam:hidden", of > 1 && "text-[0.6875rem] tracking-tight", clash ? "text-destructive" : "text-muted-foreground")}>
              {time}
              {current && <span className="text-brand hidden font-medium @[9.5rem]:inline"> · sisa {formatDuration(end - now.minutes)}</span>}
            </span>
          )}
          {height >= sized(76) && <span className="text-muted-foreground block truncate @max-[5rem]/jam:hidden">{task.projectName}</span>}
        </span>
      </div>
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
