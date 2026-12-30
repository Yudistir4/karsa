import { formatDuration, type AllTasks, type MyTask, type TaskCard, type WorkBlock } from "@karsa/shared";
import { cn } from "cn";
import { CalendarDays, Plus, Trash2 } from "lucide-react";
import { useDeferredValue, useMemo, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Command, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { taskOf, useBlockEdit } from "@/hooks/use-block-edit";
import { api } from "@/lib/api";
import { minutesOf, overlapping } from "@/lib/day-plan";
import { mediumDate, today } from "@/lib/format";
import { span } from "@/lib/gantt";
import { can, TASK_KEYS, useAllTasks, useBlocks, useMe, useOnlyPerson, usePersonName, useProjects, useSend, useTeam } from "@/lib/queries";
import { lastProject, rememberProject } from "@/lib/remembered";
import { DOT } from "./common";
import { DatePicker } from "./pickers";

/** Jadwal yang diubah, atau yang baru akan dibuat. */
export type BlockDraft = Pick<WorkBlock, "date" | "start" | "end" | "userId"> & { block?: WorkBlock; task?: { id: string; title: string } };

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
}
export function BlockDialog({ draft, onClose, onOpenTask }: Props) {
  return (
    <Dialog open={draft !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        {draft && <BlockForm key={`${draft.block?.id}-${draft.date}-${draft.start}`} draft={draft} close={onClose} {...(onOpenTask ? { onOpenTask } : {})} />}
      </DialogContent>
    </Dialog>
  );
}

function BlockForm({ draft, close, onOpenTask }: { draft: BlockDraft; close: () => void; onOpenTask?: (id: string) => void }) {
  const me = useMe();
  const team = useTeam();
  const nameOf = usePersonName();
  const edit = useBlockEdit();
  const { block } = draft;
  const [date, setDate] = useState(draft.date);
  const [start, setStart] = useState(draft.start);
  // Kotak jam bawaan browser tidak mengenal 24:00, jadi tengah malam ditulis 00:00.
  const [endText, setEnd] = useState(draft.end === "24:00" ? "00:00" : draft.end);
  const [userId, setUser] = useState(draft.userId);
  const end = endText === "00:00" ? "24:00" : endText;
  const valid = Boolean(start && endText && end > start);
  const { data: others = [] } = useBlocks(date, date);
  const clash = valid ? overlapping(others.filter((b) => b.userId === userId && b.id !== block?.id), { start, end }) : [];
  const task = block?.task ?? draft.task;
  const mine = userId === me.id;
  const mayPickPerson = can(me, "tasks.edit") && team.length > 1;
  const canSave = block ? block.userId === me.id || can(me, "tasks.edit") : true;

  const create = (picked: { id: string; title: string } | MyTask) => {
    edit.create({ taskId: picked.id, date, start, end, userId }, picked.title, "projectName" in picked ? taskOf(picked) : undefined);
    close();
  };
  const save = () => {
    if (!valid || !task) return;
    if (!block) return create(task);
    if (block.date !== date || block.start !== start || block.end !== end || block.userId !== userId) edit.update(block, { date, start, end, userId });
    close();
  };

  return (
    <form
      className="grid min-w-0 gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <DialogHeader>
        <DialogTitle className="pr-6 text-left">{task?.title ?? "Kerjakan apa?"}</DialogTitle>
        <DialogDescription className="text-left">
          {block?.task ? `${block.task.projectName} · ${block.task.code}` : task ? "Sisihkan jam untuk mengerjakannya" : "Atur jamnya, lalu pilih tugasnya"}
        </DialogDescription>
      </DialogHeader>
      <fieldset disabled={!canSave} className="grid gap-3">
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
          {canSave && (
            <Button type="submit" size="sm" disabled={!valid}>
              Simpan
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
