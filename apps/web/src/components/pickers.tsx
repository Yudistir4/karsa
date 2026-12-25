import { LABEL_COLORS, PRIORITIES, type Column, type LabelColor, type Priority } from "@karsa/shared";
import { cn } from "cn";
import { Check, Plus, X } from "lucide-react";
import { defaultFilter } from "cmdk";
import { useRef, useState, type ReactElement } from "react";
import { id as indonesian } from "react-day-picker/locale/id";
import { Calendar } from "@/components/ui/calendar";
import { Button } from "@/components/ui/button";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { api } from "@/lib/api";
import { PRIORITY_LABEL } from "@/lib/format";
import { useLabels, usePeople, useSend } from "@/lib/queries";
import { ColumnGlyph, DOT, PriorityIcon, UserAvatar } from "./common";

interface PickerProps {
  /** Tombol yang membuka daftar. */
  children: ReactElement;
  align?: "start" | "end";
}

const BACKLOG = "backlog";

export function ColumnPicker({
  columns,
  value,
  onChange,
  children,
  align = "start",
}: PickerProps & { columns: Column[]; value: string | null; onChange: (id: string | null) => void }) {
  const [open, setOpen] = useState(false);
  const pick = (id: string | null) => {
    setOpen(false);
    if (id !== value) onChange(id);
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent align={align} className="w-52 p-0">
        <Command defaultValue={value ?? BACKLOG}>
          <CommandList>
            <CommandGroup>
              {columns.map((c) => (
                <CommandItem key={c.id} value={c.id} keywords={[c.name]} onSelect={() => pick(c.id)}>
                  <ColumnGlyph icon={c.icon} />
                  {c.name}
                  {value === c.id && <Check className="ml-auto" />}
                </CommandItem>
              ))}
              <CommandItem value={BACKLOG} onSelect={() => pick(null)}>
                <ColumnGlyph icon="pause" />
                Backlog
                {value === null && <Check className="ml-auto" />}
              </CommandItem>
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

export function PriorityPicker({
  value,
  onChange,
  children,
  align = "start",
}: PickerProps & { value: Priority; onChange: (value: Priority) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent align={align} className="w-48 p-0">
        <Command defaultValue={value}>
          <CommandList>
            <CommandGroup>
              {PRIORITIES.map((p) => (
                <CommandItem
                  key={p}
                  value={p}
                  onSelect={() => {
                    setOpen(false);
                    if (p !== value) onChange(p);
                  }}
                >
                  <PriorityIcon priority={p} />
                  {PRIORITY_LABEL[p]}
                  {value === p && <Check className="ml-auto" />}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

/** Satu ketukan di daftar. Yang dikirim ke server ini, bukan daftar penuhnya, supaya pilihan orang lain tidak ikut tertimpa. */
export interface ListChange {
  add: string[];
  remove: string[];
}
interface ManyPickerProps extends PickerProps {
  value: string[];
  onChange: (ids: string[], change: ListChange) => void;
}

/** Pilihan selama daftarnya terbuka. Disimpan di sini, karena `value` baru berubah setelah server menjawab. */
function useSelection(value: string[], onChange: ManyPickerProps["onChange"]) {
  const saved = useRef(value);
  saved.current = value;
  const picked = useRef<string[] | null>(null);
  const [shown, setShown] = useState<string[] | null>(null);
  const set = (next: string[] | null) => {
    picked.current = next;
    setShown(next);
  };
  return {
    chosen: shown ?? value,
    follow: (open: boolean) => set(open ? saved.current : null),
    toggle: (id: string) => {
      const now = picked.current ?? saved.current;
      const on = now.includes(id);
      const next = on ? now.filter((x) => x !== id) : [...now, id];
      if (picked.current) set(next);
      onChange(next, on ? { add: [], remove: [id] } : { add: [id], remove: [] });
    },
  };
}

/** Cocokkan dengan namanya saja. Bawaannya ikut mencari di `value`, yang di sini berupa id acak. */
const byName: typeof defaultFilter = (_, search, keywords) => defaultFilter((keywords ?? []).join(" "), search.trim());

export function AssigneePicker({
  value,
  onChange,
  children,
  align = "start",
  allowed,
}: ManyPickerProps & {
  /** Yang bisa membuka proyeknya. */
  allowed: string[] | undefined;
}) {
  const { data: people = [] } = usePeople();
  const { chosen, follow, toggle } = useSelection(value, onChange);
  const choices = people.filter((p) => allowed?.includes(p.id) || chosen.includes(p.id));
  return (
    <Popover onOpenChange={follow}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent align={align} className="w-60 p-0">
        <Command filter={byName}>
          <CommandInput placeholder="Cari orang" />
          <CommandList>
            <CommandEmpty>Tidak ada yang cocok</CommandEmpty>
            <CommandGroup>
              {choices.map((p) => (
                <CommandItem key={p.id} value={p.id} keywords={[p.name]} onSelect={() => toggle(p.id)}>
                  <UserAvatar id={p.id} name={p.name} className="size-5 text-[9px]" />
                  <span className="truncate">{p.name}</span>
                  {chosen.includes(p.id) && <Check className="ml-auto" />}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

export function LabelPicker({ value, onChange, children, align = "start" }: ManyPickerProps) {
  const { data: labels = [] } = useLabels();
  const { chosen, follow, toggle } = useSelection(value, onChange);
  const [query, setQuery] = useState("");
  const create = useSend(
    (input: { name: string; color: LabelColor }) => api.post<{ id: string }>("/labels", input),
    ["labels"],
  );
  const name = query.trim();
  const exists = labels.some((l) => l.name.toLowerCase() === name.toLowerCase());
  return (
    <Popover
      onOpenChange={(open) => {
        follow(open);
        if (!open) setQuery("");
      }}
    >
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent align={align} className="w-60 p-0">
        <Command filter={byName}>
          <CommandInput placeholder="Cari atau buat label" value={query} onValueChange={setQuery} />
          <CommandList>
            {!labels.length && !name && (
              <p className="text-muted-foreground px-3 py-5 text-center text-[13px]">Ketik nama untuk membuat label pertama</p>
            )}
            <CommandGroup>
              {labels.map((l) => (
                <CommandItem key={l.id} value={l.id} keywords={[l.name]} onSelect={() => toggle(l.id)}>
                  <span className={cn("size-2 rounded-full", DOT[l.color])} />
                  {l.name}
                  {chosen.includes(l.id) && <Check className="ml-auto" />}
                </CommandItem>
              ))}
              {name && !exists && (
                <CommandItem
                  value={`buat-${name}`}
                  keywords={[name]}
                  disabled={create.isPending}
                  onSelect={() =>
                    create.mutate(
                      { name, color: LABEL_COLORS[labels.length % LABEL_COLORS.length]! },
                      {
                        onSuccess: (label) => {
                          toggle(label.id);
                          setQuery("");
                        },
                      },
                    )
                  }
                >
                  <Plus />
                  Buat label “{name}”
                </CommandItem>
              )}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

/** Kalender bekerja dengan tanggal setempat; kita hanya menyimpan tahun-bulan-harinya. */
const toLocal = (date: string) => {
  const [y = 1970, m = 1, d = 1] = date.split("-").map(Number);
  return new Date(y, m - 1, d);
};
const fromLocal = (at: Date) =>
  `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, "0")}-${String(at.getDate()).padStart(2, "0")}`;

export function DatePicker({
  value,
  onChange,
  children,
  align = "start",
  min,
  max,
  clearable = true,
}: PickerProps & {
  value: string | null;
  onChange: (date: string | null) => void;
  min?: string | null;
  max?: string | null;
  clearable?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const pick = (date: string | null) => {
    setOpen(false);
    if (date !== value) onChange(date);
  };
  const outside = [...(min ? [{ before: toLocal(min) }] : []), ...(max ? [{ after: toLocal(max) }] : [])];
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent align={align} className="w-auto p-0">
        <Calendar
          mode="single"
          locale={indonesian}
          weekStartsOn={1}
          autoFocus
          {...(value ? { selected: toLocal(value), defaultMonth: toLocal(value) } : {})}
          disabled={outside}
          onSelect={(at: Date | undefined) => pick(at ? fromLocal(at) : value)}
        />
        {clearable && value && (
          <div className="border-t p-1.5">
            <Button variant="ghost" size="sm" className="w-full" onClick={() => pick(null)}>
              <X /> Hapus tanggal
            </Button>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
