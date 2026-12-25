import type { LinkInput, TaskDetail, TaskLink, TaskLinkType } from "@karsa/shared";
import { cn } from "cn";
import { Circle, CircleCheck, Plus, X } from "lucide-react";
import { useDeferredValue, useState } from "react";
import { Button } from "@/components/ui/button";
import { Command, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { api } from "@/lib/api";
import { TASK_KEYS, useBoard, useSearchResults, useSend } from "@/lib/queries";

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

export function TaskLinks({ task, canEdit, onOpen }: { task: TaskDetail; canEdit: boolean; onOpen: (id: string) => void }) {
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
            <ul aria-label={heading}>
              {links.map((link) => (
                <LinkRow
                  key={link.id}
                  link={link}
                  onOpen={() => onOpen(link.task.id)}
                  {...(canEdit ? { onRemove: () => remove.mutate(link.id), removing: remove.isPending } : {})}
                />
              ))}
            </ul>
          </div>
        );
      })}
      {!task.links.length && !waitsForHidden && <p className="text-muted-foreground mt-1 text-[13px]">Belum ada tugas terkait</p>}
    </section>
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
        <span className="text-muted-foreground shrink-0 font-mono text-[11px]">{code}</span>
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
      <Command shouldFilter={false} className="h-auto border-t">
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
                  <span className="text-muted-foreground shrink-0 font-mono text-[11px]">{t.code}</span>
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
