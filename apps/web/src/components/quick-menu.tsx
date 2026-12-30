import { addDays, localTime, PRIORITIES, toMinutes, weekStart, type Board, type Priority, type Project, type TaskCard, type UpdateBlockInput, type WorkBlock } from "@karsa/shared";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useNavigate, useParams } from "@tanstack/react-router";
import { cn } from "cn";
import {
  ArrowRight,
  CalendarArrowUp,
  CalendarCheck2,
  CalendarDays,
  CircleCheck,
  CircleDashed,
  Clock,
  Copy,
  Ellipsis,
  ExternalLink,
  FolderInput,
  Link2,
  PanelRight,
  Pencil,
  Pin,
  PinOff,
  Play,
  Plus,
  Settings2,
  Square,
  Tag,
  Trash2,
  UserRound,
  type LucideIcon,
} from "lucide-react";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuPortal,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useBlockEdit } from "@/hooks/use-block-edit";
import { usePin } from "@/hooks/use-pin";
import { taskUrl, useTaskActions } from "@/hooks/use-task-actions";
import { useTaskPanel } from "@/hooks/use-task-panel";
import { api } from "@/lib/api";
import { freeSlot, minutesOf } from "@/lib/day-plan";
import { mediumDate, PRIORITY_LABEL, shortDate, TIME_ZONE, today, weekdayName } from "@/lib/format";
import { below, MOD, modKey, type Point } from "@/lib/keys";
import { can, findBlock, findTask, isDraft, isStaff, load, useBoard, useLabels, useMe, usePeople, useProjects, useSettings, useTask, useTimer } from "@/lib/queries";
import { focusNextAfter, taskElements } from "@/lib/task-focus";
import { BlockDialog, planDraft, type BlockDraft } from "./block-dialog";
import { ColumnGlyph, DOT, PriorityIcon, Skeleton, UserAvatar } from "./common";
import { copyText } from "./form";
import { useNewTask } from "./new-task";
import { AssigneeList, ColumnList, DateList, LabelList, PickerAt, PriorityList, ProjectList } from "./pickers";
import { useStartTimer, useStopTimer } from "./time";
import { TrashDialog } from "./trash";

/** Isian yang bisa dibuka langsung dengan satu huruf. */
const PARTS = { s: "status", p: "prioritas", o: "orang", t: "tenggat", l: "label", y: "proyek" } as const;
type Part = (typeof PARTS)[keyof typeof PARTS];
type Spot =
  | { kind: "tugas"; id: string; /** Dibuka dari panel tugasnya, tempat isiannya sudah terlihat semua. */ inPanel?: boolean }
  | { kind: "jam"; block: WorkBlock }
  | { kind: "proyek"; project: Project }
  | { kind: "kolom"; id: string; projectId: string };

interface QuickMenu {
  open: (spot: Spot, at: Point) => void;
  /** Kerjakan pintasan untuk tugas atau jam itu. false = bukan tombol pintasan. */
  press: (key: string, target: HTMLElement | string, at: Point) => boolean;
}
const QuickMenuContext = createContext<QuickMenu>({ open: () => {}, press: () => false });
export const useQuickMenu = () => useContext(QuickMenuContext);

/** Memundurkan sebuah jam: sehari, atau seminggu. */
const LATER = { b: 1, n: 7 } as const;
/** Tombol yang juga jalan selagi menu sebuah jam terbuka. */
const BLOCK_KEYS = ["b", "n", "e", "delete"];
const SPOTS = "[data-tugas],[data-block],[data-proyek],[data-kolom]";
/** Lama menahan jari sampai menunya muncul. */
const HOLD = 450;
const OPEN_MENU = "[role=menu][data-state=open],[data-titik][data-state=open]";
const coarse = () => matchMedia("(pointer: coarse)").matches;

export function QuickMenuProvider({ children }: { children: ReactNode }) {
  const client = useQueryClient();
  const me = useMe();
  const actions = useTaskActions();
  const blocks = useBlockEdit();
  const panel = useTaskPanel();
  const { projectId } = useParams({ strict: false });
  const { data: projects } = useProjects();
  const running = useTimer(isStaff(me)).data?.running;
  const startTimer = useStartTimer();
  const stopTimer = useStopTimer();

  // Isinya tetap ada selagi menunya menutup, supaya tidak kosong di tengah animasi.
  const [menu, setMenu] = useState<{ spot: Spot; at: Point; turn: number } | null>(null);
  const [shown, setShown] = useState(false);
  const [picking, setPicking] = useState<{ id: string; part: Part; at: Point } | null>(null);
  const [draft, setDraft] = useState<BlockDraft | null>(null);
  const [trashOf, setTrashOf] = useState<Project | null>(null);
  const focused = useRef<HTMLElement | null>(null);
  const finger = useRef<Finger>({ touch: false, swallow: false });

  const rememberFocus = () => {
    const active = document.activeElement as HTMLElement | null;
    if (!active?.closest("[role=menu]")) focused.current = active === document.body ? null : active;
  };
  const open = useCallback((spot: Spot, at: Point) => {
    finger.current.swallow = finger.current.touch;
    rememberFocus();
    setPicking(null);
    setMenu((before) => ({ spot, at, turn: (before?.turn ?? 0) + 1 }));
    setShown(true);
  }, []);

  const toggleTimer = (id: string) => (running?.taskId === id ? stopTimer.mutate(undefined) : startTimer.mutate(id));
  const toggleDone = async (task: TaskCard) => {
    const { columns } = await client.ensureQueryData(load.board(task.projectId));
    const column = columns.find((c) => c.isDone !== task.done);
    if (column) actions.move(task, column);
  };
  /** Tugas yang belum pernah dimuat, misalnya dari Kotak masuk, diambil dulu. */
  const withTask = async (id: string, run: (task: TaskCard) => unknown) => {
    const task = findTask(client, id) ?? (await client.fetchQuery(load.task(id)).catch(() => null));
    if (task) await run(task);
  };

  const press: QuickMenu["press"] = (key, target, at) => {
    const holder = typeof target === "string" ? null : target;
    const block = holder?.dataset.block ? findBlock(client, holder.dataset.block) : undefined;
    if (block && key === "delete") {
      setShown(false);
      if (block.task && mayPlan(block)) blocks.remove(block);
      return true;
    }
    if (block?.task && mayPlan(block) && key in LATER) {
      setShown(false);
      blocks.update(block, { date: addDays(block.date, LATER[key as keyof typeof LATER]) });
      return true;
    }
    const id = block ? block.task?.id : (holder?.dataset.tugas ?? (target as string));
    if (typeof id !== "string") return false;
    const part = PARTS[key as keyof typeof PARTS] as Part | undefined;
    const staff = isStaff(me);
    const run: ((task: TaskCard) => unknown) | undefined = part
      ? (task) => (part === "proyek" ? actions.otherProjects(task).length > 0 : actions.canEdit(task)) && setPicking({ id, part, at })
      : {
          enter: () => panel.open(id),
          delete: (task: TaskCard) => {
            focusNextAfter(id);
            actions.remove(task);
          },
          e: (task: TaskCard) => actions.canEdit(task) && toggleDone(task),
          d: (task: TaskCard) => actions.canEdit(task) && actions.copy(task),
          j: (task: TaskCard) => staff && !archived(task) && setDraft(planDraft(task, me.id)),
          m: (task: TaskCard) => staff && !archived(task) && toggleTimer(id),
          copy: (task: TaskCard) => copyText(taskUrl(task), "Link tugas disalin"),
        }[key];
    if (!run) return false;
    rememberFocus();
    setShown(false);
    void withTask(id, run);
    return true;
  };
  const archived = (task: TaskCard) => projects?.find((p) => p.id === task.projectId)?.archived !== false;
  const mayPlan = (block: WorkBlock) => block.userId === me.id || can(me, "tasks.edit");

  const spotOf = (el: Element | null): Spot | null => {
    const hit = el?.closest<HTMLElement>(SPOTS);
    if (!hit) return null;
    const { tugas, block, proyek, kolom } = hit.dataset;
    if (tugas) return { kind: "tugas", id: tugas };
    if (block) {
      const found = findBlock(client, block);
      return found?.task && !isDraft(found.id) ? { kind: "jam", block: found } : null;
    }
    const project = proyek && projects?.find((p) => p.id === proyek);
    if (project) return { kind: "proyek", project };
    return kolom && projectId ? { kind: "kolom", id: kolom, projectId } : null;
  };

  const latest = useRef({ spotOf, open, client });
  useEffect(() => {
    latest.current = { spotOf, open, client };
  });
  useMouseAndFinger(latest, finger);

  // Yang sedang diurus menunya diberi tanda, supaya jelas menunya milik yang mana.
  const marked = shown && menu?.spot.kind === "tugas" ? menu.spot.id : picking?.id;
  useEffect(() => {
    if (!marked) return;
    const found = document.querySelectorAll(`[data-tugas="${marked}"]`);
    for (const el of found) el.setAttribute("data-ditunjuk", "");
    return () => {
      for (const el of found) el.removeAttribute("data-ditunjuk");
    };
  }, [marked]);

  const pressNow = useRef(press);
  useEffect(() => {
    pressNow.current = press;
  });
  const value = useMemo<QuickMenu>(() => ({ open, press: (...args) => pressNow.current(...args) }), [open]);

  const spot = menu?.spot;
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    // Di dalam anak menu, huruf dipakai untuk mencari pilihannya.
    if (!spot || (e.target as HTMLElement).closest("[role=menu]") !== e.currentTarget || e.altKey || e.repeat) return;
    const key = e.key.toLowerCase();
    const mod = e.ctrlKey || e.metaKey;
    if (spot.kind === "jam") {
      const el = document.querySelector<HTMLElement>(`[data-block="${spot.block.id}"]`);
      if (el && !mod && BLOCK_KEYS.includes(key) && press(key, el, menu!.at)) e.preventDefault();
      return;
    }
    if (spot.kind !== "tugas") return;
    // Enter milik pilihan yang sedang disorot.
    if (key === "enter" && e.target !== e.currentTarget) return;
    if (mod ? key === "c" && press("copy", spot.id, menu!.at) : press(key, spot.id, menu!.at)) e.preventDefault();
  };
  const back = () => {
    const el = focused.current;
    if (!el) return;
    const again = () => {
      // Kalau pilihannya membuka kotak lain, fokusnya milik kotak itu.
      if (document.activeElement !== document.body) return;
      const now = el.isConnected ? el : taskElements().find((other) => other.dataset.tugas === el.dataset.tugas);
      now?.focus({ preventScroll: true });
    };
    setTimeout(again);
    // Sekali lagi untuk kartu yang pindah kolom, karena di sana kartunya dibuat baru.
    if (el.dataset.tugas) setTimeout(again, 150);
  };

  return (
    <QuickMenuContext value={value}>
      {children}
      {menu && spot && (
        <DropdownMenu key={menu.turn} open={shown} onOpenChange={setShown}>
          <DropdownMenuTrigger asChild>
            <span aria-hidden className="pointer-events-none fixed size-0" style={{ left: menu.at.x, top: menu.at.y }} />
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="start"
            sideOffset={2}
            collisionPadding={8}
            aria-label="Menu cepat"
            className={spot.kind === "jam" ? "w-72" : "w-60"}
            onKeyDown={onKeyDown}
            onContextMenu={(e) => e.preventDefault()}
            onCloseAutoFocus={(e) => {
              e.preventDefault();
              back();
            }}
          >
            {spot.kind === "tugas" && (
              <TaskItems
                id={spot.id}
                inPanel={spot.inPanel ?? false}
                timing={running?.taskId === spot.id}
                actions={actions}
                press={(key) => press(key, spot.id, menu.at)}
              />
            )}
            {spot.kind === "jam" && <BlockItems block={spot.block} mayPlan={mayPlan(spot.block)} edit={() => setDraft({ ...spot.block, block: spot.block } as BlockDraft)} remove={() => blocks.remove(spot.block)} move={blocks.update} copy={blocks.copy} done={(id) => void withTask(id, toggleDone)} />}
            {spot.kind === "proyek" && <ProjectItems project={spot.project} openTrash={() => setTrashOf(spot.project)} />}
            {spot.kind === "kolom" && <ColumnItems id={spot.id} projectId={spot.projectId} />}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {picking && <TaskPicker key={`${picking.id}-${picking.part}`} {...picking} actions={actions} close={() => { setPicking(null); back(); }} />}
      <DraftDialog draft={draft} close={() => setDraft(null)} />
      <TrashDialog project={trashOf} onClose={() => setTrashOf(null)} />
    </QuickMenuContext>
  );
}

function DraftDialog({ draft, close }: { draft: BlockDraft | null; close: () => void }) {
  const panel = useTaskPanel();
  return <BlockDialog draft={draft} onClose={close} {...(draft?.block ? { onOpenTask: panel.open } : {})} />;
}

interface Finger {
  /** Yang terakhir menyentuh layar jari, bukan mouse. */
  touch: boolean;
  /** Klik berikutnya dari jari yang membuka atau menutup menu, jadi bukan ketukan pada yang ada di bawahnya. */
  swallow: boolean;
}
interface Latest {
  spotOf: (el: Element | null) => Spot | null;
  open: QuickMenu["open"];
  client: QueryClient;
}
/** Klik kanan, jari yang ditahan, dan klik yang membuka tab baru, di mana pun tugas atau proyeknya tampil. */
function useMouseAndFinger(latest: { current: Latest }, { current: finger }: { current: Finger }) {
  useEffect(() => {
    let held: { timer: number; x: number; y: number } | null = null;
    const letGo = () => {
      clearTimeout(held?.timer);
      held = null;
    };
    /** Selama ada menu yang terbuka, halaman di bawahnya tidak menerima mouse. Yang di bawah kursor dicari sendiri. */
    const under = (e: MouseEvent): Element | null => {
      const direct = e.target as Element;
      if (direct !== document.body && direct !== document.documentElement) return direct;
      const before = document.body.style.pointerEvents;
      document.body.style.pointerEvents = "auto";
      const found = document.elementFromPoint(e.clientX, e.clientY);
      document.body.style.pointerEvents = before;
      return found;
    };
    const onContext = (e: MouseEvent) => {
      if (e.defaultPrevented) return;
      const el = under(e);
      if (!el || el.closest("input,textarea,[contenteditable=true]")) return;
      const spot = latest.current.spotOf(el);
      if (!spot) return;
      e.preventDefault();
      if (!finger.touch) latest.current.open(spot, { x: e.clientX, y: e.clientY });
    };
    const onDown = (e: PointerEvent) => {
      const el = e.target as Element;
      finger.touch = e.pointerType === "touch";
      // Ketukan di luar menu hanya menutupnya. Tanpa ini ketukannya tembus ke tombol atau link di bawahnya.
      finger.swallow = finger.touch && document.querySelector(OPEN_MENU) !== null && !el.closest(OPEN_MENU);
      letGo();
      // Yang bisa digeser dengan jari ditahan mengurus sendiri: menunya muncul kalau dilepas tanpa digeser.
      if (!finger.touch || !e.isPrimary || el.closest("[data-seret],[data-tugas]")?.hasAttribute("data-seret")) return;
      const spot = latest.current.spotOf(el);
      if (!spot) return;
      const at = { x: e.clientX, y: e.clientY };
      held = {
        ...at,
        timer: window.setTimeout(() => {
          held = null;
          navigator.vibrate?.(12);
          latest.current.open(spot, at);
        }, HOLD),
      };
    };
    const onMove = (e: PointerEvent) => {
      if (held && Math.hypot(e.clientX - held.x, e.clientY - held.y) > 9) letGo();
    };
    const onClick = (e: MouseEvent) => {
      if (finger.swallow) {
        finger.swallow = false;
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      const middle = e.type === "auxclick" && e.button === 1;
      if (!middle && !(e.type === "click" && modKey(e))) return;
      const hit = (e.target as Element).closest<HTMLElement>("[data-tugas]");
      if (!hit || hit.hasAttribute("data-tombol")) return;
      e.preventDefault();
      e.stopPropagation();
      const id = hit.dataset.tugas!;
      window.open(taskUrl(findTask(latest.current.client, id) ?? { id }), "_blank", "noopener");
    };
    // Tanpa ini klik tengah memulai gulir otomatis.
    const onMouseDown = (e: MouseEvent) => {
      if (e.button === 1 && (e.target as Element).closest("[data-tugas]")) e.preventDefault();
    };
    window.addEventListener("contextmenu", onContext);
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("pointermove", onMove, true);
    window.addEventListener("pointerup", letGo, true);
    window.addEventListener("pointercancel", letGo, true);
    window.addEventListener("click", onClick, true);
    window.addEventListener("auxclick", onClick, true);
    window.addEventListener("mousedown", onMouseDown, true);
    return () => {
      letGo();
      window.removeEventListener("contextmenu", onContext);
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("pointermove", onMove, true);
      window.removeEventListener("pointerup", letGo, true);
      window.removeEventListener("pointercancel", letGo, true);
      window.removeEventListener("click", onClick, true);
      window.removeEventListener("auxclick", onClick, true);
      window.removeEventListener("mousedown", onMouseDown, true);
    };
  }, [latest, finger]);
}

/** Tugasnya ikut berubah selama menunya terbuka, misalnya setelah satu label dicentang. */
function useLiveTask(id: string): { task: TaskCard | undefined; board: Board | undefined } {
  const client = useQueryClient();
  const cached = useMemo(() => findTask(client, id), [client, id]);
  const { data: detail } = useTask(cached ? undefined : id);
  const first = cached ?? detail;
  const { data: board } = useBoard(first?.projectId);
  return { task: board?.tasks.find((t) => t.id === id) ?? first, board };
}

const Hint = ({ children }: { children: ReactNode }) => <DropdownMenuShortcut className="tracking-normal pointer-coarse:hidden">{children}</DropdownMenuShortcut>;

interface TaskItemsProps {
  id: string;
  inPanel: boolean;
  timing: boolean;
  actions: ReturnType<typeof useTaskActions>;
  press: (key: string) => void;
}
function TaskItems({ id, inPanel, timing, actions, press }: TaskItemsProps) {
  const me = useMe();
  const panel = useTaskPanel();
  const { task, board } = useLiveTask(id);
  const { data: labels } = useLabels();
  if (!task) return <Skeleton className="m-1 h-32" />;
  const [canEdit, open] = [actions.canEdit(task), board?.project.archived !== true];
  const others = actions.otherProjects(task);
  const list = { task, board, actions, press };
  return (
    <>
      <DropdownMenuLabel className="text-muted-foreground flex gap-1.5 text-xs font-normal">
        <span className="shrink-0">{task.code}</span>
        <span className="truncate">{task.title}</span>
      </DropdownMenuLabel>
      {!inPanel && (
        <DropdownMenuItem onSelect={() => panel.open(id)}>
          <PanelRight /> Buka <Hint>Enter</Hint>
        </DropdownMenuItem>
      )}
      {!coarse() && (
        <DropdownMenuItem onSelect={() => window.open(taskUrl(task), "_blank", "noopener")}>
          <ExternalLink /> Buka di tab baru <Hint>{MOD}+klik</Hint>
        </DropdownMenuItem>
      )}
      {canEdit && !inPanel && (
        <>
          <DropdownMenuSeparator />
          <Choices {...list} letter="s" name="Status" icon={<ColumnGlyph icon={board?.columns.find((c) => c.id === task.columnId)?.icon ?? "pause"} />}>
            <DropdownMenuRadioGroup
              value={task.columnId ?? ""}
              onValueChange={(next) => actions.move(task, board?.columns.find((c) => c.id === next) ?? null)}
            >
              {board?.columns.map((c) => (
                <DropdownMenuRadioItem key={c.id} value={c.id}>
                  <ColumnGlyph icon={c.icon} /> {c.name}
                </DropdownMenuRadioItem>
              ))}
              <DropdownMenuRadioItem value="">
                <ColumnGlyph icon="pause" /> Backlog
              </DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
          </Choices>
          <Choices {...list} letter="p" name="Prioritas" icon={<PriorityIcon priority={task.priority} />}>
            <DropdownMenuRadioGroup value={task.priority} onValueChange={(next) => setPriority(actions, task, next as Priority)}>
              {PRIORITIES.map((p) => (
                <DropdownMenuRadioItem key={p} value={p}>
                  <PriorityIcon priority={p} /> {PRIORITY_LABEL[p]}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </Choices>
          <Choices {...list} letter="o" name="Orang" icon={<UserRound />}>
            <People task={task} board={board} actions={actions} />
          </Choices>
          <Choices {...list} letter="t" name="Tenggat" icon={<CalendarDays />}>
            {quickDates().map(([name, date]) => (
              <DropdownMenuItem key={date} onSelect={() => actions.setDue(task, date)}>
                {name}
                <DropdownMenuShortcut className="tracking-normal">
                  {weekdayName(date).slice(0, 3)}, {shortDate(date)}
                </DropdownMenuShortcut>
              </DropdownMenuItem>
            ))}
            <DropdownMenuItem onSelect={() => press("t")}>Tanggal lain…</DropdownMenuItem>
            {task.dueDate && !task.repeats && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => actions.setDue(task, null)}>Hapus tenggat</DropdownMenuItem>
              </>
            )}
          </Choices>
          <Choices {...list} letter="l" name="Label" icon={<Tag />}>
            {labels?.map((l) => (
              <DropdownMenuCheckboxItem
                key={l.id}
                checked={task.labelIds.includes(l.id)}
                onSelect={(e) => e.preventDefault()}
                onCheckedChange={(on) =>
                  actions.change(
                    task,
                    { labels: on ? { add: [l.id], remove: [] } : { add: [], remove: [l.id] } },
                    { labelIds: on ? [...task.labelIds, l.id] : task.labelIds.filter((x) => x !== l.id) },
                  )
                }
              >
                <span className={cn("size-2 rounded-full", DOT[l.color])} /> {l.name}
              </DropdownMenuCheckboxItem>
            ))}
            {Boolean(labels?.length) && <DropdownMenuSeparator />}
            <DropdownMenuItem onSelect={() => press("l")}>Label baru…</DropdownMenuItem>
          </Choices>
          {others.length > 0 && (
            <Choices {...list} letter="y" name="Pindah proyek" icon={<FolderInput />}>
              {others.map((p) => (
                <DropdownMenuItem key={p.id} onSelect={() => actions.transfer(task, p)}>
                  <span className={cn("mx-1 size-2 rounded-full", DOT[p.color])} /> {p.name}
                </DropdownMenuItem>
              ))}
            </Choices>
          )}
        </>
      )}
      <DropdownMenuSeparator />
      {canEdit && (
        <Do icon={task.done ? CircleDashed : CircleCheck} hint="E" onSelect={() => press("e")}>
          {task.done ? "Buka lagi" : "Tandai selesai"}
        </Do>
      )}
      {isStaff(me) && open && (
        <>
          <Do icon={Clock} hint="J" onSelect={() => press("j")}>
            Atur jam…
          </Do>
          <Do icon={timing ? Square : Play} hint="M" onSelect={() => press("m")}>
            {timing ? "Hentikan hitungan waktu" : "Mulai hitung waktu"}
          </Do>
        </>
      )}
      <Do icon={Link2} hint={`${MOD}+C`} onSelect={() => press("copy")}>
        Salin link
      </Do>
      {canEdit && (
        <Do icon={Copy} hint="D" onSelect={() => press("d")}>
          Buat salinan
        </Do>
      )}
      {actions.canDelete(task) && (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onSelect={() => press("delete")}>
            <Trash2 /> Hapus <Hint>Delete</Hint>
          </DropdownMenuItem>
        </>
      )}
    </>
  );
}

function Do({ icon: Icon, hint, onSelect, children }: { icon: LucideIcon; hint?: string; onSelect: () => void; children: ReactNode }) {
  return (
    <DropdownMenuItem onSelect={onSelect}>
      <Icon /> {children} {hint && <Hint>{hint}</Hint>}
    </DropdownMenuItem>
  );
}

/** Dengan mouse pilihannya melebar ke samping. Dengan jari dibuka sebagai daftar tersendiri, karena tidak muat di samping. */
function Choices({ letter, name, icon, press, children }: { letter: keyof typeof PARTS; name: string; icon: ReactNode; press: (key: string) => void; children: ReactNode }) {
  if (coarse())
    return (
      <DropdownMenuItem onSelect={() => press(letter)}>
        {icon} {name}…
      </DropdownMenuItem>
    );
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger className="[&>svg:last-child]:ml-1">
        {icon} {name} <Hint>{letter.toUpperCase()}</Hint>
      </DropdownMenuSubTrigger>
      <DropdownMenuPortal>
        <DropdownMenuSubContent collisionPadding={8} className="max-h-(--radix-dropdown-menu-content-available-height) min-w-48 overflow-y-auto">
          {children}
        </DropdownMenuSubContent>
      </DropdownMenuPortal>
    </DropdownMenuSub>
  );
}

function People({ task, board, actions }: Pick<TaskItemsProps, "actions"> & { task: TaskCard; board: Board | undefined }) {
  const { data: people = [] } = usePeople();
  const choices = people.filter((p) => board?.assignableIds.includes(p.id) || task.assigneeIds.includes(p.id));
  return choices.map((p) => (
    <DropdownMenuCheckboxItem
      key={p.id}
      checked={task.assigneeIds.includes(p.id)}
      onSelect={(e) => e.preventDefault()}
      onCheckedChange={(on) =>
        actions.change(
          task,
          { assignees: on ? { add: [p.id], remove: [] } : { add: [], remove: [p.id] } },
          { assigneeIds: on ? [...task.assigneeIds, p.id] : task.assigneeIds.filter((x) => x !== p.id) },
        )
      }
    >
      <UserAvatar id={p.id} name={p.name} className="size-5 text-[0.5625rem]" /> {p.name}
    </DropdownMenuCheckboxItem>
  ));
}

function setPriority(actions: TaskItemsProps["actions"], task: TaskCard, priority: Priority): void {
  if (priority !== task.priority) actions.change(task, { priority }, { priority });
}

/** Di hari Minggu, besok dan Senin depan hari yang sama, jadi cukup satu. */
const quickDates = (): [name: string, date: string][] => {
  const [now, monday] = [today(), addDays(weekStart(today()), 7)];
  const tomorrow = addDays(now, 1);
  return [["Hari ini", now], ["Besok", tomorrow], ...(monday === tomorrow ? [] : [["Senin depan", monday] as [string, string]])];
};

/** Satu isian tugas, langsung di bawah kursor atau di sebelah tugasnya. */
function TaskPicker({ id, part, at, actions, close }: { id: string; part: Part; at: Point; actions: TaskItemsProps["actions"]; close: () => void }) {
  const { task, board } = useLiveTask(id);
  if (!task || !board) return null;
  const once =
    <T,>(run: (value: T) => void) =>
    (value: T) => {
      close();
      run(value);
    };
  return (
    <PickerAt at={at} onClose={close} label={`${PART_NAME[part]} ${task.title}`} className={part === "tenggat" ? "w-auto" : part === "status" ? "w-52" : ""}>
      {part === "status" && <ColumnList columns={board.columns} value={task.columnId} onPick={once((next) => actions.move(task, board.columns.find((c) => c.id === next) ?? null))} />}
      {part === "prioritas" && <PriorityList value={task.priority} onPick={once((next) => setPriority(actions, task, next))} />}
      {part === "orang" && <AssigneeList value={task.assigneeIds} allowed={board.assignableIds} onChange={(assigneeIds, assignees) => actions.change(task, { assignees }, { assigneeIds })} />}
      {part === "label" && <LabelList value={task.labelIds} onChange={(labelIds, labels) => actions.change(task, { labels }, { labelIds })} />}
      {part === "proyek" && (
        <ProjectList
          projects={actions.otherProjects(task)}
          value=""
          onPick={once((next) => {
            const to = actions.otherProjects(task).find((p) => p.id === next);
            if (to) actions.transfer(task, to);
          })}
        />
      )}
      {part === "tenggat" && (
        <>
          <div className="flex gap-1 border-b p-1.5">
            {quickDates().map(([name, date]) => (
              <Button key={date} variant="ghost" size="sm" className="flex-1 px-1 text-xs" onClick={() => once(() => actions.setDue(task, date))(null)}>
                {name}
              </Button>
            ))}
          </div>
          <DateList value={task.dueDate} clearable={!task.repeats} onPick={once((date) => actions.setDue(task, date))} />
        </>
      )}
    </PickerAt>
  );
}
const PART_NAME: Record<Part, string> = { status: "Status", prioritas: "Prioritas", orang: "Orang", tenggat: "Tenggat", label: "Label", proyek: "Pindahkan ke proyek" };

interface BlockItemsProps {
  block: WorkBlock;
  mayPlan: boolean;
  edit: () => void;
  remove: () => void;
  move: (block: WorkBlock, next: UpdateBlockInput) => void;
  copy: (block: WorkBlock, next: UpdateBlockInput) => void;
  done: (taskId: string) => void;
}
function BlockItems({ block, mayPlan, edit, remove, move, copy, done }: BlockItemsProps) {
  const client = useQueryClient();
  const { data: settings } = useSettings();
  const now = today();
  const clock = localTime(new Date(), TIME_ZONE);
  /** Jamnya sudah lewat dan belum dikerjakan: paling sering mau dipindah ke hari ini. */
  const missed = !block.task!.done && (block.date < now || (block.date === now && block.end <= clock));
  const toToday = async () => {
    const own = (await client.fetchQuery(load.blocks(now, now))).filter((b) => b.userId === block.userId && b.id !== block.id);
    const start = Math.max(toMinutes(settings?.workStart ?? "09:00"), toMinutes(clock));
    move(block, { date: now, ...freeSlot(own, minutesOf(block), start, toMinutes(settings?.workEnd ?? "17:00")) });
  };
  const later = (days: number) => <span className="text-muted-foreground text-xs">{mediumDate(addDays(block.date, days))}</span>;
  const panel = useTaskPanel();
  const me = useMe();
  const task = block.task!;
  return (
    <>
      <DropdownMenuLabel className="text-muted-foreground flex gap-1.5 text-xs font-normal">
        <span className="shrink-0 tabular-nums">
          {block.start}–{block.end}
        </span>
        <span className="truncate">{task.title}</span>
      </DropdownMenuLabel>
      {mayPlan && (
        <Do icon={Pencil} hint="Enter" onSelect={edit}>
          Ubah jam…
        </Do>
      )}
      <Do icon={PanelRight} onSelect={() => panel.open(task.id)}>
        Buka tugasnya
      </Do>
      {can(me, "tasks.edit") && (
        <Do icon={task.done ? CircleDashed : CircleCheck} hint="E" onSelect={() => done(task.id)}>
          {task.done ? "Buka lagi" : "Tandai selesai"}
        </Do>
      )}
      {mayPlan && (
        <>
          <DropdownMenuSeparator />
          {missed && (
            <Do icon={CalendarCheck2} onSelect={() => void toToday()}>
              Ke jam kosong hari ini
            </Do>
          )}
          <Do icon={ArrowRight} hint="B" onSelect={() => move(block, { date: addDays(block.date, 1) })}>
            {block.date === now ? "Ke besok" : "Sehari kemudian"} {later(1)}
          </Do>
          <Do icon={CalendarArrowUp} hint="N" onSelect={() => move(block, { date: addDays(block.date, 7) })}>
            {block.date === now ? "Ke minggu depan" : "Seminggu kemudian"} {later(7)}
          </Do>
          <DropdownMenuSeparator />
          <Do icon={Copy} onSelect={() => copy(block, { date: addDays(block.date, 1) })}>
            Salin ke {mediumDate(addDays(block.date, 1))}
          </Do>
          <Do icon={Copy} onSelect={() => copy(block, { date: addDays(block.date, 7) })}>
            Salin ke {mediumDate(addDays(block.date, 7))}
          </Do>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onSelect={remove}>
            <Trash2 /> Hapus dari jadwal <Hint>Delete</Hint>
          </DropdownMenuItem>
        </>
      )}
    </>
  );
}

function ProjectItems({ project, openTrash }: { project: Project; openTrash: () => void }) {
  const me = useMe();
  const navigate = useNavigate();
  const newTask = useNewTask();
  const pin = usePin();
  const { id, archived, pinned } = project;
  const canEdit = can(me, "tasks.edit") && !archived;
  const url = `${location.origin}/proyek/${id}`;
  return (
    <>
      <DropdownMenuLabel className="text-muted-foreground truncate text-xs font-normal">{project.name}</DropdownMenuLabel>
      <Do icon={PanelRight} onSelect={() => void navigate({ to: "/proyek/$projectId", params: { projectId: id } })}>
        Buka
      </Do>
      {!coarse() && (
        <Do icon={ExternalLink} onSelect={() => window.open(url, "_blank", "noopener")}>
          Buka di tab baru
        </Do>
      )}
      <DropdownMenuSeparator />
      {canEdit && (
        <Do icon={Plus} onSelect={() => newTask({ projectId: id })}>
          Tugas baru di sini
        </Do>
      )}
      {!archived && (
        <Do icon={pinned ? PinOff : Pin} onSelect={() => pin({ id, pinned: !pinned })}>
          {pinned ? "Lepas sematan" : "Sematkan di atas"}
        </Do>
      )}
      <Do icon={Link2} onSelect={() => void copyText(url, "Link proyek disalin")}>
        Salin link
      </Do>
      {isStaff(me) && canEdit && (
        <Do icon={Trash2} onSelect={openTrash}>
          Tempat sampah
        </Do>
      )}
      {project.canManage && (
        <Do icon={Settings2} onSelect={() => void navigate({ to: "/proyek/$projectId/pengaturan", params: { projectId: id } })}>
          Pengaturan proyek
        </Do>
      )}
    </>
  );
}

function ColumnItems({ id, projectId }: { id: string; projectId: string }) {
  const navigate = useNavigate();
  const newTask = useNewTask();
  const { data: board } = useBoard(projectId);
  const column = board?.columns.find((c) => c.id === id);
  if (!board || !column) return null;
  return (
    <>
      <DropdownMenuLabel className="text-muted-foreground truncate text-xs font-normal">Kolom {column.name}</DropdownMenuLabel>
      <Do icon={Plus} onSelect={() => newTask({ projectId, columnId: id })}>
        Tugas baru di sini
      </Do>
      {board.project.canManage && (
        <Do icon={Settings2} onSelect={() => void navigate({ to: "/proyek/$projectId/pengaturan", params: { projectId } })}>
          Atur kolom
        </Do>
      )}
    </>
  );
}

/** Titik tiga yang membuka menu yang sama dengan klik kanan. Hanya untuk mouse; dengan jari, tugasnya ditahan. */
export function MoreButton({ id, className }: { id: string; className?: string }) {
  const { open } = useQuickMenu();
  return (
    <Button
      variant="ghost"
      size="icon-xs"
      tabIndex={-1}
      data-tugas={id}
      data-tombol
      aria-label="Menu tugas"
      title="Menu, sama dengan klik kanan"
      className={cn("text-muted-foreground opacity-0 group-hover/tugas:opacity-100 data-ditunjuk:opacity-100 pointer-coarse:hidden", className)}
      onMouseDown={(e) => {
        // Fokusnya tetap di tugasnya, dan kartunya tidak ikut terangkat.
        e.preventDefault();
        e.stopPropagation();
      }}
      onClick={(e) => {
        e.stopPropagation();
        open({ kind: "tugas", id }, below(e.currentTarget));
      }}
    >
      <Ellipsis className="size-4" />
    </Button>
  );
}
