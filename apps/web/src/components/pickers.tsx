import { LABEL_COLORS, monthDays, PRIORITIES, readCalendar, type Column, type LabelColor, type Priority, type Project, type Workdays } from "@karsa/shared";
import { cn } from "cn";
import { Check, Plus, X } from "lucide-react";
import { defaultFilter } from "cmdk";
import { useMemo, useRef, useState, type ReactElement, type ReactNode } from "react";
import { id as indonesian } from "react-day-picker/locale/id";
import { toast } from "sonner";
import { Calendar } from "@/components/ui/calendar";
import { Button } from "@/components/ui/button";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { api } from "@/lib/api";
import { dateRange, PRIORITY_LABEL } from "@/lib/format";
import { isStaff, useHolidays, useLabels, useMe, usePeople, useSend, useSettings } from "@/lib/queries";
import { ColumnGlyph, DOT, PriorityIcon, UserAvatar } from "./common";

interface PickerProps {
  /** Tombol yang membuka daftar. */
  children: ReactElement;
  align?: "start" | "end";
}
interface OneProps<T> {
  value: T;
  onPick: (value: T) => void;
}

const BACKLOG = "backlog";

export function ColumnList({ columns, value, onPick }: OneProps<string | null> & { columns: Column[] }) {
  return (
    <Command defaultValue={value ?? BACKLOG}>
      <CommandList>
        <CommandGroup>
          {columns.map((c) => (
            <CommandItem key={c.id} value={c.id} keywords={[c.name]} onSelect={() => onPick(c.id)}>
              <ColumnGlyph icon={c.icon} />
              {c.name}
              {value === c.id && <Check className="ml-auto" />}
            </CommandItem>
          ))}
          <CommandItem value={BACKLOG} onSelect={() => onPick(null)}>
            <ColumnGlyph icon="pause" />
            Backlog
            {value === null && <Check className="ml-auto" />}
          </CommandItem>
        </CommandGroup>
      </CommandList>
    </Command>
  );
}

export function PriorityList({ value, onPick }: OneProps<Priority>) {
  return (
    <Command defaultValue={value}>
      <CommandList>
        <CommandGroup>
          {PRIORITIES.map((p) => (
            <CommandItem key={p} value={p} onSelect={() => onPick(p)}>
              <PriorityIcon priority={p} />
              {PRIORITY_LABEL[p]}
              {value === p && <Check className="ml-auto" />}
            </CommandItem>
          ))}
        </CommandGroup>
      </CommandList>
    </Command>
  );
}

export function ProjectList({ projects, value, onPick }: OneProps<string> & { projects: Project[] }) {
  return (
    <Command defaultValue={value} filter={byName}>
      {projects.length > 7 && <CommandInput placeholder="Cari proyek" />}
      <CommandList>
        <CommandEmpty>Tidak ketemu</CommandEmpty>
        <CommandGroup>
          {projects.map((p) => (
            <CommandItem key={p.id} value={p.id} keywords={[p.name]} onSelect={() => onPick(p.id)}>
              <span className={cn("size-2 shrink-0 rounded-full", DOT[p.color])} aria-hidden />
              <span className="truncate">{p.name}</span>
              {value === p.id && <Check className="ml-auto" />}
            </CommandItem>
          ))}
        </CommandGroup>
      </CommandList>
    </Command>
  );
}

/** Satu pilihan lalu tertutup. */
function OnePicker<T>({
  value,
  onChange,
  children,
  align = "start",
  className,
  list,
}: PickerProps & { value: T; onChange: (value: T) => void; className: string; list: (props: OneProps<T>) => ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent align={align} className={cn("p-0", className)}>
        {list({
          value,
          onPick: (next) => {
            setOpen(false);
            if (next !== value) onChange(next);
          },
        })}
      </PopoverContent>
    </Popover>
  );
}

export const ColumnPicker = ({ columns, ...props }: PickerProps & { columns: Column[]; value: string | null; onChange: (id: string | null) => void }) => (
  <OnePicker className="w-52" list={(one) => <ColumnList columns={columns} {...one} />} {...props} />
);
export const ProjectPicker = ({ projects, ...props }: PickerProps & { projects: Project[]; value: string; onChange: (id: string) => void }) => (
  <OnePicker className="w-60" list={(one) => <ProjectList projects={projects} {...one} />} {...props} />
);
export const PriorityPicker = (props: PickerProps & { value: Priority; onChange: (value: Priority) => void }) => (
  <OnePicker className="w-48" list={(one) => <PriorityList {...one} />} {...props} />
);

/** Satu ketukan di daftar. Yang dikirim ke server ini, bukan daftar penuhnya, supaya pilihan orang lain tidak ikut tertimpa. */
export interface ListChange {
  add: string[];
  remove: string[];
}
interface ManyProps {
  value: string[];
  onChange: (ids: string[], change: ListChange) => void;
}

/** Pilihan selama daftarnya terbuka. Disimpan di sini, karena `value` baru berubah setelah server menjawab. */
function useSelection(value: string[], onChange: ManyProps["onChange"]) {
  const picked = useRef(value);
  const [chosen, setChosen] = useState(value);
  return {
    chosen,
    toggle: (id: string) => {
      const now = picked.current;
      const on = now.includes(id);
      picked.current = on ? now.filter((x) => x !== id) : [...now, id];
      setChosen(picked.current);
      onChange(picked.current, on ? { add: [], remove: [id] } : { add: [id], remove: [] });
    },
  };
}

/** Cocokkan dengan namanya saja. Bawaannya ikut mencari di `value`, yang di sini berupa id acak. */
const byName: typeof defaultFilter = (_, search, keywords) => defaultFilter((keywords ?? []).join(" "), search.trim());

interface PeopleProps extends ManyProps {
  /** Yang bisa membuka proyeknya. */
  allowed: string[] | undefined;
}
export function AssigneeList({ value, onChange, allowed }: PeopleProps) {
  const { data: people = [] } = usePeople();
  const { chosen, toggle } = useSelection(value, onChange);
  const choices = people.filter((p) => allowed?.includes(p.id) || chosen.includes(p.id));
  return (
    <Command filter={byName}>
      <CommandInput placeholder="Cari orang" />
      <CommandList>
        <CommandEmpty>Tidak ada yang cocok</CommandEmpty>
        <CommandGroup>
          {choices.map((p) => (
            <CommandItem key={p.id} value={p.id} keywords={[p.name]} onSelect={() => toggle(p.id)}>
              <UserAvatar id={p.id} name={p.name} className="size-5 text-[0.5625rem]" />
              <span className="truncate">{p.name}</span>
              {chosen.includes(p.id) && <Check className="ml-auto" />}
            </CommandItem>
          ))}
        </CommandGroup>
      </CommandList>
    </Command>
  );
}

export function LabelList({ value, onChange }: ManyProps) {
  const { data: labels = [] } = useLabels();
  const { chosen, toggle } = useSelection(value, onChange);
  const [query, setQuery] = useState("");
  const create = useSend(
    (input: { name: string; color: LabelColor }) => api.post<{ id: string }>("/labels", input),
    ["labels"],
  );
  const name = query.trim();
  const exists = labels.some((l) => l.name.toLowerCase() === name.toLowerCase());
  const make = async () => {
    // Bukan lewat onSuccess: itu tidak dipanggil kalau daftarnya keburu ditutup, dan labelnya jadi tidak terpasang.
    const label = await create.mutateAsync({ name, color: LABEL_COLORS[labels.length % LABEL_COLORS.length]! }).catch(() => null);
    if (!label) return;
    toggle(label.id);
    setQuery("");
  };
  return (
    <Command filter={byName}>
      <CommandInput placeholder="Cari atau buat label" value={query} onValueChange={setQuery} />
      <CommandList>
        {!labels.length && !name && (
          <p className="text-muted-foreground px-3 py-5 text-center text-[0.8125rem]">Ketik nama untuk membuat label pertama</p>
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
            <CommandItem value={`buat-${name}`} keywords={[name]} disabled={create.isPending} onSelect={() => void make()}>
              <Plus />
              Buat label “{name}”
            </CommandItem>
          )}
        </CommandGroup>
      </CommandList>
    </Command>
  );
}

/** Boleh lebih dari satu, jadi daftarnya tetap terbuka. */
const ManyPicker = ({ children, align = "start", list }: PickerProps & { list: ReactNode }) => (
  <Popover>
    <PopoverTrigger asChild>{children}</PopoverTrigger>
    <PopoverContent align={align} className="w-60 p-0">
      {list}
    </PopoverContent>
  </Popover>
);
export const AssigneePicker = ({ children, align, ...props }: PickerProps & PeopleProps) => (
  <ManyPicker {...(align ? { align } : {})} list={<AssigneeList {...props} />}>
    {children}
  </ManyPicker>
);
export const LabelPicker = ({ children, align, ...props }: PickerProps & ManyProps) => (
  <ManyPicker {...(align ? { align } : {})} list={<LabelList {...props} />}>
    {children}
  </ManyPicker>
);

/** Pemilih yang sama tanpa tombol pembuka: muncul di satu titik layar. Modal, supaya aman juga di atas panel yang sedang terbuka. */
export function PickerAt({ at, onClose, className, label, children }: { at: { x: number; y: number }; onClose: () => void; className?: string; label: string; children: ReactNode }) {
  const point = useRef({ getBoundingClientRect: () => new DOMRect(at.x, at.y, 0, 0) });
  return (
    <Popover open modal onOpenChange={(open) => !open && onClose()}>
      <PopoverAnchor virtualRef={point} />
      <PopoverContent align="start" data-titik aria-label={label} className={cn("w-60 p-0", className)}>
        {children}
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

/** Tanda akhir pekan dan hari libur di kalender, beserta nama libur di bulan yang sedang dilihat. */
function daysOff(workdays: Workdays | null) {
  if (!workdays) return {};
  return {
    modifiers: {
      libur: (at: Date) => workdays.holiday(fromLocal(at)) !== undefined,
      tutup: (at: Date) => !workdays.works(fromLocal(at)),
    },
    modifiersClassNames: { libur: "[&_button]:not-data-[selected-single=true]:text-destructive [&_button]:font-semibold", tutup: "bg-foreground/[0.045]" },
  };
}

function HolidayNames({ month, workdays }: { month: Date; workdays: Workdays | null }) {
  if (!workdays) return null;
  const names = monthDays(fromLocal(month).slice(0, 7)).flatMap((day) => {
    const name = workdays.holiday(day);
    return name ? [{ day, name }] : [];
  });
  if (!names.length) return null;
  return (
    <ul className="text-muted-foreground w-0 min-w-full space-y-0.5 border-t px-3 py-2 text-xs">
      {names.map(({ day, name }) => (
        <li key={day} className="truncate" title={name}>
          <span className="text-destructive font-medium tabular-nums">{Number(day.slice(8))}</span> {name}
        </li>
      ))}
    </ul>
  );
}

/** Kalender kerja tim untuk pemilih tanggal. null selama belum dimuat, atau untuk orang luar. */
function useWorkdays(): Workdays | null {
  const staff = isStaff(useMe());
  const { data: settings } = useSettings(staff);
  const { data: holidays } = useHolidays(staff);
  return useMemo(() => (settings && holidays ? readCalendar({ ...settings, holidays }) : null), [settings, holidays]);
}

/** Kalendernya sendiri yang memilih fokus awal: hari yang terpilih, bukan panah bulan. */
const keepFocus = (e: Event) => e.preventDefault();

/** Pilih tanggal mulai lalu tenggatnya. Satu hari: ketuk hari yang sama dua kali, atau langsung Jadwalkan. */
export function RangePicker({
  children,
  workdays,
  onChange,
}: {
  children: ReactElement;
  workdays: Workdays;
  onChange: (span: { start: string; end: string }) => void;
}) {
  const [open, setOpen] = useState(false);
  const [month, setMonth] = useState(() => new Date());
  const [range, setRange] = useState<{ from: Date | undefined; to?: Date | undefined }>();
  const start = range?.from && fromLocal(range.from);
  const end = range?.to ? fromLocal(range.to) : start;
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) return;
        setRange(undefined);
        // Kabar jadwal sebelumnya bisa menutupi tombol di bawah kalender ini.
        toast.dismiss("jadwal");
      }}
    >
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent align="start" className="w-auto p-0" onOpenAutoFocus={keepFocus}>
        <Calendar mode="range" locale={indonesian} weekStartsOn={1} autoFocus month={month} onMonthChange={setMonth} selected={range} onSelect={setRange} {...daysOff(workdays)} />
        <HolidayNames month={month} workdays={workdays} />
        <div className="flex items-center gap-3 border-t p-2 pl-3">
          <span className="text-muted-foreground mr-auto text-xs">
            {start && end ? `${dateRange(start, end)} · ${workdays.count(start, end)} hari kerja` : "Pilih mulai, lalu tenggat"}
          </span>
          <Button
            size="sm"
            disabled={!start || !end}
            onClick={() => {
              if (!start || !end) return;
              setOpen(false);
              onChange({ start, end });
            }}
          >
            Jadwalkan
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

interface DateProps {
  value: string | null;
  min?: string | null;
  max?: string | null;
  clearable?: boolean;
}
export function DateList({ value, onPick, min, max, clearable = true }: DateProps & { onPick: (date: string | null) => void }) {
  const [month, setMonth] = useState(() => (value ? toLocal(value) : new Date()));
  const workdays = useWorkdays();
  const outside = [...(min ? [{ before: toLocal(min) }] : []), ...(max ? [{ after: toLocal(max) }] : [])];
  return (
    <>
      <Calendar
        mode="single"
        locale={indonesian}
        weekStartsOn={1}
        autoFocus
        month={month}
        onMonthChange={setMonth}
        {...daysOff(workdays)}
        {...(value ? { selected: toLocal(value) } : {})}
        disabled={outside}
        onSelect={(at: Date | undefined) => onPick(at ? fromLocal(at) : value)}
      />
      <HolidayNames month={month} workdays={workdays} />
      {clearable && value && (
        <div className="border-t p-1.5">
          <Button variant="ghost" size="sm" className="w-full" onClick={() => onPick(null)}>
            <X /> Hapus tanggal
          </Button>
        </div>
      )}
    </>
  );
}

export function DatePicker({ onChange, children, align = "start", ...props }: PickerProps & DateProps & { onChange: (date: string | null) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent align={align} className="w-auto p-0" onOpenAutoFocus={keepFocus}>
        <DateList
          {...props}
          onPick={(date) => {
            setOpen(false);
            if (date !== props.value) onChange(date);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}
