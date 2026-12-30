import { addDays, toMinutes, weekStart, type WorkBlock, type Workdays } from "@karsa/shared";
import { cn } from "cn";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { calendarDays } from "@/lib/board-view";
import { busyMinutes, type Slot } from "@/lib/day-plan";
import { longDate, monthName, shiftMonth, weekdayName } from "@/lib/format";
import { useBlocks } from "@/lib/queries";

interface MiniProps {
  /** Rentang yang sedang tampil. */
  from: string;
  to: string;
  now: string;
  /** Milik siapa titik-titiknya. null = semua orang. */
  person: string | null;
  workdays: Workdays | undefined;
  onPick: (date: string) => void;
}
/** Sebulan dalam satu petak kecil. Tanggalnya diklik untuk ke sana, atau jadi tempat menjatuhkan pekerjaan. */
export function MiniCalendar({ from, to, now, person, workdays, onPick }: MiniProps) {
  const [month, setMonth] = useState(from.slice(0, 7));
  useEffect(() => setMonth(from.slice(0, 7)), [from]);
  const days = calendarDays(month);
  const { data: blocks = [] } = useBlocks(days[0]!, days.at(-1)!);
  const filled = new Set(blocks.filter((b) => !person || b.userId === person).map((b) => b.date));
  return (
    <section aria-label="Kalender" className="shrink-0 px-3 pt-2 pb-3">
      <div className="flex items-center">
        <h2 className="flex-1 pl-1.5 text-[0.8125rem] font-semibold">{monthName(month)}</h2>
        <Button variant="ghost" size="icon-xs" data-tahan="" className="text-muted-foreground" aria-label="Bulan sebelumnya" onClick={() => setMonth(shiftMonth(month, -1))}>
          <ChevronLeft />
        </Button>
        <Button variant="ghost" size="icon-xs" data-tahan="" className="text-muted-foreground" aria-label="Bulan berikutnya" onClick={() => setMonth(shiftMonth(month, 1))}>
          <ChevronRight />
        </Button>
      </div>
      <div className="mt-1 grid grid-cols-7 text-center" aria-hidden>
        {days.slice(0, 7).map((d) => (
          <span key={d} className="text-muted-foreground py-1 text-[0.625rem]">
            {weekdayName(d)}
          </span>
        ))}
      </div>
      <div className="grid grid-cols-7">
        {days.map((day) => {
          const shown = from <= day && day <= to;
          const off = workdays?.works(day) === false;
          return (
            <button
              key={day}
              type="button"
              data-tanggal={day}
              aria-label={longDate(day)}
              aria-current={day === now ? "date" : undefined}
              title={workdays?.holiday(day)}
              onClick={() => onPick(day)}
              className={cn(
                "focus-visible:ring-ring/50 data-sasaran:rounded-md relative grid h-7 place-items-center text-xs tabular-nums outline-none focus-visible:z-1 focus-visible:rounded-md focus-visible:ring-[3px]",
                shown ? "bg-accent" : "hover:bg-accent/60 hover:rounded-md",
                shown && day === from && "rounded-l-md",
                shown && day === to && "rounded-r-md",
                workdays?.holiday(day) ? "text-destructive" : off && "text-muted-foreground",
                day.slice(0, 7) !== month && "opacity-45",
              )}
            >
              <span className={cn("grid size-5.5 place-items-center rounded-full", day === now && "bg-primary text-primary-foreground font-semibold")}>{Number(day.slice(8))}</span>
              {filled.has(day) && day !== now && <span aria-hidden className="bg-brand absolute bottom-0.5 size-1 rounded-full" />}
            </button>
          );
        })}
      </div>
    </section>
  );
}

interface StripProps {
  date: string;
  now: string;
  blocks: WorkBlock[];
  person: string | null;
  work: Slot;
  workdays: Workdays | undefined;
  onPick: (date: string) => void;
}
/** Tujuh hari di atas jadwal harian: seberapa penuh tiap harinya, dan jalan tercepat ke sana. */
export function WeekStrip({ date, now, blocks, person, work, workdays, onPick }: StripProps) {
  const room = Math.max(60, toMinutes(work.end) - toMinutes(work.start));
  return (
    <div role="group" aria-label="Hari di minggu ini" className="grid shrink-0 grid-cols-7 gap-1 border-b px-2 py-1.5 sm:px-3">
      {Array.from({ length: 7 }, (_, i) => addDays(weekStart(date), i)).map((day) => {
        const busy = person ? busyMinutes(blocks.filter((b) => b.date === day && b.userId === person)) : 0;
        const picked = day === date;
        return (
          <button
            key={day}
            type="button"
            data-tanggal={day}
            aria-label={longDate(day)}
            aria-pressed={picked}
            onClick={() => onPick(day)}
            className={cn(
              "focus-visible:ring-ring/50 flex min-w-0 flex-col items-center gap-0.5 rounded-md px-1 py-1 outline-none focus-visible:ring-[3px] sm:flex-row sm:justify-center sm:gap-1.5",
              picked ? "bg-accent font-medium" : "text-muted-foreground hover:bg-accent/60",
            )}
          >
            <span className={cn("text-[0.6875rem] sm:text-xs", workdays?.holiday(day) && "text-destructive")}>{weekdayName(day)}</span>
            <span className={cn("grid size-6 place-items-center rounded-full text-[0.8125rem] tabular-nums", day === now && "bg-primary text-primary-foreground font-semibold")}>{Number(day.slice(8))}</span>
            <span aria-hidden className={cn("bg-foreground/10 h-1 w-6 overflow-hidden rounded-full sm:w-8", !person && "invisible")}>
              <span className="bg-brand block h-full rounded-full" style={{ width: `${Math.min(100, (busy / room) * 100)}%` }} />
            </span>
          </button>
        );
      })}
    </div>
  );
}
