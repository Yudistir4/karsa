import { addDays, formatDuration, type AllTasks, type MyTask, type TaskCard, type WorkBlock } from "@karsa/shared";
import { cn } from "cn";
import { ArrowRight, CalendarDays, Check, ChevronDown, Plus, RotateCcw, Trash2, TriangleAlert } from "lucide-react";
import { useDeferredValue, useMemo, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Command, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { keepForToast } from "@/components/ui/layer";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { taskOf, useBlockEdit } from "@/hooks/use-block-edit";
import { useLiveTask } from "@/hooks/use-live-task";
import { useNow } from "@/hooks/use-now";
import { useTaskActions } from "@/hooks/use-task-actions";
import { api } from "@/lib/api";
import { dueBefore, hasBegun, hasEnded, minutesOf, nextSession, overlapping, type Slot } from "@/lib/day-plan";
import { mediumDate, moment, shortDate, today } from "@/lib/format";
import { span } from "@/lib/gantt";
import { can, TASK_KEYS, useAllTasks, useBlocks, useMe, useOnlyPerson, usePersonName, useProjects, useSend, useSettings, useTaskBlocks, useTeam } from "@/lib/queries";
import { lastProject, rememberProject } from "@/lib/remembered";
import { ColumnGlyph, DOT } from "./common";
import { isRecord, nextText } from "./done-tick";
import { lateText } from "./late-mark";
import { ColumnPicker, DatePicker } from "./pickers";

/** Jadwal yang diubah, atau yang baru akan dibuat. */
export type BlockDraft = Pick<WorkBlock, "date" | "start" | "end" | "userId"> & { block?: WorkBlock; task?: { id: string; title: string }; at?: DOMRect };

/** Tempat kartunya muncul: di samping baloknya, atau di titik yang ditekan kalau baloknya selebar layar. */
export function besides(el: Element, point?: { x: number; y: number }): DOMRect {
  const box = el.getBoundingClientRect();
  if (box.width < window.innerWidth / 3) return box;
  return new DOMRect(point?.x ?? box.left + 48, point?.y ?? box.top + 20, 0, 0);
}

/** Jam baru untuk tugas ini, di hari pertamanya yang belum lewat. */
export function planDraft(task: TaskCard, userId: string): BlockDraft {
  const [dates, now] = [span(task), today()];
  return { date: dates && dates.start > now ? dates.start : now, start: "09:00", end: "10:00", userId, task };
}

interface Props {
  draft: BlockDraft | null;
  onClose: () => void;
  /** Membuka tugasnya. Tidak diisi di panel tugas itu sendiri. */
  onOpenTask?: (id: string) => void;
  /** Menuju hari sesi lanjutannya. */
  onGo?: (date: string) => void;
}
export function BlockDialog({ draft, onClose, onOpenTask, onGo }: Props) {
  // Di HP tidak ada tempat di samping baloknya.
  const card = draft?.at && window.innerWidth >= 640 ? draft : null;
  const form = (shown: BlockDraft) => (
    <BlockForm key={`${shown.block?.id}-${shown.date}-${shown.start}`} draft={shown} inCard={shown === card} close={onClose} {...(onOpenTask ? { onOpenTask } : {})} {...(onGo ? { onGo } : {})} />
  );
  return (
    <>
      <Dialog open={draft !== null && !card} onOpenChange={(open) => !open && onClose()}>
        <DialogContent className="sm:max-w-md">{draft && !card && form(draft)}</DialogContent>
      </Dialog>
      {card && (
        <BlockCard key={card.block?.id} id={card.block?.id ?? ""} at={card.at!} label={card.task?.title ?? ""} onClose={onClose}>
          {form(card)}
        </BlockCard>
      )}
    </>
  );
}
/** Kartu di samping baloknya. Balok lain tetap bisa langsung ditekan tanpa menutup yang ini dulu. */
function BlockCard({ id, at, label, onClose, children }: { id: string; at: DOMRect; label: string; onClose: () => void; children: ReactNode }) {
  const anchor = useRef({ getBoundingClientRect: () => at });
  return (
    <Popover open onOpenChange={(open) => !open && onClose()}>
      <PopoverAnchor virtualRef={anchor} />
      <PopoverContent
        side={at.width ? "right" : "bottom"}
        align="start"
        sideOffset={8}
        aria-label={label}
        className="w-88"
        onInteractOutside={keepForToast}
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          if (document.activeElement === document.body) document.querySelector<HTMLElement>(`[data-block="${id}"]`)?.focus({ preventScroll: true });
        }}
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          (e.currentTarget as HTMLElement).focus();
        }}
      >
        {children}
      </PopoverContent>
    </Popover>
  );
}

/** Yang paling sering diubah dari jadwal: tugasnya sudah selesai, atau pindah tahap. */
function BlockStatus({ taskId, done, close }: { taskId: string; done: boolean; close: () => void }) {
  const actions = useTaskActions();
  const { task, board } = useLiveTask(taskId);
  if (task && !actions.canEdit(task)) return null;
  const finished = task?.done ?? done;
  const next = board?.columns.find((c) => c.isDone !== finished);
  const column = board?.columns.find((c) => c.id === task?.columnId);
  return (
    <div className="flex gap-2">
      <Button
        type="button"
        size="sm"
        variant={finished ? "outline" : "default"}
        className="flex-1 pointer-coarse:h-11"
        disabled={!task || !next}
        onClick={() => {
          actions.move(task!, next!);
          close();
        }}
      >
        {finished ? <RotateCcw /> : <Check />} {finished ? "Buka lagi" : "Tandai selesai"}
      </Button>
      {task && board && (
        <ColumnPicker align="end" columns={board.columns} value={task.columnId} onChange={(id) => actions.move(task, board.columns.find((c) => c.id === id) ?? null)}>
          <Button type="button" variant="outline" size="sm" aria-label="Status tugas" className="max-w-40 font-normal pointer-coarse:h-11">
            <ColumnGlyph icon={column?.icon ?? "pause"} />
            <span className="truncate">{column?.name ?? "Backlog"}</span>
            <ChevronDown className="text-muted-foreground" />
          </Button>
        </ColumnPicker>
      )}
    </div>
  );
}

/** Jamnya sudah dijalani tapi tugasnya belum selesai: lanjut kapan? Jam yang ini tidak ikut berubah. */
function BlockNext({ block, close, onOther, onGo }: { block: WorkBlock & { task: object }; close: () => void; onOther: (date: string, slot: Slot) => void; onGo?: (date: string) => void }) {
  const edit = useBlockEdit();
  const now = moment(useNow());
  const tomorrow = addDays(now.date, 1);
  const { data: settings } = useSettings();
  const { data: listNow } = useBlocks(now.date, now.date);
  const { data: listNext } = useBlocks(tomorrow, tomorrow);
  const { next } = block;
  if (next)
    return (
      <p className="text-muted-foreground flex items-center gap-1.5 text-[0.8125rem]">
        <ArrowRight className="size-3.5 shrink-0" /> Dilanjutkan
        {onGo ? (
          <button
            type="button"
            className="text-foreground cursor-pointer font-medium tabular-nums underline-offset-4 hover:underline"
            onClick={() => {
              close();
              onGo(next.date);
            }}
          >
            {nextText(next)}
          </button>
        ) : (
          <span className="tabular-nums">{nextText(next)}</span>
        )}
      </p>
    );
  const on = (list: WorkBlock[] | undefined, date: string) => (list && settings ? nextSession(list, block, date, settings, now) : null);
  const choices = [
    { name: "Hari ini", date: now.date, slot: on(listNow, now.date) },
    { name: "Besok", date: tomorrow, slot: on(listNext, tomorrow) },
  ].flatMap(({ slot, ...c }) => (slot ? [{ ...c, slot }] : []));
  const [first] = choices;
  return (
    <div className="grid gap-1.5">
      <p className="text-[0.8125rem]">
        Belum selesai? <span className="text-muted-foreground">Lanjutkan, jam ini tetap tercatat.</span>
      </p>
      <div className="flex flex-wrap gap-1.5">
        {choices.map(({ name, date, slot }) => (
          <Button
            key={name}
            type="button"
            variant="outline"
            size="sm"
            className="px-2.5 font-normal pointer-coarse:h-11"
            title={`${slot.start}–${slot.end}`}
            onClick={() => {
              edit.resume(block, { userId: block.userId, date, ...slot });
              close();
            }}
          >
            {name} <span className="tabular-nums">{slot.start}</span>
          </Button>
        ))}
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="text-muted-foreground px-2.5 font-normal pointer-coarse:h-11"
          disabled={!listNext || !settings}
          onClick={() => onOther(first?.date ?? tomorrow, first?.slot ?? { start: block.start, end: block.end })}
        >
          Jam lain…
        </Button>
      </div>
    </div>
  );
}

/** Harinya di luar tenggat. `saved`: jamnya sudah tersimpan, jadi tenggatnya bisa langsung diundur dari sini. */
function BlockDue({ taskId, date, saved }: { taskId: string; date: string; saved: boolean }) {
  const actions = useTaskActions();
  const { task } = useLiveTask(taskId);
  const due = dueBefore(task, date);
  if (!task || !due) return null;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <p className="text-destructive mr-auto flex items-center gap-1.5 text-[0.8125rem]">
        <TriangleAlert className="size-3.5 shrink-0" aria-hidden /> {lateText(due)}
      </p>
      {saved && actions.canEdit(task) && <Postpone task={task} date={date} />}
    </div>
  );
}
/** Mundur sampai sesi terakhirnya, milik siapa pun, supaya tidak ada yang tetap lewat tenggat. */
function Postpone({ task, date }: { task: TaskCard; date: string }) {
  const actions = useTaskActions();
  const { data } = useTaskBlocks(task.id);
  const last = data?.reduce((max, b) => (b.date > max ? b.date : max), date);
  return (
    <Button type="button" variant="outline" size="sm" className="px-2.5 font-normal pointer-coarse:h-11" disabled={!last} onClick={() => actions.setDue(task, last!)}>
      Undur ke {shortDate(last ?? date)}
    </Button>
  );
}

interface FormProps {
  draft: BlockDraft;
  inCard: boolean;
  close: () => void;
  onOpenTask?: (id: string) => void;
  onGo?: (date: string) => void;
}
function BlockForm({ draft, inCard, close, onOpenTask, onGo }: FormProps) {
  const me = useMe();
  const team = useTeam();
  const nameOf = usePersonName();
  const edit = useBlockEdit();
  /** Sesi yang sedang dilanjutkan di jam lain. Isian di bawahnya jadi milik sesi barunya. */
  const [before, setBefore] = useState<WorkBlock | null>(null);
  const block = before ? undefined : draft.block;
  const [date, setDate] = useState(draft.date);
  const [start, setStart] = useState(draft.start);
  // Kotak jam bawaan browser tidak mengenal 24:00, jadi tengah malam ditulis 00:00.
  const [endText, setEnd] = useState(draft.end === "24:00" ? "00:00" : draft.end);
  const [userId, setUser] = useState(draft.userId);
  const end = endText === "00:00" ? "24:00" : endText;
  const valid = Boolean(start && endText && end > start);
  const { data: others = [] } = useBlocks(date, date);
  const clash = valid ? overlapping(others.filter((b) => b.userId === userId && b.id !== block?.id), { start, end }) : [];
  const task = draft.block?.task ?? draft.task;
  const mine = userId === me.id;
  const mayPickPerson = can(me, "tasks.edit") && team.length > 1;
  const canSave = block ? block.userId === me.id || can(me, "tasks.edit") : true;

  const create = (picked: { id: string; title: string } | MyTask) => {
    edit.create({ taskId: picked.id, date, start, end, userId }, picked.title, "projectName" in picked ? taskOf(picked) : undefined);
    close();
  };
  const changed = !block || block.date !== date || block.start !== start || block.end !== end || block.userId !== userId;
  const save = () => {
    if (!valid || !task) return;
    if (before) {
      edit.resume(before, { date, start, end, userId });
      return close();
    }
    if (!block) return create(task);
    if (changed) edit.update(block, { date, start, end, userId });
    close();
  };

  const title = task?.title ?? "Kerjakan apa?";
  const goesOn = block?.task && canSave && !block.task.done && hasBegun(block, moment()) ? (block as WorkBlock & { task: object }) : null;
  const about = before ? "Lanjutkan di jam lain. Jam lamanya tetap tercatat." : block?.task ? `${block.task.projectName} · ${block.task.code}` : task ? "Sisihkan jam untuk mengerjakannya" : "Atur jamnya, lalu pilih tugasnya";
  return (
    <form
      className="grid min-w-0 gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      {inCard ? (
        <div>
          <h2 className="font-semibold text-pretty break-words">{title}</h2>
          <p className="text-muted-foreground mt-0.5 text-[0.8125rem]">{about}</p>
        </div>
      ) : (
        <DialogHeader>
          <DialogTitle className="pr-6 text-left">{title}</DialogTitle>
          <DialogDescription className="text-left">{about}</DialogDescription>
        </DialogHeader>
      )}
      {block?.task && onOpenTask && <BlockStatus taskId={block.task.id} done={block.task.done} close={close} />}
      {goesOn && (
        <BlockNext
          block={goesOn}
          close={close}
          {...(onGo ? { onGo } : {})}
          onOther={(day, slot) => {
            setBefore(goesOn);
            setDate(day);
            setStart(slot.start);
            setEnd(slot.end === "24:00" ? "00:00" : slot.end);
          }}
        />
      )}
      <fieldset disabled={!canSave} className={cn("grid gap-3", goesOn && "border-t pt-4")}>
        <div className="flex flex-wrap items-center gap-2">
          <DatePicker value={date} clearable={false} onChange={(next) => next && setDate(next)}>
            <Button type="button" variant="outline" size="sm" className="h-9 font-normal pointer-coarse:h-11">
              <CalendarDays className="text-muted-foreground" /> {mediumDate(date)}
            </Button>
          </DatePicker>
          <div className="flex items-center gap-1.5">
            <Input type="time" step={300} required aria-label="Dari jam" value={start} onChange={(e) => setStart(e.target.value)} className="w-auto tabular-nums" />
            <span aria-hidden className="text-muted-foreground">
              –
            </span>
            <Input type="time" step={300} required aria-label="Sampai jam" value={endText} onChange={(e) => setEnd(e.target.value)} className="w-auto tabular-nums" />
          </div>
          <span className="text-muted-foreground text-xs">{valid && formatDuration(minutesOf({ start, end }))}</span>
        </div>
        {!valid && <p className="text-destructive text-[0.8125rem]">Jam selesai harus setelah jam mulai</p>}
        {clash.length > 0 && (
          <p className="text-destructive text-[0.8125rem] text-pretty">
            Bertumpuk dengan {clash.map((b) => `${b.task?.title ?? "pekerjaan lain"} (${b.start}–${b.end})`).join(", ")}
          </p>
        )}
        {task && !(block && isRecord(block, hasEnded(block, moment()))) && <BlockDue taskId={task.id} date={date} saved={block?.date === date} />}
        {mayPickPerson && (
          <Select value={userId} onValueChange={setUser}>
            <SelectTrigger size="sm" className="w-full text-[0.8125rem]" aria-label="Dikerjakan oleh">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {team.map((p) => (
                <SelectItem key={p.id} value={p.id}>
                  {p.id === me.id ? `${p.name} (aku)` : p.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </fieldset>
      {!task && <TaskChoice userId={userId} name={mine ? "mu" : ` ${nameOf(userId)}`} date={date} disabled={!valid} onPick={create} />}
      {task && (
        <DialogFooter className="flex-row items-center">
          {block && canSave && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="text-destructive mr-auto"
              onClick={() => {
                edit.remove(block);
                close();
              }}
            >
              <Trash2 /> Hapus jam
            </Button>
          )}
          {block?.task && onOpenTask && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                close();
                onOpenTask(block.task!.id);
              }}
            >
              Buka tugas
            </Button>
          )}
          {canSave && changed && (
            <Button type="submit" size="sm" disabled={!valid}>
              {before ? "Lanjutkan" : "Simpan"}
            </Button>
          )}
        </DialogFooter>
      )}
    </form>
  );
}

const MAX_CHOICES = 40;

/** Tugas orang itu dulu: yang jadwalnya kena hari itu, lalu yang tenggatnya paling dekat. */
function rank(tasks: MyTask[], userId: string, alone: string | undefined, date: string): { own: MyTask[]; rest: MyTask[] } {
  const isOwn = (t: MyTask) => t.assigneeIds.includes(userId) || (alone === userId && !t.assigneeIds.length);
  const near = (t: MyTask) => {
    const s = span(t);
    return `${s && s.start <= date && date <= s.end ? 0 : 1}${t.dueDate ?? "9"}`;
  };
  const sorted = tasks.toSorted((a, b) => near(a).localeCompare(near(b)));
  return { own: sorted.filter(isOwn), rest: sorted.filter((t) => !isOwn(t)) };
}

interface ChoiceProps {
  userId: string;
  /** "mu" atau " Budi", untuk judul "Tugasmu". */
  name: string;
  date: string;
  disabled: boolean;
  onPick: (task: { id: string; title: string } | MyTask) => void;
}
function TaskChoice({ userId, name, date, disabled, onPick }: ChoiceProps) {
  const me = useMe();
  const { data } = useAllTasks();
  const alone = useOnlyPerson();
  const { data: projects = [] } = useProjects();
  const [query, setQuery] = useState("");
  const term = useDeferredValue(query.trim().toLowerCase());
  /** Tempat tugas baru. Yang terakhir dipakai paling atas, jadi cukup Enter kalau memang di sana. */
  const targets = useMemo(() => {
    const last = lastProject();
    return projects.filter((p) => !p.archived).sort((a, b) => Number(b.id === last) - Number(a.id === last));
  }, [projects]);
  const { own, rest } = useMemo(() => {
    const fits = (t: AllTasks["tasks"][number]) => !term || `${t.title} ${t.code} ${t.projectName}`.toLowerCase().includes(term);
    return rank((data?.tasks ?? []).filter(fits), userId, alone, date);
  }, [data, term, userId, alone, date]);
  const make = useSend(async ({ title, projectId }: { title: string; projectId: string }) => {
    const { id } = await api.post<{ id: string }>(`/projects/${projectId}/tasks`, { title, startDate: date, dueDate: date, assigneeIds: [userId] });
    rememberProject(projectId);
    onPick({ id, title });
  }, TASK_KEYS);
  const group = (heading: string, tasks: MyTask[]) =>
    tasks.length > 0 && (
      <CommandGroup heading={heading}>
        {tasks.slice(0, MAX_CHOICES).map((t) => (
          <CommandItem key={t.id} value={t.id} disabled={disabled} onSelect={() => onPick(t)}>
            <span className={cn("mx-1 size-2 shrink-0 rounded-full", DOT[t.projectColor])} aria-hidden />
            <span className="truncate">{t.title}</span>
            <span className="text-muted-foreground ml-auto max-w-28 shrink-0 truncate text-xs">{t.projectName}</span>
          </CommandItem>
        ))}
      </CommandGroup>
    );
  const title = query.trim();
  return (
    <Command shouldFilter={false} className="h-auto rounded-md border">
      <CommandInput autoFocus placeholder="Cari tugas, atau ketik nama tugas baru" value={query} onValueChange={setQuery} />
      <CommandList className="max-h-64">
        {group(`Tugas${name}`, own)}
        {group("Tugas lain", rest)}
        {title && targets.length > 0 && can(me, "tasks.edit") && (
          <CommandGroup heading={`Buat “${title}” di proyek`}>
            {targets.map((p) => (
              <CommandItem
                key={p.id}
                value={`baru-${p.id}`}
                disabled={disabled || make.isPending}
                onSelect={() => make.mutate({ title, projectId: p.id }, { onError: () => toast.dismiss("jam") })}
              >
                <Plus />
                <span className={cn("size-2 shrink-0 rounded-full", DOT[p.color])} aria-hidden />
                <span className="truncate">{p.name}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        )}
        {!own.length && !rest.length && !title && <p className="text-muted-foreground px-4 py-6 text-center text-[0.8125rem]">Belum ada tugas yang belum selesai</p>}
      </CommandList>
    </Command>
  );
}
