import type { Column, LabelColor, TaskCard } from "@karsa/shared";
import {
  defaultDropAnimationSideEffects,
  DndContext,
  DragOverlay,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  useDraggable,
  useSensor,
  useSensors,
  type Active,
  type DragMoveEvent,
  type DropAnimation,
  type KeyboardCoordinateGetter,
} from "@dnd-kit/core";
import { cn } from "cn";
import { Plus } from "lucide-react";
import { memo, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { families } from "@/lib/board-view";
import { nearestSlot, place, sameSlot, shownPosition, slotOf, type Order, type Slot } from "@/lib/board-order";
import { useTaskEdit } from "@/lib/queries";
import { textScale } from "@/lib/text-size";
import { rememberUndo, toastUndo } from "@/lib/undo";
import { CardSubtasks, SubtaskToggle } from "./card-subtasks";
import { ColumnGlyph } from "./common";
import { calm, EASE, Flip } from "./flip";
import { MoreButton, useQuickMenu } from "./quick-menu";
import { TaskCardBody } from "./task-card";

/** Keterangan asal di kartunya, kalau papannya memuat beberapa proyek. */
export interface CardSource {
  name: string;
  color: LabelColor;
}
interface Props {
  /** Di papan satu proyek, lajurnya adalah kolom proyek itu. */
  lanes: Column[];
  /** Sebelum disaring, untuk subtugas di dalam kartunya. */
  everyTask: TaskCard[];
  /** Sudah disaring dan diurutkan. */
  tasks: TaskCard[];
  canEdit: boolean;
  /** false kalau sedang diurutkan otomatis; geser hanya mengganti kolom. */
  manual: boolean;
  /** Kolom proyek tugas itu. */
  columnsOf: (task: TaskCard) => Column[];
  /** Lajur sebuah kolom. Hanya untuk papan yang lajurnya gabungan kolom beberapa proyek. */
  laneOf?: (column: Column) => string;
  sourceOf?: (task: TaskCard) => CardSource;
  /** Keterangan kecil di sebelah jumlahnya. */
  noteOf?: (lane: Column) => string | undefined;
  onAdd: (laneId: string) => void;
  onOpen: (id: string) => void;
}
const sameId = (column: Column) => column.id;

/** Jarak antarkartu, sama dengan `gap-1.5` di daftarnya. */
const gap = () => 6 * textScale();
/** Seberapa dekat ke tepi layar HP sebelum papan pindah ke kolom sebelahnya, dan jedanya. */
const EDGE = 36;
const EDGE_WAIT = 350;
const EDGE_NEXT = 900;
/** Geseran sependek ini hanya jari yang bergetar. */
const STILL = 10;
const coarse = () => window.matchMedia("(pointer: coarse)").matches;

const landing: DropAnimation = {
  duration: 200,
  easing: EASE,
  // Kartu aslinya baru terlihat setelah yang dibawa sampai di tempatnya.
  sideEffects: defaultDropAnimationSideEffects({ styles: { active: { opacity: "0" } }, className: { dragOverlay: "mendarat" } }),
};

/** Letak jari atau kursor di layar. null saat digeser dengan papan ketik. */
function pointerX(active: Active, start: Event): number | null {
  const point = "touches" in start ? (start as TouchEvent).touches[0] : "clientX" in start ? (start as MouseEvent) : undefined;
  const { initial, translated } = active.rect.current;
  return point && initial && translated ? translated.left + point.clientX - initial.left : null;
}

export function BoardLayout({ lanes, everyTask, tasks: visible, canEdit, manual, columnsOf, laneOf = sameId, sourceOf, noteOf, onAdd, onOpen }: Props) {
  // Subtugas tampil di dalam kartu induknya. Yang jadi kartu sendiri hanya kalau induknya tidak ada di papan ini.
  const tasks = useMemo(() => families(visible).map((f) => f.task), [visible]);
  const byId = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks]);
  const family = useMemo(() => {
    const titles = new Map(everyTask.map((t) => [t.id, t.title]));
    const subtasks = new Map(families(everyTask).map((f) => [f.task.id, f.subtasks]));
    return { titles, subtasks };
  }, [everyTask]);
  const [opened, setOpened] = useState<string[]>([]);
  const toggle = useCallback((id: string) => setOpened((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id])), []);
  const columnOf = (task: TaskCard) => columnsOf(task).find((c) => c.id === task.columnId);
  const saved = useMemo<Order>(() => {
    const order: Order = Object.fromEntries(lanes.map((l) => [l.id, []]));
    for (const task of tasks) {
      const column = columnOf(task);
      if (column) order[laneOf(column)]?.push(task.id);
    }
    return order;
  }, [lanes, tasks]); // eslint-disable-line react-hooks/exhaustive-deps
  /** Kolom yang dituju di lajur itu. undefined = proyek tugasnya tidak punya kolom di sana. */
  const target = (id: string, laneId: string) => {
    const task = byId.get(id)!;
    const now = columnOf(task);
    return now && laneOf(now) === laneId ? now : columnsOf(task).find((c) => laneOf(c) === laneId);
  };
  const [carried, setCarried] = useState<{ id: string; slot: Slot } | null>(null);
  /** Susunan setelah dilepas, dipakai sampai data yang sudah diubah tampil. Tanpa ini kartunya sempat kembali ke tempat lama. */
  const [landed, setLanded] = useState<{ order: Order; from: Order } | null>(null);
  const order = carried ? place(saved, carried.id, carried.slot) : landed?.from === saved ? landed.order : saved;

  const frame = useRef<HTMLDivElement>(null);
  const slot = useRef<Slot | null>(null);
  const justDragged = useRef(false);
  const finger = useRef<number | null>(null);
  const edit = useTaskEdit();
  const menu = useQuickMenu();

  // Di HP papan pindah satu kolom setiap jari berhenti di tepi. Gulir yang terus mengalir membuat kartu jatuh di kolom yang salah.
  const carrying = carried !== null;
  useEffect(() => {
    if (!carrying || !coarse()) return;
    let since = 0;
    let next = 0;
    const timer = setInterval(() => {
      const box = frame.current;
      const x = finger.current;
      if (!box || x === null) return;
      const side = x < EDGE ? -1 : x > box.clientWidth - EDGE ? 1 : 0;
      const now = performance.now();
      if (!side) since = 0;
      else if (!since) since = now;
      else if (now - since > EDGE_WAIT && now > next) {
        next = now + EDGE_NEXT;
        const width = (box.querySelector<HTMLElement>("section")?.offsetWidth ?? 300) + 12;
        box.scrollBy({ left: side * width, behavior: calm() ? "instant" : "smooth" });
      }
    }, 80);
    return () => clearInterval(timer);
  }, [carrying]);

  const lane = (columnId: string) => frame.current?.querySelector<HTMLElement>(`[data-lane="${columnId}"]`) ?? null;
  /** Kartu lain di kolom itu, menurut susunan yang tersimpan. */
  const others = (columnId: string, id: string) => (saved[columnId] ?? []).filter((x) => x !== id);
  const heights = (list: HTMLElement, ids: string[]) => ids.map((x) => list.querySelector<HTMLElement>(`[data-flip="${x}"]`)?.offsetHeight ?? 0);
  /** Puncak kartu pertama di layar, ikut bergeser saat daftarnya digulir. */
  const listTop = (list: HTMLElement) => list.getBoundingClientRect().top - list.scrollTop;

  /** Kalau diurutkan otomatis, celahnya mengikuti urutan itu, bukan letak tangan. */
  const sortedIndex = (columnId: string, id: string) => {
    const rank = new Map(tasks.map((t, i) => [t.id, i]));
    return others(columnId, id).filter((x) => rank.get(x)! < rank.get(id)!).length;
  };

  const findSlot = (event: Pick<DragMoveEvent, "active" | "activatorEvent">): Slot | null => {
    const rect = event.active.rect.current.translated;
    if (!rect) return null;
    const id = String(event.active.id);
    const pointer = pointerX(event.active, event.activatorEvent);
    finger.current = pointer;
    const x = pointer ?? rect.left + rect.width / 2;
    let found: { columnId: string; list: HTMLElement; away: number } | null = null;
    for (const { id: columnId } of lanes) {
      const list = lane(columnId);
      if (!list || !target(id, columnId)) continue;
      const { left, right } = list.getBoundingClientRect();
      const away = x < left ? left - x : x > right ? x - right : 0;
      if (!found || away < found.away) found = { columnId, list, away };
    }
    if (!found) return null;
    const { columnId, list } = found;
    if (!manual) return { columnId, index: sortedIndex(columnId, id) };
    return { columnId, index: nearestSlot(heights(list, others(columnId, id)), gap(), rect.top - listTop(list)) };
  };

  /** Panah atas-bawah memindah satu tempat, kiri-kanan ke kolom sebelahnya. */
  const step: KeyboardCoordinateGetter = (event, { active, currentCoordinates }) => {
    const now = slot.current;
    const id = String(active);
    if (!now) return;
    const open = lanes.filter((l) => target(id, l.id));
    const at = open.findIndex((l) => l.id === now.columnId);
    let next = now;
    if (event.code === "ArrowUp") next = { ...now, index: now.index - 1 };
    else if (event.code === "ArrowDown") next = { ...now, index: now.index + 1 };
    else if (event.code === "ArrowLeft") next = { ...now, columnId: open[at - 1]?.id ?? now.columnId };
    else if (event.code === "ArrowRight") next = { ...now, columnId: open[at + 1]?.id ?? now.columnId };
    else return;
    event.preventDefault();
    const list = lane(next.columnId);
    if (!list) return currentCoordinates;
    const sizes = heights(list, others(next.columnId, id));
    const index = manual ? Math.min(Math.max(next.index, 0), sizes.length) : sortedIndex(next.columnId, id);
    lane(next.columnId)?.scrollIntoView({ block: "nearest", inline: "nearest" });
    return { x: list.getBoundingClientRect().left + gap(), y: listTop(list) + sizes.slice(0, index).reduce((sum, h) => sum + h + gap(), 0) };
  };

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 5 } }),
    // Di HP harus ditahan sebentar, supaya menggulir papan tidak dikira menggeser kartu.
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 8 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: step,
      // Enter tetap membuka tugas; hanya Spasi yang mengangkat kartu.
      keyboardCodes: { start: ["Space"], cancel: ["Escape"], end: ["Space", "Enter"] },
    }),
  );

  const drop = (id: string, to: Slot | null) => {
    setCarried(null);
    slot.current = null;
    finger.current = null;
    justDragged.current = true;
    setTimeout(() => (justDragged.current = false), 0);
    const from = slotOf(saved, id);
    if (!to || !from || sameSlot(from, to) || (!manual && from.columnId === to.columnId)) return;
    const next = place(saved, id, to);
    setLanded({ order: next, from: saved });
    const list = next[to.columnId]!;
    const task = byId.get(id)!;
    const [origin, column] = [columnOf(task)!, target(id, to.columnId)!];
    const beforeId = manual ? (list[to.index + 1] ?? null) : null;
    const shown = (c: Column) => ({ columnId: c.id, columnName: c.name, columnIcon: c.icon });
    const moveTo = (columnId: string, before: string | null) => api.post(`/tasks/${id}/move`, { columnId, beforeId: before });
    edit.mutate({
      id,
      show: {
        ...shown(column),
        done: column.isDone,
        blocked: task.blocked && !column.isDone,
        ...(manual && { position: shownPosition(everyTask, column.id, byId.get(list[to.index - 1] ?? "")?.position, beforeId ? byId.get(beforeId)?.position : undefined) }),
      },
      // Tanpa urutan sendiri, servernya yang memilih tempatnya: yang baru selesai di atas, lainnya di bawah.
      send: () => (manual ? moveTo(column.id, beforeId) : api.patch(`/tasks/${id}`, { columnId: column.id })),
    });
    const after = everyTask.filter((t) => t.columnId === origin.id && t.id !== id && t.position > task.position).sort((a, b) => a.position - b.position)[0];
    const undo = () =>
      edit.mutate({
        id,
        show: { ...shown(origin), done: task.done, position: task.position, blocked: task.blocked },
        send: () => moveTo(origin.id, after?.id ?? null),
      });
    // Di layar kecil kolom tujuannya mudah meleset, jadi langsung disebut dan bisa dibatalkan. Begitu juga kalau nama kolomnya lain dari lajurnya.
    const early = task.blocked && column.isDone;
    const renamed = column.name !== lanes.find((l) => l.id === to.columnId)!.name;
    if (from.columnId !== to.columnId && (coarse() || early || renamed))
      toastUndo(`Dipindah ke ${column.name}`, undo, early ? { description: "Tugas yang ditunggunya belum selesai." } : {});
    else rememberUndo(undo);
  };

  const whereNow = () => {
    const column = lanes.find((l) => l.id === slot.current?.columnId);
    return column && slot.current ? `${column.name}, urutan ${slot.current.index + 1}` : "";
  };
  const titleOf = (active: Active) => byId.get(String(active.id))?.title ?? "Tugas";
  const open = useRef(onOpen);
  useEffect(() => {
    open.current = onOpen;
  });
  const openCard = useCallback((id: string) => {
    if (!justDragged.current) open.current(id);
  }, []);

  const active = carried && byId.get(carried.id);
  const contentOf = (task: TaskCard) => ({
    task,
    parent: task.parentId ? family.titles.get(task.parentId) : undefined,
    subtasks: opened.includes(task.id) ? family.subtasks.get(task.id) : undefined,
    columns: columnsOf(task),
    source: sourceOf?.(task).name,
    color: sourceOf?.(task).color,
    canEdit,
  });
  return (
    <DndContext
      sensors={canEdit ? sensors : []}
      autoScroll={{ canScroll: (box) => box !== frame.current || !coarse() }}
      accessibility={{
        screenReaderInstructions: {
          draggable: "Tekan Enter untuk membuka tugas. Tekan Spasi untuk mengangkatnya, panah untuk memindahkan, Spasi lagi untuk menaruh, Esc untuk batal.",
        },
        announcements: {
          onDragStart: ({ active: a }) => `${titleOf(a)} diangkat. ${whereNow()}`,
          onDragMove: () => whereNow(),
          onDragOver: () => undefined,
          onDragEnd: ({ active: a }) => `${titleOf(a)} ditaruh.`,
          onDragCancel: ({ active: a }) => `${titleOf(a)} kembali ke tempat semula.`,
        },
      }}
      onDragStart={({ active: a }) => {
        const id = String(a.id);
        const from = slotOf(saved, id);
        slot.current = from;
        if (from) setCarried({ id, slot: from });
        navigator.vibrate?.(10);
      }}
      onDragMove={(event) => {
        const next = findSlot(event);
        if (!next || sameSlot(next, slot.current)) return;
        slot.current = next;
        setCarried({ id: String(event.active.id), slot: next });
      }}
      onDragEnd={({ active: a, activatorEvent: start, delta }) => {
        // Dengan jari: ditahan lalu dilepas di tempat yang sama berarti minta menunya.
        const touch = "touches" in start && Math.hypot(delta.x, delta.y) < STILL ? (start as TouchEvent).touches[0] : undefined;
        drop(String(a.id), touch ? null : slot.current);
        if (touch) menu.open({ kind: "tugas", id: String(a.id) }, { x: touch.clientX, y: touch.clientY });
      }}
      onDragCancel={({ active: a }) => drop(String(a.id), null)}
    >
      <div
        ref={frame}
        className={cn(
          "thin-scroll flex min-h-0 flex-1 overflow-x-auto p-3 sm:snap-none",
          // Kuncian per kolom di HP akan melawan gulir otomatis selagi kartu dibawa.
          !carried && "snap-x snap-mandatory",
        )}
      >
        <Flip
          className="flex min-h-0 min-w-max flex-1 gap-3 sm:min-w-[max(100%,calc(var(--kolom)*16.75rem-0.75rem))]"
          style={{ "--kolom": lanes.length } as CSSProperties}
        >
          {lanes.map((column) => (
            <Lane
              key={column.id}
              column={column}
              note={noteOf?.(column)}
              closed={carried !== null && !target(carried.id, column.id)}
              ids={order[column.id] ?? []}
              byId={byId}
              canEdit={canEdit}
              carriedId={carried?.id ?? null}
              target={carried?.slot.columnId === column.id}
              contentOf={contentOf}
              onAdd={onAdd}
              onOpen={openCard}
              onToggle={toggle}
            />
          ))}
        </Flip>
      </div>
      <DragOverlay dropAnimation={calm() ? null : landing} zIndex={40}>
        {active && (
          // Pembungkusnya tidak miring, karena letak mendaratnya diukur dari sini.
          <div>
            <div className="kartu-dibawa bg-card cursor-grabbing rounded-lg border p-3">
              <CardContent {...contentOf(active)} />
            </div>
          </div>
        )}
      </DragOverlay>
    </DndContext>
  );
}

function Lane({
  column,
  note,
  closed,
  ids,
  byId,
  canEdit,
  carriedId,
  target,
  contentOf,
  onAdd,
  onOpen,
  onToggle,
}: {
  column: Column;
  note: string | undefined;
  /** Kartu yang sedang dibawa tidak bisa ditaruh di sini. */
  closed: boolean;
  ids: string[];
  byId: Map<string, TaskCard>;
  canEdit: boolean;
  carriedId: string | null;
  target: boolean;
  contentOf: (task: TaskCard) => Content;
  onAdd: (laneId: string) => void;
  onOpen: (id: string) => void;
  onToggle: (id: string) => void;
}) {
  return (
    <section
      aria-label={column.name}
      data-kolom={column.id}
      className={cn(
        "bg-lane flex max-h-full w-[84vw] max-w-80 shrink-0 snap-center flex-col rounded-xl transition-[box-shadow,opacity] sm:w-auto sm:min-w-64 sm:flex-1",
        target && "ring-ring/45 ring-1 ring-inset",
        closed && "opacity-45",
      )}
    >
      <header className="flex h-11 shrink-0 items-center gap-2 px-3">
        <ColumnGlyph icon={column.icon} />
        <h2 className="truncate text-[0.8125rem] font-semibold">{column.name}</h2>
        <span className="text-muted-foreground text-xs tabular-nums">{ids.length}</span>
        {note && <span className="text-muted-foreground truncate text-xs">· {note}</span>}
        {canEdit && (
          <Button
            variant="ghost"
            size="icon-xs"
            className="text-muted-foreground ml-auto"
            aria-label={`Tambah tugas di ${column.name}`}
            onClick={() => onAdd(column.id)}
          >
            <Plus className="size-4" />
          </Button>
        )}
      </header>
      <div data-lane={column.id} className="thin-scroll flex min-h-20 flex-1 flex-col gap-1.5 overflow-y-auto px-1.5 pb-2">
        {ids.map((id) => {
          const task = byId.get(id);
          return task && <Card key={id} {...contentOf(task)} carried={id === carriedId} onOpen={onOpen} onToggle={onToggle} />;
        })}
      </div>
    </section>
  );
}

interface Content {
  task: TaskCard;
  /** Judul induknya, untuk subtugas yang jadi kartu sendiri. */
  parent: string | undefined;
  /** Ada isinya kalau daftar subtugasnya sedang dibuka. */
  subtasks: TaskCard[] | undefined;
  columns: Column[];
  source: string | undefined;
  color: LabelColor | undefined;
  canEdit: boolean;
}
interface CardActions {
  onOpen?: (id: string) => void;
  onToggle?: (id: string) => void;
}
function CardContent({ task, parent, subtasks, columns, source, color, canEdit, onOpen, onToggle }: Content & CardActions) {
  return (
    <>
      <TaskCardBody
        task={task}
        parent={parent}
        {...(source && color ? { source: { name: source, color } } : {})}
        action={onOpen && <MoreButton id={task.id} />}
        subtasks={<SubtaskToggle task={task} open={subtasks !== undefined} {...(onToggle ? { onToggle } : {})} />}
      />
      {subtasks && <CardSubtasks items={subtasks} columns={columns} canEdit={canEdit} onOpen={(id) => onOpen?.(id)} />}
    </>
  );
}

const Card = memo(function Card({
  carried,
  ...content
}: Content &
  Required<CardActions> & {
    /** Sedang dibawa: di sini hanya tersisa celahnya. */
    carried: boolean;
  }) {
  const { task, onOpen } = content;
  const disabled = !content.canEdit;
  const { setNodeRef, listeners, attributes } = useDraggable({ id: task.id, disabled });
  return (
    <div
      ref={setNodeRef}
      data-flip={task.id}
      data-tugas={task.id}
      {...(disabled ? {} : { "data-seret": "" })}
      {...(carried ? { "data-flip-off": "" } : {})}
      {...attributes}
      {...listeners}
      role="button"
      aria-disabled={undefined}
      aria-roledescription={disabled ? undefined : "tugas yang bisa digeser"}
      tabIndex={0}
      onClick={() => onOpen(task.id)}
      onKeyDown={(e) => {
        // Tombol di dalam kartu mengurus Enter dan Spasinya sendiri.
        if (e.target !== e.currentTarget) return;
        if (e.key === "Enter" && !carried) onOpen(task.id);
        else listeners?.onKeyDown?.(e);
      }}
      className={cn(
        "group/tugas bg-card hover:border-ring/50 focus-visible:ring-ring/50 shrink-0 rounded-lg border p-3 text-left shadow-xs outline-none select-none [-webkit-touch-callout:none] focus-visible:ring-[3px]",
        carried && "bg-accent/70 border-ring/40 border-dashed shadow-none *:invisible",
      )}
    >
      <CardContent {...content} />
    </div>
  );
});
