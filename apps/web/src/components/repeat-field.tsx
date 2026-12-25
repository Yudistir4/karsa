import { describeRepeat, nextRepeat, weekday, type RepeatInput, type RepeatRule, type RepeatUnit, type TaskDetail } from "@karsa/shared";
import { cn } from "cn";
import { CalendarDays, Repeat } from "lucide-react";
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
        <PropertyButton disabled={disabled} empty={!task.repeat} className="h-auto min-h-8 py-1.5 text-left whitespace-normal">
          <Repeat className="self-start" />
          <span className="min-w-0">
            {task.repeat ? describeRepeat(task.repeat) : "Tidak berulang"}
            {task.repeat?.until && (
              <span className="text-muted-foreground block text-xs font-normal">sampai {shortDate(task.repeat.until)}</span>
            )}
          </span>
        </PropertyButton>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[min(20rem,calc(100vw-2rem))] p-3">
        {task.dueDate ? (
          <RepeatForm saved={task.repeat} due={task.dueDate} done={task.done} onSave={save} />
        ) : (
          <p className="text-muted-foreground text-[13px] text-pretty">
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
  for (let date = nextRepeat(rule, due, now); date && dates.length < PREVIEW; date = nextRepeat(rule, date, now)) dates.push(date);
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
  const [weekdays, setWeekdays] = useState<number[]>(saved?.weekdays ?? [weekday(due)]);
  const [until, setUntil] = useState<string | null>(saved?.until ?? null);

  const count = Number(every);
  const valid = Number.isInteger(count) && count >= 1 && count <= 99;
  const input: RepeatInput = {
    every: count,
    unit,
    ...(unit === "week" ? { weekdays } : {}),
    ...(until ? { until } : {}),
  };
  // Tanggal bulanannya ditentukan server dengan cara yang sama.
  const monthDay = (saved?.unit === "month" && saved.monthDay) || Number(due.slice(8));
  const rule: RepeatRule = { ...input, ...(unit === "month" ? { monthDay } : {}) };
  const dates = valid ? upcoming(rule, due) : [];
  const ending = dates.length < PREVIEW ? ", lalu berhenti" : "";
  const when = done
    ? "Tugas ini sudah selesai, jadi yang berikutnya baru dibuat kalau tugas ini dibuka lagi lalu diselesaikan."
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

      <Field label="Berhenti">
        {(id) => (
          <DatePicker value={until} min={due} onChange={setUntil}>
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

      <div className="border-t pt-3 text-[13px]" aria-live="polite">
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
