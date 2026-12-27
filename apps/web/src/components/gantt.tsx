import {
  addDays,
  dailyLoad,
  diffDays,
  joinOverlaps,
  readCalendar,
  type AwayDay,
  type Column,
  type LabelColor,
  type PlannedHours,
  type WorkCalendar,
  type Workdays,
} from "@karsa/shared";
import { cn } from "cn";
import { CalendarPlus, ChevronDown, ChevronLeft, ChevronRight, CornerDownRight, Plus, TriangleAlert } from "lucide-react";
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from "react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useStored } from "@/hooks/use-stored";
import { dateRange, mediumDate, shortDate } from "@/lib/format";
import {
  arrowHead,
  crowdedSpans,
  daysIn,
  dragSpan,
  edgeSpeed,
  findWaits,
  ganttRange,
  guessDays,
  linkPath,
  loadParts,
  PAST_LIMIT,
  pastTasks,
  rowOrder,
  span,
  toDates,
  type Dates,
  type GanttTask,
  type LoadPart,
  type Part,
  type RowOrder,
  type Span,
} from "@/lib/gantt";
import { sized } from "@/lib/text-size";
import { AvatarStack, ColumnGlyph, DOT, EmptyState, UserAvatar } from "./common";
import { calm } from "./flip";
import { Segmented } from "./form";
import { cellOf, DaysOff, GanttHeader, headerHeight, HeaderRange, ZOOMS, type Zoom } from "./gantt-header";
import { RangePicker } from "./pickers";
import { useQuickMenu } from "./quick-menu";
import { Waiting } from "./task-card";

const ZOOM_LABEL: Record<Zoom, string> = { hari: "Hari", minggu: "Minggu", bulan: "Bulan" };
const rowHeight = () => sized(40);
/** Berapa hari ditambahkan setiap tepi garis waktu hampir tercapai, dan batas totalnya. */
const MORE = 35;
const MOST = 730;
/** Lebar tepi yang membuat garis waktu bergulir sendiri, dan berapa lama kursor harus diam di situ dulu. */
const EDGE = 40;
const EDGE_WAIT = 400;
/** Jari harus ditahan selama ini di balok, supaya menggulir tidak dikira menggeser jadwal. */
const HOLD = 280;
/** Berapa orang yang deret bebannya langsung terlihat. */
const PEOPLE = 5;

type ColumnInfo = Pick<Column, "id" | "name" | "icon">;
export interface GanttGroup {
  id: string;
  name: string;
  color: LabelColor;
}
/** Yang dibutuhkan untuk menilai apakah pekerjaan seseorang bertumpuk. */
export interface Crowd {
  hours: PlannedHours[];
  /** Pemilik tugas yang belum ada orangnya, kalau timnya hanya satu orang. */
  alone: string | undefined;
  /** Orang yang sedang disaring. */
  picked: string[];
  onPick: (userId: string) => void;
}

interface Props {
  tasks: GanttTask[];
  /** Semua tugas sebelum disaring, supaya bentrok dengan tugas yang sedang disembunyikan tetap diketahui. */
  everyTask?: GanttTask[];
  /** Pasangan "from menghalangi to". Garisnya hanya digambar kalau kedua baloknya tampil. */
  links?: { from: string; to: string }[];
  columns?: ColumnInfo[];
  /** Baris judul per proyek, untuk Gantt yang memuat beberapa proyek. */
  groups?: GanttGroup[];
  /** Kalau diisi, beban tiap orang tampil di atas dan hari yang bertumpuk ditandai. */
  crowd?: Crowd;
  calendar: WorkCalendar;
  today: string;
  /** id orang ke namanya. Tidak diisi di halaman klien. */
  people?: Map<string, string>;
  away?: AwayDay[];
  onOpen?: (id: string) => void;
  /** Kalau diisi, jadwal bisa diatur langsung di sini. */
  onChange?: (task: GanttTask, dates: Dates) => void;
  onCreate?: (dates: Partial<Dates>) => void;
}

/** id null = baris "Tugas baru". `grab` dan `at` dalam hari sejak hari ini, boleh pecahan. */
interface Drag {
  id: string | null;
  part: Part;
  original: Span;
  grab: number;
  at: number;
}
/** Sudah ditekan tapi belum tentu digeser. */
interface Press {
  x: number;
  y: number;
  touch: boolean;
  start: Omit<Drag, "at"> | null;
  scroll: { left: number; top: number };
  pointerId: number;
  timer?: number;
}

const stamp = (t: Dates) => `${t.startDate}|${t.dueDate}`;
const movedBy = ({ part, grab, at }: Drag) => (part === "new" ? Math.floor(at) - Math.floor(grab) : Math.round(at - grab));

export function Gantt(props: Props) {
  if (!props.tasks.length && !props.onCreate)
    return <EmptyState title="Belum ada tugas">Garis waktunya muncul setelah ada tugas yang dijadwalkan.</EmptyState>;
  return <Chart {...props} />;
}

function Chart({ tasks, everyTask = tasks, links = [], columns = [], groups, crowd, calendar, today, people, away, onOpen, onChange, onCreate }: Props) {
  const workdays = useMemo(() => readCalendar(calendar), [calendar]);
  const [stored, setStored] = useStored<{ zoom: Zoom }>("karsa-skala-gantt", { zoom: window.innerWidth < 640 ? "minggu" : "hari" });
  const zoom = stored.zoom in ZOOMS ? stored.zoom : "hari";
  const cell = cellOf(zoom);
  const menu = useQuickMenu();
  const scroller = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const name = sized(width > 0 && width < 640 ? 136 : 272);

  // Rentangnya hanya boleh melebar selama halaman ini terbuka, supaya isinya tidak bergeser saat jadwal diubah.
  const [pad, setPad] = useState({ before: 0, after: 0 });
  const grown = useRef<Span | null>(null);
  const base = useMemo(() => {
    const now = ganttRange(tasks, today);
    const old = grown.current;
    return { start: old && old.start < now.start ? old.start : now.start, end: old && old.end > now.end ? old.end : now.end };
  }, [tasks, today]);
  useEffect(() => {
    grown.current = base;
  }, [base]);
  const start = addDays(base.start, -pad.before);
  const todayAt = diffDays(start, today);
  // Di skala kecil semuanya bisa muat sekaligus. Kanannya dilebihkan supaya hari ini tetap bisa digulir ke tepi kiri.
  const days = Math.max(diffDays(start, base.end) + 1 + pad.after, Math.ceil((width - name) / cell) + Math.max(0, todayAt));
  const x = useCallback((date: string) => diffDays(today, date) * cell, [today, cell]);

  const order = useRef<RowOrder | undefined>(undefined);
  const rows = useMemo(() => rowOrder(tasks, order.current), [tasks]);
  useEffect(() => {
    order.current = rows;
  }, [rows]);
  const byId = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks]);

  const [drag, setDrag] = useState<Drag | null>(null);
  const dragging = useRef<Drag | null>(null);
  const press = useRef<Press | null>(null);
  const suppressClick = useRef(false);
  const pointer = useRef(0);
  /** Hasil geseran, dipakai sampai data yang baru tampil. */
  const [settled, setSettled] = useState<{ id: string; span: Span; from: string } | null>(null);
  const [hover, setHover] = useState<{ id: string | null; day: number } | null>(null);
  const [hot, setHot] = useState<string | null>(null);
  /** Bagian yang terlihat, dalam hari sejak hari ini. */
  const [view, setView] = useState({ from: -Infinity, to: Infinity });

  const spanOf = (task: GanttTask): Span | null => {
    if (drag?.id === task.id) return dragSpan(drag.original, drag.part, movedBy(drag));
    if (settled?.id === task.id && settled.from === stamp(task)) return settled.span;
    return span(task);
  };
  useEffect(() => {
    // Data barunya sudah datang. Kalau dibiarkan, geseran lama tampil lagi saat jadwalnya diurungkan.
    setSettled((s) => {
      const task = s && tasks.find((t) => t.id === s.id);
      return s && task && s.from === stamp(task) ? s : null;
    });
  }, [tasks]);
  /** Jadwal kalau harinya diklik. Yang sengaja ditaruh di hari libur dan hanya sehari, tetap di hari itu. */
  const suggest = (task: GanttTask | undefined, day: string): Span => {
    const length = guessDays(task?.estimateMin);
    return { start: day, end: length === 1 ? day : workdays.finish(day, length) };
  };

  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    setWidth(el.clientWidth);
    const observer = new ResizeObserver(() => setWidth(el.clientWidth));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Kurung kurawalnya wajib: di Chrome baru scrollTo() mengembalikan Promise, dan React mengira nilai
  // yang dikembalikan sebuah efek adalah fungsi pembersih. Tanpa ini, meninggalkan Gantt merusak halaman.
  /** Tujuan guliran halus yang belum sampai. */
  const heading = useRef<string | null>(null);
  const scrollToDay = (date: string, smooth = true, row?: number) => {
    const el = scroller.current;
    if (!el) return;
    const glide = smooth && !calm();
    heading.current = glide ? date : null;
    const top = row === undefined ? null : row * rowHeight();
    const hidden = top !== null && (top < el.scrollTop || top + rowHeight() > el.scrollTop + el.clientHeight - headerHeight());
    el.scrollTo({
      left: Math.max(0, (diffDays(start, date) - (zoom === "hari" ? 2 : 5)) * cell),
      ...(hidden ? { top: Math.max(0, top - (el.clientHeight - headerHeight()) / 2) } : {}),
      behavior: glide ? "smooth" : "instant",
    });
  };
  /** Hari (sejak hari ini) yang harus tetap di titik `at` layar setelah skalanya diganti. */
  const anchor = useRef<{ day: number; at: number } | null>(null);
  const setZoom = (next: Zoom) => {
    const el = scroller.current;
    if (el) {
      const at = (todayAt + 0.5) * cell - el.scrollLeft;
      // Hari ini tetap di tempatnya selama terlihat. Kalau tidak, tanggal di tepi kiri yang dipertahankan.
      anchor.current =
        at >= 0 && at <= el.clientWidth - name ? { day: 0.5, at: Math.max(at, 1.5 * cellOf(next)) } : { day: el.scrollLeft / cell - todayAt, at: 0 };
    }
    setStored({ zoom: next });
  };
  const ready = width > 0;
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el || !ready) return;
    if (!anchor.current || heading.current) scrollToDay(heading.current ?? today, false);
    else el.scrollLeft = (todayAt + anchor.current.day) * cell - anchor.current.at;
  }, [zoom, ready]); // eslint-disable-line react-hooks/exhaustive-deps
  const shownStart = useRef(start);
  useLayoutEffect(() => {
    const added = diffDays(start, shownStart.current);
    shownStart.current = start;
    if (added && scroller.current) scroller.current.scrollLeft += added * cell;
  }, [start, cell]);

  const onScroll = () => {
    const el = scroller.current;
    if (!el) return;
    const from = Math.floor(el.scrollLeft / cell) - todayAt;
    const to = Math.floor((el.scrollLeft + el.clientWidth - name) / cell) - todayAt;
    setView((v) => (v.from === from && v.to === to ? v : { from, to }));
    setHover(null);
    const right = el.scrollWidth - el.clientWidth - el.scrollLeft;
    if (el.scrollLeft < 120 && pad.before < MOST) setPad((p) => ({ ...p, before: p.before + MORE }));
    else if (right < 240 && pad.after < MOST) setPad((p) => ({ ...p, after: p.after + MORE }));
  };

  /** Hari di bawah kursor, dalam pecahan hari sejak hari ini. */
  const dayAt = (clientX: number) => {
    const el = scroller.current!;
    return (clientX - el.getBoundingClientRect().left - name + el.scrollLeft) / cell - todayAt;
  };
  const latest = useRef({ dayAt });
  latest.current = { dayAt };

  const update = (next: Drag | null) => {
    dragging.current = next;
    setDrag(next);
  };
  const begin = (from: Omit<Drag, "at">, clientX: number) => {
    setHover(null);
    update({ ...from, at: dayAt(clientX) });
  };

  // Selama digeser: garis waktu ikut bergulir kalau kursor sampai di tepi, dan halaman tidak ikut tergulir oleh jari.
  const active = drag !== null;
  useEffect(() => {
    const el = scroller.current;
    if (!active || !el) return;
    let frame = 0;
    let before = performance.now();
    let arrived: number | null = null;
    /** Pecahan piksel yang belum tergulir: `scrollLeft` membulatkannya, dan guliran pelan jadi tidak bergerak. */
    let rest = 0;
    const tick = (time: number) => {
      const now = dragging.current;
      if (!now) return;
      const passed = Math.min(50, Math.max(0, time - before)) / 1000;
      before = time;
      const { left, right } = el.getBoundingClientRect();
      const over = pointer.current - (right - EDGE);
      const under = left + name + EDGE - pointer.current;
      const side = over > 0 ? 1 : under > 0 && now.part !== "new" ? -1 : 0;
      arrived = side ? (arrived ?? time) : null;
      if (side && time - arrived! >= EDGE_WAIT) {
        rest += side * edgeSpeed(Math.max(over, under) / EDGE) * cell * passed;
        const step = Math.trunc(rest);
        rest -= step;
        if (step) {
          el.scrollLeft += step;
          update({ ...now, at: latest.current.dayAt(pointer.current) });
        }
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    const hold = (e: TouchEvent) => e.preventDefault();
    const cancel = (e: KeyboardEvent) => {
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
  }, [active, name, cell]);

  const commit = (task: GanttTask, part: Part, next: Span) => {
    const dates = toDates(task, part, next);
    if (stamp(dates) === stamp(task)) return;
    setSettled({ id: task.id, span: next, from: stamp(task) });
    onChange?.(task, dates);
  };

  const find = (target: EventTarget) => {
    const el = target as HTMLElement;
    const bar = el.closest<HTMLElement>("[data-bar]")?.dataset.bar;
    const lane = el.closest<HTMLElement>("[data-lane]")?.dataset.lane;
    const part = el.closest<HTMLElement>("[data-part]")?.dataset.part as Part | undefined;
    // Baris kosong yang bisa diisi: tugas tanpa tanggal, atau baris "Tugas baru" (penandanya kosong).
    const free = lane === "" ? null : lane && !bar && byId.get(lane) && !spanOf(byId.get(lane)!) ? lane : undefined;
    return { bar: bar ? byId.get(bar) : undefined, part, free, lane };
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || press.current) return;
    const touch = e.pointerType === "touch";
    const { bar, part, free, lane } = find(e.target);
    let start: Press["start"] = null;
    if (bar && onChange) start = { id: bar.id, part: part ?? "move", original: spanOf(bar)!, grab: dayAt(e.clientX) };
    else if (free !== undefined && (free === null ? onCreate : onChange) && !touch) {
      const day = addDays(today, Math.floor(dayAt(e.clientX)));
      start = { id: free, part: "new", original: { start: day, end: day }, grab: dayAt(e.clientX) };
    } else if (touch || lane === undefined) return;
    const el = scroller.current!;
    pointer.current = e.clientX;
    const now: Press = { x: e.clientX, y: e.clientY, touch, start, pointerId: e.pointerId, scroll: { left: el.scrollLeft, top: el.scrollTop } };
    if (touch && start) {
      const from = start;
      now.timer = window.setTimeout(() => {
        navigator.vibrate?.(12);
        begin(from, now.x);
      }, HOLD);
    }
    press.current = now;
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    pointer.current = e.clientX;
    const now = dragging.current;
    if (now) {
      update({ ...now, at: dayAt(e.clientX) });
      return;
    }
    const pressed = press.current;
    if (!pressed) {
      if (e.pointerType === "touch") return;
      const { bar, free } = find(e.target);
      const day = Math.floor(dayAt(e.clientX));
      const can = free === null ? onCreate : onChange;
      if (free !== undefined && can) setHover((h) => (h && h.id === free && h.day === day ? h : { id: free, day }));
      else setHover(null);
      setHot(bar?.id ?? null);
      return;
    }
    const [dx, dy] = [e.clientX - pressed.x, e.clientY - pressed.y];
    if (Math.hypot(dx, dy) < (pressed.touch ? 9 : 4)) return;
    if (pressed.touch) {
      clearTimeout(pressed.timer);
      press.current = null;
      return;
    }
    const el = scroller.current!;
    if (!el.hasPointerCapture(pressed.pointerId)) el.setPointerCapture(pressed.pointerId);
    suppressClick.current = true;
    if (pressed.start) begin(pressed.start, e.clientX);
    else {
      // Menarik latar kosong = menggeser pandangan.
      el.scrollLeft = pressed.scroll.left - dx;
      el.scrollTop = pressed.scroll.top - dy;
    }
  };

  const release = (done: boolean) => {
    clearTimeout(press.current?.timer);
    const held = press.current;
    press.current = null;
    const now = dragging.current;
    if (now) {
      suppressClick.current = true;
      update(null);
      const next = dragSpan(now.original, now.part, movedBy(now));
      const task = now.id === null ? undefined : byId.get(now.id);
      // Dengan jari: ditahan lalu dilepas di tempat yang sama berarti minta menunya.
      if (done && task && held?.touch && !movedBy(now)) menu.open({ kind: "tugas", id: task.id }, held);
      else if (done && task) commit(task, now.part, next);
      else if (done && now.id === null) onCreate?.({ startDate: next.start, dueDate: next.end });
    }
    // Klik yang menyusul geseran bukan perintah membuka tugas.
    setTimeout(() => (suppressClick.current = false), 0);
  };

  const onClick = (e: React.MouseEvent) => {
    if (suppressClick.current) return;
    const { bar, free } = find(e.target);
    if (bar) onOpen?.(bar.id);
    else if (free !== undefined && (free === null ? onCreate : onChange)) {
      const day = addDays(today, Math.floor(dayAt(e.clientX)));
      setHover(null);
      if (free === null) onCreate?.({ startDate: day, dueDate: day });
      else {
        const task = byId.get(free)!;
        commit(task, "new", suggest(task, day));
      }
    }
  };

  const onKeyDown = (e: ReactKeyboardEvent) => {
    const { bar } = find(e.target);
    if (!bar) return;
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      onOpen?.(bar.id);
    }
    const by = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!by || !onChange) return;
    e.preventDefault();
    const part = e.shiftKey ? "end" : "move";
    commit(bar, part, dragSpan(spanOf(bar)!, part, by));
  };

  const past = useMemo(() => pastTasks(tasks, today), [tasks, today]);
  const [showPast, setShowPast] = useState(false);
  const pastRows = past.size > PAST_LIMIT ? rows.dated.filter((id) => past.has(id)) : [];
  const [closed, setClosed] = useState<string[]>([]);
  const [showLoad, setShowLoad] = useStored<boolean>("karsa-beban-gantt", true);
  const [everyone, setEveryone] = useState(false);

  // Dihitung dari semua tugas, dan ikut berubah selagi baloknya digeser.
  const preview = `${drag?.id}|${drag?.part}|${drag ? movedBy(drag) : ""}|${settled?.id}|${settled?.span.start}|${settled?.span.end}`;
  const load = useMemo(() => {
    if (!crowd) return null;
    const days = dailyLoad(everyTask, { workdays, today, hours: crowd.hours, alone: crowd.alone, spanOf });
    const overlaps = joinOverlaps(days, workdays);
    const crowdedDays = (id: string) => overlaps.reduce((sum, o) => sum + (o.userId === id ? o.days.length : 0), 0);
    const persons = [...days]
      .filter(([, list]) => list.length)
      .map(([id, list]) => ({ id, parts: loadParts(list), crowded: crowdedDays(id) }))
      .sort((a, b) => b.crowded - a.crowded || (people?.get(a.id) ?? "").localeCompare(people?.get(b.id) ?? "", "id"));
    return { overlaps, persons };
  }, [everyTask, workdays, today, crowd?.hours, crowd?.alone, people, preview]); // eslint-disable-line react-hooks/exhaustive-deps
  const persons = load ? (everyone || load.persons.length <= PEOPLE + 1 ? load.persons : load.persons.slice(0, PEOPLE)) : [];

  type Heading = "beban" | "orang" | "lama" | "proyek" | "belum";
  const plain = (id: string): { id: string; group?: Heading } => ({ id });
  const current = pastRows.length ? rows.dated.filter((id) => !past.has(id)) : rows.dated;
  const list = [
    ...(load?.persons.length ? [{ id: "beban", group: "beban" as const }] : []),
    ...(showLoad ? persons : []).map(({ id }) => ({ id, group: "orang" as const })),
    ...(pastRows.length ? [{ id: "lama", group: "lama" as const }] : []),
    ...(showPast ? pastRows : []).map(plain),
    ...(groups
      ? groups.flatMap(({ id }) => {
          const own = current.filter((t) => byId.get(t)?.projectId === id);
          return own.length ? [{ id, group: "proyek" as const }, ...(closed.includes(id) ? [] : own.map(plain))] : [];
        })
      : current.map(plain)),
    ...(rows.undated.length ? [{ id: "belum", group: "belum" as const }] : []),
    ...rows.undated.map(plain),
  ];
  const undated = rows.undated.filter((id) => byId.get(id) && !spanOf(byId.get(id)!)).length;
  const spans = new Map(tasks.map((t) => [t.id, spanOf(t)]));
  const waits = findWaits(everyTask, links, spanOf);
  const rowOf = new Map(list.map((r, i) => [r.id, i]));
  const place = (id: string) => {
    const s = spans.get(id);
    const row = rowOf.get(id);
    return s && row !== undefined ? { row, left: x(s.start) + 1, right: x(s.end) + cell - 1, span: s } : null;
  };
  const arrows = links
    .flatMap(({ from, to }) => {
      const [blocker, waiting] = [place(from), place(to)];
      if (!blocker || !waiting) return [];
      return { key: `${from}-${to}`, to, blocker, waiting, early: !byId.get(from)!.done && waiting.span.start < blocker.span.end };
    })
    // Yang bermasalah digambar terakhir supaya tidak tertutup garis lain.
    .sort((a, b) => Number(a.early) - Number(b.early));
  /** Tempat-tempat yang jadwalnya bertabrakan: mendahului yang ditunggu, atau bertumpuk di orang yang sama. */
  const stops = [
    ...tasks.filter((t) => waits.get(t.id)?.clash).map((t) => ({ id: t.id, date: spans.get(t.id)!.start })),
    ...(load?.overlaps ?? []).flatMap((o) => {
      const id = o.taskIds.filter((t) => rowOf.has(t) && spans.get(t)).at(-1);
      return id ? [{ id, date: o.start }] : [];
    }),
  ]
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((s) => ({ ...s, key: `${s.id}|${s.date}` }));
  /** Yang terakhir didatangi. Baloknya disorot sebentar, bersama penjelasannya. */
  const [visited, setVisited] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  useEffect(() => {
    if (!flash) return;
    const timer = setTimeout(() => setFlash(null), 4000);
    return () => clearTimeout(timer);
  }, [flash]);
  const nextClash = () => {
    const stop = stops[(stops.findIndex((s) => s.key === visited) + 1) % stops.length];
    if (!stop) return;
    setVisited(stop.key);
    setFlash(stop.id);
    scrollToDay(stop.date, true, rowOf.get(stop.id));
  };

  const awayByDay = useMemo(() => {
    if (!away?.length || !people) return undefined;
    const map = new Map<string, string[]>();
    for (const a of away) {
      if (a.pending) continue;
      for (let day = a.startDate; day <= a.endDate; day = addDays(day, 1))
        if (workdays.works(day)) map.set(day, [...(map.get(day) ?? []), people.get(a.userId) ?? "Seseorang"]);
    }
    return map;
  }, [away, people, workdays]);

  const groupRow = useRef<HTMLDivElement>(null);
  const reveal = useCallback((date: string) => latestScroll.current(date), []);
  const latestScroll = useRef(scrollToDay);
  latestScroll.current = scrollToDay;
  const schedule = useCallback((id: string, next: Span) => latestCommit.current(id, next), []);
  const latestCommit = useRef((_: string, __: Span) => {});
  latestCommit.current = (id, next) => {
    commit(byId.get(id)!, "new", next);
    scrollToDay(next.start);
  };

  /** Balok yang sedang dipegang mengikuti kursor apa adanya; tanggal pasnya terlihat di keterangan dan di deret tanggal. */
  const held = (() => {
    if (!drag || drag.part === "new") return null;
    const by = (drag.at - drag.grab) * cell;
    const [first, last] = [x(drag.original.start), x(drag.original.end) + cell];
    return {
      left: drag.part === "end" ? first : drag.part === "start" ? Math.min(first + by, last - cell) : first + by,
      right: drag.part === "start" ? last : drag.part === "end" ? Math.max(last + by, first + cell) : last + by,
    };
  })();
  const ghost = hover && !drag ? { id: hover.id, ...suggest(hover.id ? byId.get(hover.id) : undefined, addDays(today, hover.day)) } : null;
  const creating = drag?.id === null ? dragSpan(drag.original, "new", movedBy(drag)) : null;
  const marked: Span | null = drag
    ? (creating ?? spans.get(drag.id!) ?? null)
    : ghost
      ? { start: ghost.start, end: ghost.end }
      : hot
        ? (spans.get(hot) ?? null)
        : null;
  /** Keterangan tanggal di dekat balok yang digeser, atau di tempat yang akan diklik. */
  const label = (() => {
    const id = drag ? drag.id : ghost ? ghost.id : undefined;
    if (id === undefined || !marked) return null;
    const row = id === null ? list.length : rowOf.get(id);
    if (row === undefined) return null;
    const part = drag?.part ?? "new";
    return {
      row,
      below: list[row - 1]?.group !== undefined,
      left: held?.left ?? x(marked.start),
      right: part === "end" ? held!.right : null,
      text: (id === null ? "Tugas baru · " : "") + spanText(marked, part, workdays),
    };
  })();
  const icons = useMemo(() => new Map(columns.map((c) => [c.id, c])), [columns]);
  const style = { "--nama": `${name}px`, "--nol": `${todayAt * cell}px` } as CSSProperties;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b px-3 py-1.5 max-sm:gap-x-1">
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" className="h-7 pointer-coarse:h-10" aria-keyshortcuts="H" onClick={() => scrollToDay(today)}>
            Hari ini
          </Button>
          <Segmented
            label="Skala waktu"
            value={zoom}
            onChange={setZoom}
            options={(Object.keys(ZOOMS) as Zoom[]).map((z) => ({ value: z, label: ZOOM_LABEL[z] }))}
          />
        </div>
        {undated > 0 && onChange && (
          <Button
            variant="ghost"
            size="sm"
            className="text-brand h-7 px-2 text-xs has-[>svg]:px-2 max-sm:has-[>svg]:px-1.5 pointer-coarse:h-10"
            onClick={() => groupRow.current?.scrollIntoView({ block: "start", behavior: calm() ? "instant" : "smooth" })}
          >
            <CalendarPlus /> {undated}
            <span className="max-sm:sr-only">belum dijadwalkan</span>
          </Button>
        )}
        {stops.length > 0 && (
          <Button
            variant="ghost"
            size="sm"
            className="text-destructive h-7 px-2 text-xs has-[>svg]:px-2 max-sm:has-[>svg]:px-1.5 pointer-coarse:h-10"
            title={`${crowd ? "Bertumpuk di orang yang sama, atau mulai" : "Mulai"} sebelum tugas yang ditunggunya selesai. Klik untuk mendatanginya satu per satu.`}
            onClick={nextClash}
          >
            <TriangleAlert /> {stops.length}
            <span className="max-sm:sr-only">jadwal bentrok</span>
          </Button>
        )}
        <Legend away={zoom !== "bulan" && Boolean(away?.length)} crowd={Boolean(load?.overlaps.length)} />
      </div>

      <div
        ref={scroller}
        onScroll={onScroll}
        onScrollEnd={() => (heading.current = null)}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={() => release(true)}
        onPointerCancel={() => release(false)}
        onPointerLeave={() => {
          setHover(null);
          setHot(null);
        }}
        onClick={onClick}
        onKeyDown={onKeyDown}
        onContextMenu={(e) => press.current?.touch && e.preventDefault()}
        className={cn(
          "thin-scroll isolate min-h-0 flex-1 overflow-auto overscroll-x-contain select-none",
          drag && (drag.part === "move" ? "**:cursor-grabbing!" : "**:cursor-ew-resize!"),
        )}
        style={style}
      >
        <div className="relative flex min-h-full flex-col" style={{ width: name + days * cell }}>
          <div className="bg-background sticky top-0 z-30 flex shrink-0 border-b" style={{ height: headerHeight() }}>
            <div className="bg-background sticky left-0 z-10 flex w-(--nama) shrink-0 items-end border-r px-3 pb-2">
              <span className="text-muted-foreground text-xs">Tugas</span>
            </div>
            <div className="relative flex-1">
              <HeaderRange start={start} span={marked} zoom={zoom} />
              <GanttHeader start={start} days={days} zoom={zoom} today={today} workdays={workdays} away={awayByDay} />
            </div>
          </div>

          <div className="relative flex flex-1 flex-col">
            <div aria-hidden className="absolute inset-y-0 right-0 left-(--nama)">
              <DaysOff start={start} days={days} zoom={zoom} workdays={workdays} covered={list[0]?.group ? rowHeight() : 0} />
              <span className="bg-brand absolute inset-y-0 w-px" style={{ left: (todayAt + 0.5) * cell }} />
            </div>
            {label && <SpanLabel {...label} origin={todayAt * cell} scroller={scroller} name={name} />}
            {arrows.length > 0 && (
              <svg aria-hidden className="pointer-events-none absolute top-0 left-[calc(var(--nama)+var(--nol))] z-[4] overflow-visible" width={1} height={1}>
                {arrows.map(({ key, blocker, waiting, early: wrong }) => (
                  <g key={key} className={wrong ? "text-destructive" : "text-muted-foreground opacity-70"}>
                    <path d={linkPath(blocker, waiting, rowHeight())} fill="none" stroke="currentColor" strokeWidth={1.25} />
                    <path d={arrowHead(waiting, rowHeight())} fill="currentColor" />
                  </g>
                ))}
              </svg>
            )}

            {list.map(({ id, group }) => {
              if (group === "beban")
                return (
                  <div key="beban" className="relative flex border-b" style={{ height: rowHeight() }}>
                    <div className="bg-muted sticky left-0 z-10 -mb-px flex items-center gap-1 border-b text-xs" style={{ width: width || "100%" }}>
                      <button
                        type="button"
                        aria-expanded={showLoad}
                        onClick={() => setShowLoad(!showLoad)}
                        className="focus-visible:ring-ring/50 flex h-full items-center gap-2 px-3 outline-none focus-visible:ring-[3px] focus-visible:ring-inset"
                      >
                        <ChevronDown className={cn("text-muted-foreground size-3.5 transition-transform", !showLoad && "-rotate-90")} />
                        <span className="font-medium">Beban kerja</span>
                        <span className="text-muted-foreground max-sm:hidden">berapa tugas per orang tiap harinya</span>
                      </button>
                      {showLoad && load!.persons.length > PEOPLE + 1 && (
                        <Button variant="ghost" size="xs" className="text-muted-foreground" onClick={() => setEveryone(!everyone)}>
                          {everyone ? "Lebih sedikit" : `Semua ${load!.persons.length} orang`}
                        </Button>
                      )}
                    </div>
                  </div>
                );
              if (group === "orang") {
                const person = load!.persons.find((p) => p.id === id)!;
                return (
                  <LoadRow
                    key={`orang-${id}`}
                    id={id}
                    name={people?.get(id) ?? "Seseorang"}
                    parts={person.parts}
                    crowded={person.crowded}
                    zoom={zoom}
                    today={today}
                    titleOf={(taskId) => (byId.get(taskId) ?? everyTask.find((t) => t.id === taskId))?.title ?? "Tugas lain"}
                    picked={crowd!.picked.includes(id)}
                    onPick={crowd!.onPick}
                  />
                );
              }
              if (group === "proyek") {
                const project = groups!.find((g) => g.id === id)!;
                const open = !closed.includes(id);
                return (
                  <div key={`proyek-${id}`} className="relative flex border-b" style={{ height: rowHeight() }}>
                    <button
                      type="button"
                      aria-expanded={open}
                      onClick={() => setClosed(open ? [...closed, id] : closed.filter((x) => x !== id))}
                      className="bg-muted focus-visible:ring-ring/50 sticky left-0 z-10 -mb-px flex items-center gap-2 border-b px-3 text-xs outline-none focus-visible:ring-[3px] focus-visible:ring-inset"
                      style={{ width: width || "100%" }}
                    >
                      <ChevronDown className={cn("text-muted-foreground size-3.5 transition-transform", !open && "-rotate-90")} />
                      <span className={cn("size-2 shrink-0 rounded-full", DOT[project.color])} aria-hidden />
                      <span className="truncate font-medium">{project.name}</span>
                      <span className="text-muted-foreground tabular-nums">{current.filter((t) => byId.get(t)?.projectId === id).length}</span>
                    </button>
                  </div>
                );
              }
              if (group === "lama")
                return (
                  <div key="lama" className="relative flex border-b" style={{ height: rowHeight() }}>
                    <button
                      type="button"
                      aria-expanded={showPast}
                      onClick={() => setShowPast(!showPast)}
                      className="bg-muted hover:text-foreground focus-visible:ring-ring/50 text-muted-foreground sticky left-0 z-10 -mb-px flex items-center gap-2 border-b px-3 text-xs outline-none focus-visible:ring-[3px] focus-visible:ring-inset"
                      style={{ width: width || "100%" }}
                    >
                      <ChevronDown className={cn("size-3.5 transition-transform", !showPast && "-rotate-90")} />
                      {pastRows.length} tugas lama yang sudah selesai
                    </button>
                  </div>
                );
              if (group)
                return (
                  <div key="belum" ref={groupRow} className="relative flex border-b" style={{ height: rowHeight(), scrollMarginTop: headerHeight() }}>
                    <div className="bg-muted sticky left-0 z-10 -mb-px flex items-center gap-2 border-b px-3 text-xs" style={{ width: width || "100%" }}>
                      <span className="font-medium">{undated ? "Belum dijadwalkan" : "Baru dijadwalkan"}</span>
                      {undated > 0 && <span className="text-muted-foreground tabular-nums">{undated}</span>}
                      {undated > 0 && rows.undated.length > undated && (
                        <span className="text-muted-foreground whitespace-nowrap">· {rows.undated.length - undated} baru dijadwalkan</span>
                      )}
                      {onChange && undated > 0 && (
                        <span className="text-muted-foreground hidden sm:inline">
                          <span className="pointer-coarse:hidden">· klik harinya, atau tarik untuk beberapa hari</span>
                          <span className="hidden pointer-coarse:inline">· ketuk harinya di baris tugas</span>
                        </span>
                      )}
                    </div>
                  </div>
                );
              const task = byId.get(id);
              if (!task) return null;
              const own = drag?.id === id ? drag : null;
              const now = spans.get(id) ?? null;
              const left = own && held ? held.left : now ? x(now.start) : 0;
              const right = own && held ? held.right : now ? x(now.end) + cell : 0;
              const wait = waits.get(id);
              const crowdedOn = load && now ? crowdedSpans(id, load.overlaps) : [];
              const mates = crowdedOn.length ? [...new Set(load!.overlaps.flatMap((o) => o.days.flatMap((d) => (d.taskIds.includes(id) ? d.taskIds : []))))].filter((t) => t !== id) : [];
              const titleOf = (taskId: string) => (byId.get(taskId) ?? everyTask.find((t) => t.id === taskId))?.title ?? "tugas lain";
              // Di bawah judul proyeknya sudah jelas. Di kelompok lain, proyeknya ditandai dengan warna.
              const loose = groups && (past.has(id) || rows.undated.includes(id)) ? groups.find((g) => g.id === task.projectId) : undefined;
              return (
                <Row
                  key={id}
                  task={task}
                  child={Boolean(task.parentId && byId.has(task.parentId))}
                  column={task.columnId ? icons.get(task.columnId) : undefined}
                  zoom={zoom}
                  start={now?.start ?? null}
                  end={now?.end ?? null}
                  left={left}
                  width={right - left}
                  part={own?.part ?? null}
                  off={now && diffDays(today, now.end) < view.from ? "left" : now && diffDays(today, now.start) > view.to ? "right" : null}
                  ghostStart={ghost?.id === id ? ghost.start : null}
                  ghostEnd={ghost?.id === id ? ghost.end : null}
                  flash={flash === id}
                  project={loose}
                  crowded={crowdedOn.map((s) => `${s.start}~${s.end}`).join()}
                  crowdNote={crowdedOn.length ? `Bertumpuk dengan ${listOf(mates.map(titleOf))} pada ${crowdedOn.slice(0, 2).map((s) => dateRange(s.start, s.end)).join(", ")}` : null}
                  waiting={wait ? listOf(wait.titles) : null}
                  clash={wait?.clash && now ? `Mulai ${shortDate(now.start)}, padahal ${wait.clash.title} baru selesai ${shortDate(wait.clash.end)}` : null}
                  today={today}
                  workdays={workdays}
                  people={people}
                  away={away}
                  canEdit={onChange !== undefined}
                  onOpen={onOpen}
                  onReveal={reveal}
                  onSchedule={schedule}
                />
              );
            })}

            {onCreate && (
              <div className="group/row relative flex border-b" style={{ height: rowHeight() }}>
                <div className="bg-background group-hover/row:bg-accent sticky left-0 z-10 -mb-px flex w-(--nama) shrink-0 items-center border-r border-b px-1.5">
                  <Button variant="ghost" size="sm" className="text-muted-foreground w-full justify-start px-1.5 text-[0.8125rem] font-normal" onClick={() => onCreate({})}>
                    <Plus /> Tugas baru
                  </Button>
                </div>
                <div data-lane="" className="relative flex-1 cursor-copy">
                  <div className="absolute inset-y-0 left-(--nol)">
                    {(creating ?? (ghost?.id === null ? ghost : null)) && (
                      <Ghost span={creating ?? ghost!} left={x((creating ?? ghost!).start)} cell={cell} />
                    )}
                  </div>
                </div>
              </div>
            )}
            <div aria-hidden className="relative flex flex-1">
              <div className="bg-background sticky left-0 z-10 w-(--nama) border-r" />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

interface LoadRowProps {
  id: string;
  name: string;
  parts: LoadPart[];
  /** Berapa hari yang bertumpuk. */
  crowded: number;
  zoom: Zoom;
  today: string;
  titleOf: (taskId: string) => string;
  picked: boolean;
  onPick: (id: string) => void;
}
/** Berapa tugas yang dipegang satu orang tiap harinya. Angkanya merah saat tidak muat sehari. */
function LoadRow({ id, name, parts, crowded, zoom, today, titleOf, picked, onPick }: LoadRowProps) {
  const cell = cellOf(zoom);
  return (
    <div className="group/row relative flex border-b" style={{ height: rowHeight() }}>
      <div className="bg-background group-hover/row:bg-accent @container sticky left-0 z-10 -mb-px flex w-(--nama) shrink-0 items-center border-r border-b transition-colors">
        <button
          type="button"
          aria-pressed={picked}
          title={picked ? "Tampilkan semua orang" : `Hanya tugas ${name}`}
          onClick={() => onPick(id)}
          className={cn(
            "focus-visible:ring-ring/50 flex h-full min-w-0 flex-1 items-center gap-2 px-2.5 text-left outline-none focus-visible:ring-[3px] focus-visible:ring-inset sm:px-3",
            picked && "bg-accent",
          )}
        >
          <UserAvatar id={id} name={name} className="size-5 text-[0.5625rem]" />
          <span className="min-w-0 flex-1 truncate text-xs sm:text-[0.8125rem]">{name}</span>
          {crowded > 0 && <span className="text-destructive hidden shrink-0 text-xs whitespace-nowrap @min-[15rem]:inline">{crowded} hari bertumpuk</span>}
        </button>
      </div>
      <div className="relative flex-1">
        <div className="absolute inset-y-0 left-(--nol)">
          {parts.map((part) => {
            const width = daysIn(part) * cell - 1;
            const titles = part.taskIds.map(titleOf);
            return (
              <span
                key={part.start}
                title={`${dateRange(part.start, part.end)}: ${titles.join(", ")}`}
                className={cn(
                  "absolute top-2.5 flex h-5 items-center justify-center overflow-clip rounded-sm text-[0.6875rem] tabular-nums",
                  part.crowded ? "bg-destructive/20 text-destructive font-semibold" : "bg-foreground/7 text-muted-foreground",
                )}
                style={{ left: diffDays(today, part.start) * cell, width }}
              >
                {width >= sized(14) && part.taskIds.length}
              </span>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function Legend({ away, crowd }: { away: boolean; crowd: boolean }) {
  const item = "text-muted-foreground inline-flex items-center gap-1.5 text-xs";
  return (
    <div className="ml-auto hidden items-center gap-4 lg:flex" aria-hidden>
      <span className={item}>
        <span className="bg-foreground/10 size-3 rounded-[3px]" /> Akhir pekan
      </span>
      <span className={item}>
        <span className="bg-destructive/20 size-3 rounded-[3px]" /> Hari libur
      </span>
      {crowd && (
        <span className={item}>
          <span className="bg-destructive h-[3px] w-3 rounded-full" /> Bertumpuk
        </span>
      )}
      {away && (
        <span className={item}>
          <span className="bg-info h-0.5 w-3 rounded-full" /> Ada yang cuti
        </span>
      )}
    </div>
  );
}

const plural = (n: number) => `${n} hari kerja`;

const listOf = (titles: string[]) => titles.slice(0, 2).join(", ") + (titles.length > 2 ? `, dan ${titles.length - 2} lainnya` : "");

/** "28 Des – 31 Des · 4 hari kerja", dengan tambahan kalau tanggalnya kena hari libur. */
function spanText(s: Span, part: Part, workdays: Workdays): string {
  const dates = part === "start" ? `Mulai ${mediumDate(s.start)}` : part === "end" ? `Tenggat ${mediumDate(s.end)}` : dateRange(s.start, s.end);
  const why = (day: string) => (workdays.works(day) ? null : workdays.holiday(day) ? "hari libur" : "akhir pekan");
  if (s.start === s.end && why(s.start)) return `${dates} · ${why(s.start)}`;
  return `${dates} · ${plural(workdays.count(s.start, s.end))}${why(s.start) || why(s.end) ? " · kena libur" : ""}`;
}

/** Tempat jadwal akan jatuh kalau diklik atau dilepas sekarang. */
const Ghost = ({ span: s, left, cell }: { span: Span; left: number; cell: number }) => (
  <div
    className="border-brand bg-brand/15 pointer-events-none absolute top-2 z-[8] h-6 rounded-md border border-dashed"
    style={{ left: left + 1, width: daysIn(s) * cell - 2 }}
  />
);

interface SpanLabelProps {
  row: number;
  /** Baris di atasnya judul kelompok, yang akan menutupinya. */
  below: boolean;
  /** Tepi balok, dihitung dari hari ini. `right` diisi kalau yang ditarik ujung kanannya. */
  left: number;
  right: number | null;
  text: string;
  origin: number;
  scroller: RefObject<HTMLDivElement | null>;
  name: number;
}
/** Selalu utuh di dalam layar: bergeser menjauhi tepi, dan pindah ke bawah balok kalau atasnya tertutup deret tanggal. */
function SpanLabel({ row, below, left, right, text, origin, scroller, name }: SpanLabelProps) {
  const box = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const [el, view] = [box.current, scroller.current];
    if (!el || !view) return;
    el.style.maxWidth = `${view.clientWidth - name - 12}px`;
    const [from, to] = [view.scrollLeft + 4, view.scrollLeft + view.clientWidth - name - el.offsetWidth - 6];
    const at = origin + (right === null ? left : right - el.offsetWidth);
    const above = row * rowHeight() + 4 - el.offsetHeight;
    el.style.transform = `translate(${Math.round(Math.max(from, Math.min(to, at)))}px, ${below || above < view.scrollTop ? row * rowHeight() + sized(36) : above}px)`;
  });
  return (
    <span
      ref={box}
      className="bg-foreground text-background pointer-events-none absolute top-0 left-(--nama) z-[9] w-max rounded px-1.5 py-0.5 text-[0.6875rem] text-pretty tabular-nums"
    >
      {text}
    </span>
  );
}

interface RowProps {
  task: GanttTask;
  child: boolean;
  column: ColumnInfo | undefined;
  /** Diisi kalau proyeknya tidak kelihatan dari judul kelompoknya. */
  project: GanttGroup | undefined;
  /** Hari yang bertumpuk, "dari~sampai" dipisah koma. */
  crowded: string;
  crowdNote: string | null;
  zoom: Zoom;
  start: string | null;
  end: string | null;
  left: number;
  width: number;
  /** Bagian yang sedang digeser. */
  part: Part | null;
  /** Baloknya ada di luar pandangan, di sisi ini. */
  off: "left" | "right" | null;
  ghostStart: string | null;
  ghostEnd: string | null;
  flash: boolean;
  /** Judul tugas yang ditunggu. */
  waiting: string | null;
  /** Kenapa jadwalnya bentrok. */
  clash: string | null;
  today: string;
  workdays: Workdays;
  people: Map<string, string> | undefined;
  away: AwayDay[] | undefined;
  canEdit: boolean;
  onOpen: ((id: string) => void) | undefined;
  onReveal: (date: string) => void;
  onSchedule: (id: string, span: Span) => void;
}

const Row = memo(function Row(props: RowProps) {
  const { task, child, column, project, zoom, start, end, left, width, part, off, ghostStart, ghostEnd, clash, workdays, canEdit, onOpen, onReveal, onSchedule } = props;
  const cell = cellOf(zoom);
  const title = (
    <>
      {child && <CornerDownRight className="text-muted-foreground -mr-1 ml-1 size-3 shrink-0" aria-label="Subtugas" />}
      {project && <span className={cn("size-2 shrink-0 rounded-full", DOT[project.color])} title={project.name} />}
      {column && <ColumnGlyph icon={column.icon} className="size-3.5" />}
      <span className={cn("line-clamp-2 min-w-0 flex-1 text-xs leading-tight sm:line-clamp-1 sm:text-[0.8125rem]", task.done && "text-muted-foreground")}>{task.title}</span>
      {clash ? (
        <span title={clash} className="text-destructive hidden sm:inline-flex">
          <TriangleAlert className="size-3.5" aria-label={clash} />
        </span>
      ) : (
        task.blocked && !task.done && <Waiting brief className="hidden sm:inline-flex" />
      )}
      {task.assigneeIds && task.assigneeIds.length > 0 && (
        <span className="hidden sm:block">
          <AvatarStack ids={task.assigneeIds} max={2} />
        </span>
      )}
    </>
  );
  const name = "flex h-full min-w-0 flex-1 items-center gap-2 pl-2.5 text-left sm:pl-3";
  return (
    <div className="group/row relative flex border-b" style={{ height: rowHeight() }}>
      {/* Menutupi juga garis bawah barisnya; kalau tidak, garis panah yang lewat di belakang terlihat sebagai titik. */}
      <div className="bg-background group-hover/row:bg-accent sticky left-0 z-10 -mb-px flex w-(--nama) shrink-0 items-center border-r border-b pr-2 transition-colors">
        {onOpen ? (
          <button type="button" title={task.title} data-tugas={task.id} onClick={() => onOpen(task.id)} className={cn(name, "focus-visible:ring-ring/50 outline-none focus-visible:ring-[3px] focus-visible:ring-inset")}>
            {title}
          </button>
        ) : (
          <div title={task.title} className={name}>
            {title}
          </div>
        )}
        {!start && canEdit && (
          <RangePicker workdays={workdays} onChange={(next) => onSchedule(task.id, next)}>
            <Button variant="ghost" size="icon-xs" className="text-brand ml-1" aria-label={`Jadwalkan ${task.title}`} title="Pilih tanggalnya">
              <CalendarPlus className="size-4" />
            </Button>
          </RangePicker>
        )}
      </div>
      <div data-lane={task.id} className={cn("group-hover/row:bg-accent/40 relative flex flex-1 items-center", !start && canEdit && "cursor-copy")}>
        <div className="absolute inset-y-0 left-(--nol)">
          {ghostStart && ghostEnd && <Ghost span={{ start: ghostStart, end: ghostEnd }} left={diffDays(props.today, ghostStart) * cell} cell={cell} />}
          {start && end && (part === "new" ? <Ghost span={{ start, end }} left={left} cell={cell} /> : <BarView key={zoom} {...props} start={start} end={end} left={left} width={width} />)}
        </div>
        {off && start && (
          <Button
            variant="outline"
            size="icon-xs"
            className={cn(
              "text-muted-foreground bg-background z-[6] rounded-full shadow-none pointer-coarse:size-8",
              off === "left" ? "sticky left-[calc(var(--nama)+8px)]" : "sticky right-2 ml-auto",
            )}
            aria-label={`Ke jadwal ${task.title}, ${dateRange(start, end!)}`}
            title={dateRange(start, end!)}
            onClick={() => onReveal(start)}
          >
            {off === "left" ? <ChevronLeft /> : <ChevronRight />}
          </Button>
        )}
      </div>
    </div>
  );
});

/** "Tenggat jatuh di hari libur (Natal)", kalau memang begitu. */
function offDayNote(start: string, end: string, workdays: Workdays): string | null {
  const why = (day: string) => {
    const holiday = workdays.holiday(day);
    return holiday ? `hari libur (${holiday})` : "akhir pekan";
  };
  if (!workdays.works(end)) return `Tenggatnya jatuh di ${why(end)}`;
  if (!workdays.works(start)) return `Mulainya jatuh di ${why(start)}`;
  return null;
}

function BarView({ task, column, crowded, crowdNote, zoom, start, end, left, width, part, flash, waiting, clash, today, workdays, people, away, canEdit, onOpen }: RowProps & { start: string; end: string }) {
  const [tip, setTip] = useState(false);
  const late = !task.done && end < today;
  const work = workdays.count(start, end);
  const total = task.subtaskTotal ?? 0;
  const done = total ? (task.subtaskDone ?? 0) / total : 0;
  const note = offDayNote(start, end, workdays);
  const missing = (away ?? []).filter((a) => !a.pending && task.assigneeIds?.includes(a.userId) && a.startDate <= end && a.endDate >= start);
  const tone = task.done ? "bg-ok/25" : late ? "bg-destructive/25" : "bg-info/28";
  const solid = task.done ? "bg-ok" : late ? "bg-destructive" : "bg-info";
  const label = `${task.title}, ${dateRange(start, end)}, ${plural(work)}${task.done ? ", selesai" : late ? ", lewat tenggat" : ""}${clash ? `, bentrok: ${clash}` : task.blocked ? ", menunggu tugas lain selesai" : ""}${crowdNote ? `, ${crowdNote}` : ""}`;
  // Balok sempit: pegangannya diletakkan di luar, supaya tengahnya tetap bisa dipakai memindah.
  const grip = width < 34 ? "w-3" : "w-2.5";
  return (
    <Tooltip open={(tip || flash) && !part} onOpenChange={setTip}>
      <TooltipTrigger asChild>
        <div
          data-bar={task.id}
          data-tugas={task.id}
          {...(canEdit ? { "data-seret": "" } : {})}
          role={onOpen ? "button" : "img"}
          tabIndex={onOpen ? 0 : undefined}
          aria-label={label}
          aria-description={canEdit ? "Panah kiri atau kanan memindah satu hari, Shift dan panah mengubah tenggatnya" : undefined}
          className={cn(
            "group/bar focus-visible:ring-ring/50 absolute top-2 z-[5] h-6 rounded-md outline-none select-none [-webkit-touch-callout:none] focus-visible:ring-[3px]",
            canEdit && "cursor-grab",
            flash && "ring-destructive ring-2",
            part ? "z-[7] shadow-lg" : "transition-[left,width,box-shadow] duration-200 ease-[cubic-bezier(0.2,0,0,1)]",
          )}
          style={{ left: left + 1, width: Math.max(width - 2, 5) }}
        >
          <div className="bg-background absolute inset-0 rounded-md" />
          <div className={cn("absolute inset-0 flex items-center overflow-clip rounded-md", tone)}>
            {done > 0 && done < 1 && <span className={cn("absolute inset-y-0 left-0 opacity-25", solid)} style={{ width: `${done * 100}%` }} />}
            <span className={cn("h-full w-1 shrink-0", solid)} />
            {width > sized(64) && (
              <span className="sticky left-[calc(var(--nama)+4px)] min-w-0 truncate px-1.5 text-xs">
                {task.title}
                {total > 0 && width > sized(150) && <span className="text-muted-foreground"> {task.subtaskDone}/{total}</span>}
              </span>
            )}
          </div>
          {crowded &&
            crowded.split(",").map((range) => {
              const [from = start, to = end] = range.split("~");
              return (
                <span
                  key={range}
                  className="bg-destructive pointer-events-none absolute bottom-0 h-[3px]"
                  style={{ left: diffDays(start, from) * cellOf(zoom), width: (diffDays(from, to) + 1) * cellOf(zoom) - 2 }}
                />
              );
            })}
          {canEdit && (
            <>
              <span data-part="start" className={cn("absolute inset-y-0 z-1 cursor-ew-resize", grip, width < 34 ? "-left-2" : "left-0")} />
              <span data-part="end" className={cn("group/ujung absolute inset-y-0 z-1 flex cursor-ew-resize items-center justify-center", grip, width < 34 ? "-right-2" : "right-0")}>
                <span className="bg-foreground/35 h-3 w-0.5 rounded-full opacity-0 transition-opacity group-hover/bar:opacity-100 pointer-coarse:opacity-100" />
              </span>
            </>
          )}
        </div>
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={4} className="max-w-72 space-y-0.5">
        <p className="font-medium">{task.title}</p>
        <p>{start === end ? mediumDate(start) : `${mediumDate(start)} – ${mediumDate(end)}`}</p>
        <p>
          {plural(work)}
          {column && ` · ${column.name}`}
          {total > 0 && ` · subtugas ${task.subtaskDone}/${total}`}
        </p>
        {people && task.assigneeIds && task.assigneeIds.length > 0 && <p>{task.assigneeIds.map((id) => people.get(id) ?? "Seseorang").join(", ")}</p>}
        {late && <p>Lewat {diffDays(end, today)} hari</p>}
        {clash ? <p className="font-medium">Bentrok: {clash}</p> : task.blocked && !task.done && <p>Menunggu {waiting ?? "tugas lain"} selesai</p>}
        {crowdNote && <p className="font-medium">{crowdNote}</p>}
        {note && !task.done && <p>{note}</p>}
        {missing.map((a) => (
          <p key={`${a.userId}-${a.startDate}`}>
            {people?.get(a.userId) ?? "Seseorang"} tidak masuk {a.startDate === a.endDate ? shortDate(a.startDate) : dateRange(a.startDate, a.endDate)}
          </p>
        ))}
      </TooltipContent>
    </Tooltip>
  );
}
