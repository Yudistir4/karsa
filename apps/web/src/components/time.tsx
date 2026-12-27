import { formatDuration, parseDuration, type Project, type TaskDetail, type TimeEntry } from "@karsa/shared";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import { CalendarDays, Pencil, Play, Plus, Square, Timer, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { api } from "@/lib/api";
import { mediumDate, shortDate, today } from "@/lib/format";
import { can, draftId, findTask, isStaff, TASK_KEYS, useBoard, useMe, usePersonName, useSend, useTaskTime, useTimer } from "@/lib/queries";
import { LoadError, Skeleton, UserAvatar } from "./common";
import { Fold } from "./fold";
import { Field } from "./form";
import { DatePicker } from "./pickers";
import { PropertyButton } from "./property-button";

export const TIMER_KEYS = [...TASK_KEYS, "timer"];
const MAX_ENTRY = 1440;
const MAX_ESTIMATE = 60_000;
const COLLAPSED = 3;

interface Running {
  running: TimeEntry | null;
}
export const useStopTimer = () =>
  useSend(async () => {
    const { stopped } = await api.post<{ stopped: TimeEntry | null }>("/timer/stop");
    if (stopped?.minutes) toast.success(`${formatDuration(stopped.minutes)} dicatat di ${stopped.taskCode}`);
    else toast("Belum sampai semenit, jadi tidak dicatat");
  }, TIMER_KEYS, undefined, (client) => client.setQueryData<Running>(["timer"], { running: null }));

export function useStartTimer() {
  const me = useMe();
  return useSend((taskId: string) => api.post("/timer", { taskId }), TIMER_KEYS, undefined, (client, taskId) => {
    const task = findTask(client, taskId);
    const project = client.getQueryData<Project[]>(["projects"])?.find((p) => p.id === task?.projectId);
    if (!task || !project) return;
    const place = { taskId, taskCode: task.code, taskTitle: task.title, projectId: project.id, projectName: project.name, projectColor: project.color };
    const running = { ...place, id: draftId(), userId: me.id, date: today(), minutes: null, startedAt: new Date().toISOString(), note: "" };
    client.setQueryData<Running>(["timer"], { running });
  });
}

/** Hanya teks ini yang digambar ulang tiap detik, bukan seluruh menu atau panelnya. */
function Elapsed({ since }: { since: string }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const seconds = Math.max(0, Math.floor((now - Date.parse(since)) / 1000));
  const two = (n: number) => String(n % 60).padStart(2, "0");
  return (
    <span role="timer" className="shrink-0 tabular-nums">
      {Math.floor(seconds / 3600)}:{two(Math.floor(seconds / 60))}:{two(seconds)}
    </span>
  );
}

function RunningTimer({ className }: { className?: string }) {
  const running = useTimer(isStaff(useMe())).data?.running;
  const stop = useStopTimer();
  if (!running?.startedAt) return null;
  return (
    <div className={cn("flex items-center gap-1 text-[0.8125rem]", className)}>
      {/* Berupa link supaya menu di HP ikut menutup saat tugasnya dibuka. */}
      <Link
        to="."
        search={(prev: object) => ({ ...prev, tugas: running.taskId })}
        className="hover:bg-accent focus-visible:ring-ring/50 flex h-8 min-w-0 flex-1 items-center gap-2.5 rounded-md px-2 outline-none pointer-coarse:h-10 focus-visible:ring-[3px]"
      >
        <Timer className="text-ok size-4 shrink-0" aria-hidden />
        <span className="min-w-0 flex-1 truncate" title={running.taskTitle}>
          <span className="sr-only">Sedang menghitung waktu </span>
          <span className="font-medium">{running.taskCode}</span> <span className="text-muted-foreground">{running.taskTitle}</span>
        </span>
        <Elapsed since={running.startedAt} />
      </Link>
      <Button variant="ghost" size="icon-sm" aria-label="Hentikan penghitung waktu" title="Hentikan" disabled={stop.isPending} onClick={() => stop.mutate(undefined)}>
        <Square className="fill-current" />
      </Button>
    </div>
  );
}

/** Penghitung waktu yang sedang jalan, di menu samping. */
export const TimerPill = () => <RunningTimer />;

/** Sama, untuk HP: menu sampingnya tersembunyi, jadi ditaruh di atas menu bawah. */
export const TimerBar = () => <RunningTimer className="bg-sidebar shrink-0 border-t px-2 py-1 md:hidden" />;

/** Semua anggota tim boleh mencatat waktu selama proyeknya aktif, jadi `canEdit` (izin mengubah tugas) tidak jadi syarat. */
export function TaskTime({ task }: { task: TaskDetail; canEdit: boolean }) {
  const me = useMe();
  const nameOf = usePersonName();
  const { data: entries, error, refetch } = useTaskTime(task.id);
  const running = useTimer().data?.running;
  const open = useBoard(task.projectId).data?.project.archived === false;
  const start = useStartTimer();
  const stop = useStopTimer();
  const remove = useSend((id: string) => api.delete(`/time/${id}`), TIMER_KEYS, "Catatan waktu dihapus");
  const [editing, setEditing] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const mine = running?.taskId === task.id ? running : null;
  const close = () => setEditing(null);

  return (
    <section>
      <div className="flex min-h-7 flex-wrap items-center gap-x-2 gap-y-1">
        <h3 className="mr-auto text-[0.8125rem] font-semibold">Waktu</h3>
        {open && (
          <Button variant="ghost" size="xs" className="h-7" aria-expanded={editing === "baru"} onClick={() => setEditing(editing === "baru" ? null : "baru")}>
            <Plus /> Catat manual
          </Button>
        )}
        {mine?.startedAt ? (
          <Button variant="outline" size="xs" className="h-7" disabled={stop.isPending} onClick={() => stop.mutate(undefined)}>
            <Square className="fill-current" /> Hentikan <Elapsed since={mine.startedAt} />
          </Button>
        ) : (
          open && (
            <Button variant="outline" size="xs" className="h-7" onClick={() => start.mutate(task.id)}>
              <Play /> Mulai hitung
            </Button>
          )
        )}
      </div>
      {open && running && !mine && (
        <p className="text-muted-foreground mt-1 text-xs">Kalau dimulai di sini, penghitung di {running.taskCode} berhenti dan waktunya disimpan.</p>
      )}
      <Total logged={task.loggedMin} estimate={task.estimateMin} />

      {editing === "baru" && (
        <div className="mt-2 rounded-lg border p-3">
          <EntryForm taskId={task.id} close={close} />
        </div>
      )}

      {error && !entries && <LoadError error={error} retry={() => void refetch()} />}
      {!entries && !error && <Skeleton className="mt-2 h-11" />}
      {entries?.length === 0 && <p className="text-muted-foreground mt-1 text-[0.8125rem] max-md:hidden">Belum ada waktu tercatat</p>}
      {entries && entries.length > 0 && (
        <Fold items={entries} limit={COLLAPSED} noun="catatan lama" className="mt-1 -ml-2">
          {(shown) => (
            <ul className="mt-2 divide-y rounded-lg border">
              {shown.map((entry) =>
                editing === entry.id ? (
                  <li key={entry.id} className="p-3">
                    <EntryForm taskId={task.id} entry={entry} close={close} />
                  </li>
                ) : (
                  <EntryRow
                    key={entry.id}
                    entry={entry}
                    name={nameOf(entry.userId)}
                    manageable={open && (entry.userId === me.id || can(me, "time.team"))}
                    onEdit={() => setEditing(entry.id)}
                    onRemove={() => setRemoving(entry.id)}
                  />
                ),
              )}
            </ul>
          )}
        </Fold>
      )}

      <AlertDialog open={removing !== null} onOpenChange={(o) => !o && setRemoving(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Hapus catatan waktu ini?</AlertDialogTitle>
            <AlertDialogDescription>Waktunya tidak ikut dihitung lagi dan tidak bisa dikembalikan.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Batal</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => removing && remove.mutate(removing)}>
              Hapus catatan
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}

function Total({ logged, estimate }: { logged: number; estimate: number | null }) {
  if (!estimate) return logged ? <p className="mt-1 text-[0.8125rem]">Total {formatDuration(logged)}</p> : null;
  const over = logged - estimate;
  const percent = Math.round((logged / estimate) * 100);
  return (
    <div className="mt-1">
      <p className="text-[0.8125rem]">
        {formatDuration(logged)} <span className="text-muted-foreground">dari perkiraan {formatDuration(estimate)}</span>
        {over > 0 && <span className="text-warn"> · lebih {formatDuration(over)}</span>}
      </p>
      <div
        role="progressbar"
        aria-label="Waktu terpakai dari perkiraan"
        aria-valuenow={Math.min(percent, 100)}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuetext={`${percent}%`}
        className="bg-secondary mt-1.5 h-1 overflow-hidden rounded-full"
      >
        <div
          className={cn("h-full rounded-full transition-[width]", over > 0 ? "bg-warn" : "bg-muted-foreground")}
          style={{ width: `${Math.min(percent, 100)}%` }}
        />
      </div>
    </div>
  );
}

function EntryRow({
  entry,
  name,
  manageable,
  onEdit,
  onRemove,
}: {
  entry: TimeEntry;
  name: string;
  manageable: boolean;
  onEdit: () => void;
  onRemove: () => void;
}) {
  const what = `catatan waktu ${name}, ${mediumDate(entry.date)}`;
  return (
    <li className="flex items-center gap-2.5 py-2 pr-1.5 pl-3 text-[0.8125rem]">
      <UserAvatar id={entry.userId} name={name} />
      <div className="min-w-0 flex-1">
        <p className="flex items-baseline gap-2">
          <span className="truncate font-medium">{name}</span>
          <span className="text-muted-foreground shrink-0 text-xs">{shortDate(entry.date)}</span>
        </p>
        {entry.note && <p className="text-muted-foreground text-xs break-words">{entry.note}</p>}
      </div>
      <span className="shrink-0 tabular-nums">
        {entry.minutes !== null ? formatDuration(entry.minutes) : <span className="text-ok">Sedang jalan</span>}
      </span>
      <div className={cn("flex shrink-0", !manageable && "w-1.5")}>
        {manageable && entry.minutes !== null && (
          <Button variant="ghost" size="icon-xs" className="text-muted-foreground size-7" aria-label={`Ubah ${what}`} onClick={onEdit}>
            <Pencil />
          </Button>
        )}
        {manageable && (
          <Button variant="ghost" size="icon-xs" className="text-muted-foreground size-7" aria-label={`Hapus ${what}`} onClick={onRemove}>
            <Trash2 />
          </Button>
        )}
      </div>
    </li>
  );
}

function EntryForm({ taskId, entry, close }: { taskId: string; entry?: TimeEntry; close: () => void }) {
  const [text, setText] = useState(entry?.minutes ? formatDuration(entry.minutes) : "");
  const [date, setDate] = useState(entry?.date ?? today());
  const [note, setNote] = useState(entry?.note ?? "");
  const minutes = parseDuration(text, MAX_ENTRY);
  const save = useSend(
    (values: { date: string; minutes: number; note: string }) =>
      entry ? api.patch(`/time/${entry.id}`, values) : api.post("/time", { taskId, ...values }),
    TASK_KEYS,
    entry ? "Catatan waktu diperbarui" : "Waktu dicatat",
  );
  const day = date === today() ? "Hari ini" : mediumDate(date);
  return (
    <form
      className="grid gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (minutes && !save.isPending) save.mutate({ date, minutes, note }, { onSuccess: close });
      }}
    >
      <div className="grid items-start gap-3 sm:grid-cols-2">
        <DurationField label="Lama" value={text} max={MAX_ENTRY} quick={[30, 60, 120, 240]} onChange={setText} />
        <Field label="Tanggal">
          {(id) => (
            <DatePicker value={date} max={today()} clearable={false} align="end" onChange={(d) => d && setDate(d)}>
              <Button id={id} type="button" variant="outline" aria-label={`Tanggal: ${day}`} className="justify-start font-normal">
                <CalendarDays /> {day}
              </Button>
            </DatePicker>
          )}
        </Field>
      </div>
      <Field label="Catatan">
        {(id) => <Input id={id} value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} placeholder="Boleh kosong" />}
      </Field>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={close}>
          Batal
        </Button>
        <Button type="submit" size="sm" disabled={!minutes || save.isPending}>
          {entry ? "Simpan" : "Catat"}
        </Button>
      </div>
    </form>
  );
}

const EXAMPLE = "Misalnya 45m, 1j 30m, atau 1,5 jam";

/** Lama waktu yang diketik bebas. Di bawahnya langsung terlihat terbaca berapa. */
interface DurationFieldProps {
  label: string;
  value: string;
  max: number;
  /** Pilihan sekali ketuk, dalam menit. */
  quick: number[];
  onChange: (value: string) => void;
}
function DurationField({ label, value, max, quick, onChange }: DurationFieldProps) {
  const minutes = parseDuration(value, max);
  const tooLong = parseDuration(value, Infinity) !== null;
  const wrong = value.trim() !== "" && !minutes;
  return (
    <Field
      label={label}
      hint={
        <span aria-live="polite" className={cn(wrong && "text-warn")}>
          {minutes ? `= ${formatDuration(minutes)}` : !wrong ? EXAMPLE : tooLong ? `Paling banyak ${formatDuration(max)}` : `Belum terbaca. ${EXAMPLE}`}
        </span>
      }
    >
      {(id) => (
        <div className="grid gap-1.5">
          <Input id={id} autoFocus autoComplete="off" value={value} maxLength={40} onChange={(e) => onChange(e.target.value)} placeholder="1j 30m" />
          <div className="flex flex-wrap gap-1">
            {quick.map((m) => (
              <Button
                key={m}
                type="button"
                variant="outline"
                size="xs"
                aria-pressed={minutes === m}
                className="text-muted-foreground aria-pressed:bg-accent aria-pressed:text-foreground font-normal pointer-coarse:h-9 pointer-coarse:px-2.5"
                onClick={() => onChange(formatDuration(m))}
              >
                {formatDuration(m)}
              </Button>
            ))}
          </div>
        </div>
      )}
    </Field>
  );
}

export function EstimateField({ task, disabled, onChange }: { task: TaskDetail; disabled: boolean; onChange: (minutes: number | null) => void }) {
  const [open, setOpen] = useState(false);
  const save = (minutes: number | null) => {
    setOpen(false);
    if (minutes !== task.estimateMin) onChange(minutes);
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <PropertyButton disabled={disabled} empty={task.estimateMin === null}>
          <Timer />
          {task.estimateMin === null ? "Belum diatur" : formatDuration(task.estimateMin)}
        </PropertyButton>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-64 p-3">
        <EstimateForm initial={task.estimateMin} onSave={save} />
      </PopoverContent>
    </Popover>
  );
}

function EstimateForm({ initial, onSave }: { initial: number | null; onSave: (minutes: number | null) => void }) {
  const [text, setText] = useState(initial ? formatDuration(initial) : "");
  const minutes = parseDuration(text, MAX_ESTIMATE);
  return (
    <form
      className="grid gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (minutes) onSave(minutes);
      }}
    >
      <DurationField label="Perkiraan lama pengerjaan" value={text} max={MAX_ESTIMATE} quick={[60, 120, 240, 480, 960]} onChange={setText} />
      <div className="flex justify-end gap-2">
        {initial !== null && (
          <Button type="button" variant="ghost" size="sm" className="mr-auto" onClick={() => onSave(null)}>
            Hapus
          </Button>
        )}
        <Button type="submit" size="sm" disabled={!minutes}>
          Simpan
        </Button>
      </div>
    </form>
  );
}
