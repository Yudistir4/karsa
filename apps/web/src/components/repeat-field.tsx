import { daysOfMonth, describeRepeat, keptSlot, nextRepeat, weekday, type RepeatInput, type RepeatRule, type RepeatUnit, type TaskDetail } from "@karsa/shared";
import { cn } from "cn";
import { CalendarDays, Plus, Repeat, X } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { mediumDate, shortDate, today } from "@/lib/format";
import { Field, Segmented } from "./form";
import { DatePicker } from "./pickers";
import { PropertyButton } from "./property-button";

interface Props {
  task: TaskDetail;
  disabled: boolean;
  onChange: (repeat: RepeatInput | null) => void;
}

export function RepeatField({ task, disabled, onChange }: Props) {
  const [open, setOpen] = useState(false);
  const save = (repeat: RepeatInput | null) => {
    setOpen(false);
    onChange(repeat);
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <PropertyButton disabled={disabled} empty={!task.repeat} tall>
          <Repeat className={cn((task.repeat?.until || task.repeat?.slot) && "mt-0.5 self-start")} />
          <span className="min-w-0">
            {task.repeat ? describeRepeat(task.repeat) : "Tidak berulang"}
            {task.repeat?.until && (
              <span className="text-muted-foreground block text-xs font-normal">sampai {shortDate(task.repeat.until)}</span>
            )}
            {task.repeat?.slot && (
              <span className="text-muted-foreground block text-xs font-normal">kali ini digeser dari {shortDate(task.repeat.slot)}</span>
            )}
          </span>
        </PropertyButton>
      </PopoverTrigger>
      <PopoverContent align="end" className="max-h-(--radix-popover-content-available-height) w-[min(20rem,calc(100vw-2rem))] overflow-y-auto p-3">
        {task.dueDate ? (
          <RepeatForm saved={task.repeat} due={task.dueDate} done={task.done} onSave={save} />
        ) : (
          <p className="text-muted-foreground text-[0.8125rem] text-pretty">
            Isi tenggat tugas ini dulu. Setiap kali tugas berulang selesai, tugas berikutnya dibuat dengan tenggat yang baru, dihitung dari
            tenggat ini.
          </p>
        )}
      </PopoverContent>
    </Popover>
  );
}

const UNITS: { value: RepeatUnit; label: string }[] = [
  { value: "day", label: "Hari" },
  { value: "week", label: "Minggu" },
  { value: "month", label: "Bulan" },
];
/** Senin lebih dulu, seperti kalender. */
const WEEKDAYS: [number, string, string][] = [
  [1, "Sen", "Senin"],
  [2, "Sel", "Selasa"],
  [3, "Rab", "Rabu"],
  [4, "Kam", "Kamis"],
  [5, "Jum", "Jumat"],
  [6, "Sab", "Sabtu"],
  [0, "Min", "Minggu"],
];
const PREVIEW = 3;

function upcoming(rule: RepeatRule, due: string): string[] {
  const dates: string[] = [];
  const now = today();
  const { slot: _, ...later } = rule;
  for (let date = nextRepeat(rule, due, now); date && dates.length < PREVIEW; date = nextRepeat(later, date, now)) dates.push(date);
  return dates;
}

interface FormProps {
  saved: RepeatRule | null;
  due: string;
  done: boolean;
  onSave: (repeat: RepeatInput | null) => void;
}

function RepeatForm({ saved, due, done, onSave }: FormProps) {
  const [every, setEvery] = useState(String(saved?.every ?? 1));
  const [unit, setUnit] = useState<RepeatUnit>(saved?.unit ?? "week");
  // Yang sedang digeser kali ini saja tetap memakai hari dan tanggal aslinya.
  const usual = saved?.slot ?? due;
  const [weekdays, setWeekdays] = useState<number[]>(saved?.weekdays ?? [weekday(usual)]);
  const [monthDays, setMonthDays] = useState<number[]>(saved?.unit === "month" ? daysOfMonth(saved, usual) : [Number(usual.slice(8))]);
  const [until, setUntil] = useState<string | null>(saved?.until ?? null);

  const count = Number(every);
  const valid = Number.isInteger(count) && count >= 1 && count <= 99;
  const input: RepeatInput = {
    every: count,
    unit,
    ...(unit === "week" ? { weekdays } : {}),
    ...(unit === "month" ? { monthDays } : {}),
    ...(until ? { until } : {}),
  };
  // Tanggal aslinya ditentukan server dengan cara yang sama.
  const slot = saved ? keptSlot(input, { rule: saved, due }, due) : undefined;
  const rule: RepeatRule = { ...input, ...(slot && { slot }) };
  const dates = valid ? upcoming(rule, due) : [];
  const ending = dates.length < PREVIEW ? ", lalu berhenti" : "";
  const when = done
    ? "Tugas ini sudah selesai, jadi yang berikutnya baru dibuat kalau tugas ini dibuka lagi lalu diselesaikan."
    : unit === "month"
      ? "Tugas berikutnya muncul begitu yang ini selesai, atau tanggalnya lewat."
      : "Tugas baru dibuat begitu tugas ini selesai.";
  const stop = until ? `Setelah ${shortDate(until)}` : "Tidak ada batas";

  return (
    <form
      className="grid gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (valid) onSave(input);
      }}
    >
      <Field label="Ulangi setiap">
        {(id) => (
          <div className="flex items-center gap-2">
            <Input
              id={id}
              type="number"
              inputMode="numeric"
              min={1}
              max={99}
              required
              value={every}
              onChange={(e) => setEvery(e.target.value)}
              className="h-8 w-16"
            />
            <Segmented label="Satuan" value={unit} options={UNITS} onChange={setUnit} className="flex-1" />
          </div>
        )}
      </Field>

      {unit === "week" && (
        <div role="group" aria-label="Hari" className="grid grid-cols-7 gap-1">
          {WEEKDAYS.map(([day, short, name]) => {
            const on = weekdays.includes(day);
            return (
              <button
                key={day}
                type="button"
                aria-pressed={on}
                aria-label={name}
                onClick={() => setWeekdays(on ? weekdays.filter((d) => d !== day) : [...weekdays, day])}
                className={cn(
                  "focus-visible:ring-ring/50 h-8 rounded-md border text-xs outline-none focus-visible:ring-[3px]",
                  on ? "bg-primary text-primary-foreground border-primary font-medium" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {short}
              </button>
            );
          })}
        </div>
      )}

      {unit === "month" && <MonthDays value={monthDays} onChange={setMonthDays} />}

      <Field label="Berhenti">
        {(id) => (
          <DatePicker value={until} min={slot ?? due} onChange={setUntil}>
            <Button
              id={id}
              type="button"
              variant="outline"
              size="sm"
              aria-label={`Berhenti: ${stop}`}
              className={cn("justify-start font-normal", !until && "text-muted-foreground")}
            >
              <CalendarDays />
              {stop}
            </Button>
          </DatePicker>
        )}
      </Field>

      <div className="border-t pt-3 text-[0.8125rem]" aria-live="polite">
        {!valid ? (
          <p className="text-destructive">Isi angka 1 sampai 99</p>
        ) : (
          <>
            <p className="font-medium text-pretty">{describeRepeat(rule)}</p>
            <p className="text-muted-foreground mt-0.5 text-xs text-pretty">
              {dates.length
                ? `Tenggat berikutnya ${dates.map(mediumDate).join("; ")}${ending}. ${when}`
                : "Tidak ada lagi tugas yang dibuat, karena tenggat berikutnya melewati tanggal berhenti."}
            </p>
          </>
        )}
      </div>

      <div className="flex gap-2">
        {saved && (
          <Button type="button" variant="ghost" size="sm" onClick={() => onSave(null)}>
            Matikan
          </Button>
        )}
        <Button type="submit" size="sm" className="ml-auto" disabled={!valid}>
          Simpan
        </Button>
      </div>
    </form>
  );
}

/** Tanggal berapa saja setiap bulannya. Yang terakhir tidak bisa dibuang, karena bulanan selalu butuh satu tanggal. */
function MonthDays({ value, onChange }: { value: number[]; onChange: (days: number[]) => void }) {
  const [adding, setAdding] = useState(false);
  const chip = "focus-visible:ring-ring/50 flex h-8 items-center gap-1 rounded-md border px-2.5 text-xs outline-none focus-visible:ring-[3px] pointer-coarse:h-10";
  return (
    <div role="group" aria-label="Tanggal" className="grid gap-1.5">
      <span className="text-[0.8125rem] font-medium">Tanggal</span>
      <div className="flex flex-wrap gap-1">
        {value.map((day) =>
          value.length > 1 ? (
            <button
              key={day}
              type="button"
              aria-label={`Buang tanggal ${day}`}
              title={`Buang tanggal ${day}`}
              onClick={() => onChange(value.filter((d) => d !== day))}
              className={cn(chip, "bg-primary text-primary-foreground border-primary font-medium")}
            >
              {day} <X className="size-3 opacity-70" aria-hidden />
            </button>
          ) : (
            <span key={day} className={cn(chip, "bg-primary text-primary-foreground border-primary font-medium")}>
              {day}
            </span>
          ),
        )}
        <button type="button" aria-expanded={adding} onClick={() => setAdding(!adding)} className={cn(chip, "text-muted-foreground hover:text-foreground border-dashed")}>
          <Plus className="size-3" aria-hidden /> tanggal
        </button>
      </div>
      {adding && (
        <div className="grid grid-cols-7 gap-1">
          {Array.from({ length: 31 }, (_, i) => i + 1).map((day) => (
            <button
              key={day}
              type="button"
              aria-label={`Tambah tanggal ${day}`}
              disabled={value.includes(day)}
              onClick={() => {
                onChange([...value, day].sort((a, b) => a - b));
                setAdding(false);
              }}
              className="hover:bg-accent focus-visible:ring-ring/50 h-7 rounded-md text-xs outline-none focus-visible:ring-[3px] disabled:opacity-30 pointer-coarse:h-9"
            >
              {day}
            </button>
          ))}
        </div>
      )}
      {value.some((day) => day > 28) && <p className="text-muted-foreground text-xs text-pretty">Di bulan yang lebih pendek, jatuh di hari terakhirnya.</p>}
    </div>
  );
}
