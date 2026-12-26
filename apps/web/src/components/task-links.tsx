import { addDays, readCalendar, type LinkInput, type TaskDetail, type TaskLink, type TaskLinkType, type WorkCalendar } from "@karsa/shared";
import { cn } from "cn";
import { Circle, CircleCheck, Plus, X } from "lucide-react";
import { useDeferredValue, useState } from "react";
import { Button } from "@/components/ui/button";
import { Command, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useReschedule } from "@/hooks/use-reschedule";
import { api } from "@/lib/api";
import { dateRange, shortDate } from "@/lib/format";
import { span, toDates } from "@/lib/gantt";
import { TASK_KEYS, useBoard, useSearchResults, useSend } from "@/lib/queries";
import { Fold } from "./fold";

/** Urutan tampil. Yang menahan pekerjaan lebih dulu. */
const HEADINGS: [TaskLinkType, string][] = [
  ["blocked_by", "Menunggu"],
  ["blocks", "Ditunggu oleh"],
  ["relates", "Terkait dengan"],
  ["duplicates", "Duplikat dari"],
  ["duplicated_by", "Punya duplikat"],
];
const CHOICES: Record<TaskLinkType, string> = {
  blocked_by: "Menunggu tugas lain selesai",
  blocks: "Ditunggu tugas lain",
  relates: "Terkait dengan tugas lain",
  duplicates: "Duplikat dari tugas lain",
  duplicated_by: "Punya duplikat",
};

interface Props {
  task: TaskDetail;
  calendar: WorkCalendar;
  canEdit: boolean;
  onOpen: (id: string) => void;
}
export function TaskLinks({ task, calendar, canEdit, onOpen }: Props) {
  const remove = useSend((id: string) => api.delete(`/links/${id}`), TASK_KEYS);
  const waitsForHidden = task.blocked && !task.links.some((l) => l.type === "blocked_by" && !l.task.done);
  if (!canEdit && !task.links.length && !waitsForHidden) return null;
  return (
    <section>
      <div className="flex items-center">
        <h3 className="text-[13px] font-semibold">Tugas terkait</h3>
        {canEdit && <AddLink task={task} />}
      </div>
      {waitsForHidden && (
        <p className="text-muted-foreground mt-1 text-[13px]">Menunggu tugas di proyek lain yang tidak bisa kamu buka</p>
      )}
      {HEADINGS.map(([type, heading]) => {
        const links = task.links.filter((l) => l.type === type);
        if (!links.length) return null;
        return (
          <div key={type} className="mt-2">
            <h4 className="text-muted-foreground text-xs">{heading}</h4>
            <Fold items={links} limit={5} noun="tugas" appends className="-ml-2">
              {(shown) => (
                <ul aria-label={heading}>
                  {shown.map((link) => (
                    <LinkRow
                      key={link.id}
                      link={link}
                      onOpen={() => onOpen(link.task.id)}
                      {...(canEdit ? { onRemove: () => remove.mutate(link.id), removing: remove.isPending } : {})}
                    />
                  ))}
                </ul>
              )}
            </Fold>
          </div>
        );
      })}
      {!task.links.length && !waitsForHidden && <p className="text-muted-foreground mt-1 text-[13px] max-md:hidden">Belum ada tugas terkait</p>}
      <Clash task={task} calendar={calendar} canEdit={canEdit} />
    </section>
  );
}

/** Tugas ini dijadwalkan mulai sebelum yang ditunggunya selesai. Sebabnya disebut, dan bisa dibetulkan dengan sekali klik. */
function Clash({ task, calendar, canEdit }: Omit<Props, "onOpen">) {
  const reschedule = useReschedule();
  const now = span(task);
  const blocker = task.links
    .filter((l) => l.type === "blocked_by" && !l.task.done && l.task.endDate)
    .reduce<TaskLink["task"] | null>((latest, l) => (latest && latest.endDate! >= l.task.endDate! ? latest : l.task), null);
  if (!now || task.done || !blocker || now.start >= blocker.endDate!) return null;
  const workdays = readCalendar(calendar);
  const start = workdays.finish(addDays(blocker.endDate!, 1), 1);
  const next = { start, end: workdays.finish(start, workdays.count(now.start, now.end)) };
  return (
    <div className="bg-destructive/8 mt-2 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md px-3 py-2 text-[13px]">
      <p className="min-w-0 flex-1 basis-56 text-pretty">
        Tugas ini mulai {shortDate(now.start)}, padahal {blocker.title} baru selesai {shortDate(blocker.endDate!)}.
      </p>
      {canEdit && (
        <Button variant="outline" size="sm" onClick={() => reschedule(task, toDates(task, "move", next))}>
          Geser ke {dateRange(next.start, next.end)}
        </Button>
      )}
    </div>
  );
}

interface RowProps {
  link: TaskLink;
  onOpen: () => void;
  /** Tidak diisi = hanya bisa dilihat. */
  onRemove?: () => void;
  removing?: boolean;
}

function LinkRow({ link, onOpen, onRemove, removing }: RowProps) {
  const { code, title, done } = link.task;
  const Glyph = done ? CircleCheck : Circle;
  return (
    <li className="group hover:bg-accent/50 -mx-2 flex items-center gap-1 rounded-md px-2">
      <button type="button" onClick={onOpen} className="flex min-w-0 flex-1 items-center gap-2.5 py-2 text-left">
        <Glyph className={cn("size-4 shrink-0", done ? "text-ok" : "text-muted-foreground")} aria-hidden />
        <span className="sr-only">{done ? "Selesai" : "Belum selesai"}</span>
        <span className="text-muted-foreground shrink-0 text-xs">{code}</span>
        <span className={cn("truncate text-[13px]", done && "text-muted-foreground line-through")}>{title}</span>
      </button>
      {onRemove && (
        <Button
          variant="ghost"
          size="icon-xs"
          disabled={removing}
          aria-label={`Lepas kaitan dengan ${code}`}
          className="text-muted-foreground opacity-0 group-hover:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100"
          onClick={onRemove}
        >
          <X />
        </Button>
      )}
    </li>
  );
}

function AddLink({ task }: { task: TaskDetail }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon-xs" className="ml-auto" aria-label="Tambah tugas terkait">
          <Plus className="size-4" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[min(22rem,calc(100vw-2rem))] p-0">
        <LinkForm task={task} close={() => setOpen(false)} />
      </PopoverContent>
    </Popover>
  );
}

const MAX_SUGGESTED = 30;

function LinkForm({ task, close }: { task: TaskDetail; close: () => void }) {
  const [type, setType] = useState<TaskLinkType>("blocked_by");
  const [query, setQuery] = useState("");
  const term = useDeferredValue(query.trim());
  const { data: board } = useBoard(task.projectId);
  const { data: found, error, isFetching } = useSearchResults(term);
  const add = useSend((input: LinkInput) => api.post<TaskLink>(`/tasks/${task.id}/links`, input), TASK_KEYS);

  const taken = new Set([task.id, ...task.links.filter((l) => l.type === type).map((l) => l.task.id)]);
  const nearby = (board?.tasks ?? []).filter((t) => !t.done && !taken.has(t.id)).slice(0, MAX_SUGGESTED);
  const matches = (found?.tasks ?? []).filter((t) => !taken.has(t.id));
  const choices = term
    ? matches.map((t) => ({ ...t, note: t.projectId === task.projectId ? null : t.projectName }))
    : nearby.map((t) => ({ ...t, note: null }));
  const [picked, setPicked] = useState("");
  const chosen = choices.some((t) => t.id === picked) ? picked : (choices[0]?.id ?? "");
  const nothing = !term ? "Ketik untuk mencari tugas" : isFetching ? "Mencari…" : (error?.message ?? `Tidak ada yang cocok dengan “${term}”`);

  return (
    <>
      <div className="p-2">
        <Select value={type} onValueChange={(value) => setType(value as TaskLinkType)}>
          <SelectTrigger size="sm" className="w-full text-[13px]" aria-label="Jenis kaitan">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {HEADINGS.map(([value]) => (
              <SelectItem key={value} value={value}>
                {CHOICES[value]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <Command shouldFilter={false} value={chosen} onValueChange={setPicked} className="h-auto border-t">
        <CommandInput autoFocus placeholder="Cari judul atau kode tugas" value={query} onValueChange={setQuery} />
        <CommandList>
          {choices.length > 0 ? (
            <CommandGroup heading={term ? "Hasil pencarian" : "Belum selesai di proyek ini"}>
              {choices.map((t) => (
                <CommandItem
                  key={t.id}
                  value={t.id}
                  disabled={add.isPending}
                  onSelect={() => add.mutate({ type, taskId: t.id }, { onSuccess: close })}
                >
                  <span className="text-muted-foreground shrink-0 text-xs">{t.code}</span>
                  <span className="min-w-0 flex-1 truncate text-[13px]">{t.title}</span>
                  {t.note && <span className="text-muted-foreground max-w-24 shrink-0 truncate text-xs">{t.note}</span>}
                </CommandItem>
              ))}
            </CommandGroup>
          ) : (
            <p className="text-muted-foreground px-3 py-6 text-center text-[13px] break-words" role="status">
              {nothing}
            </p>
          )}
        </CommandList>
      </Command>
    </>
  );
}
