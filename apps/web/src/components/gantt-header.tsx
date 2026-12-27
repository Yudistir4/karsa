import { addDays, diffDays, weekday, type Workdays } from "@karsa/shared";
import { cn } from "cn";
import { memo, useMemo, useState } from "react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { longDate, monthName, weekdayName } from "@/lib/format";
import type { Span } from "@/lib/gantt";
import { sized } from "@/lib/text-size";

/** Lebar satu hari di tiap skala, pada ukuran huruf normal. */
export const ZOOMS = { hari: 40, minggu: 20, bulan: 7 } as const;
export type Zoom = keyof typeof ZOOMS;
export const cellOf = (zoom: Zoom) => sized(ZOOMS[zoom]);
export const headerHeight = () => sized(60);

interface Props {
  start: string;
  days: number;
  zoom: Zoom;
  today: string;
  workdays: Workdays;
  /** Siapa yang tidak masuk per tanggal. */
  away: Map<string, string[]> | undefined;
}

/** Bulan di atas, hari di bawah. Hari libur berwarna, dan namanya muncul saat ditunjuk. */
export const GanttHeader = memo(function GanttHeader({ start, days, zoom, today, workdays, away }: Props) {
  const cell = cellOf(zoom);
  const dates = useMemo(() => Array.from({ length: days }, (_, i) => addDays(start, i)), [start, days]);
  const months = useMemo(() => {
    const out: { month: string; from: number; count: number }[] = [];
    dates.forEach((day, i) => {
      const last = out.at(-1);
      if (last?.month === day.slice(0, 7)) last.count++;
      else out.push({ month: day.slice(0, 7), from: i, count: 1 });
    });
    return out;
  }, [dates]);

  return (
    <>
      {months.map((m) => (
        <div key={m.month} className="absolute top-0 h-6 overflow-clip border-l" style={{ left: m.from * cell, width: m.count * cell }}>
          {m.count * cell > sized(70) && (
            <span className="sticky left-(--nama) inline-block px-2 pt-1.5 text-xs font-medium whitespace-nowrap">{monthName(m.month)}</span>
          )}
        </div>
      ))}
      {dates.map((day, i) => {
        // Di skala bulan harinya terlalu sempit, jadi hanya Senin yang ditulis.
        if (zoom === "bulan" && weekday(day) !== 1) return null;
        return (
          <Day
            key={day}
            day={day}
            left={i * cell}
            width={zoom === "bulan" ? cell * 7 : cell}
            zoom={zoom}
            isToday={day === today}
            works={workdays.works(day)}
            holiday={workdays.holiday(day)}
            away={away?.get(day)}
          />
        );
      })}
    </>
  );
});

function Day({
  day,
  left,
  width,
  zoom,
  isToday,
  works,
  holiday,
  away,
}: {
  day: string;
  left: number;
  width: number;
  zoom: Zoom;
  isToday: boolean;
  works: boolean;
  holiday: string | undefined;
  away: string[] | undefined;
}) {
  const [open, setOpen] = useState(false);
  const wide = zoom === "hari";
  const plain = zoom === "bulan";
  const content = (
    <div
      // Di layar sentuh tidak ada kursor untuk menunjuk, jadi keterangannya juga muncul saat diketuk.
      onClick={(e) => {
        e.preventDefault();
        setOpen(true);
      }}
      className={cn(
        "absolute bottom-0 flex h-9 flex-col items-center justify-end gap-0.5 pb-1 text-[0.6875rem] leading-none tabular-nums select-none",
        plain && "items-start",
        !works && !plain && "text-muted-foreground/70",
        works && "text-muted-foreground",
        holiday && !plain && "text-destructive",
      )}
      style={{ left, width }}
    >
      {wide && <span className="text-[0.625rem]">{weekdayName(day)}</span>}
      <span
        className={cn(
          "inline-flex h-4.5 min-w-4.5 items-center justify-center rounded-full",
          wide && "text-[0.8125rem]",
          zoom === "minggu" && "text-[0.625rem]",
          works && !plain && "text-foreground",
          holiday && !plain && "font-semibold",
          isToday && "bg-primary text-primary-foreground font-semibold",
        )}
      >
        {Number(day.slice(8))}
      </span>
      {away && !plain && <span className="bg-info absolute bottom-0 h-0.5 w-3 rounded-full" />}
    </div>
  );
  if (plain || !(holiday || away)) return content;
  return (
    <Tooltip open={open} onOpenChange={setOpen}>
      <TooltipTrigger asChild>{content}</TooltipTrigger>
      <TooltipContent side="bottom" className="max-w-60">
        <p className="font-medium">{longDate(day)}</p>
        {holiday && <p>Libur: {holiday}</p>}
        {away && <p>Tidak masuk: {away.join(", ")}</p>}
      </TooltipContent>
    </Tooltip>
  );
}

/** Lajur akhir pekan dan hari libur, dari atas sampai bawah. Di skala hari nama liburnya ikut ditulis. */
interface DaysOffProps extends Pick<Props, "start" | "days" | "zoom" | "workdays"> {
  /** Tinggi baris lipatan di paling atas, yang akan menutupi nama liburnya. */
  covered: number;
}
export const DaysOff = memo(function DaysOff({ start, days, zoom, workdays, covered }: DaysOffProps) {
  const cell = cellOf(zoom);
  const monday = (8 - weekday(start)) % 7;
  return (
    <>
      <div
        className="absolute inset-y-0 w-full"
        style={{
          backgroundImage: `linear-gradient(to right, var(--border) 1px, transparent 1px)`,
          backgroundSize: `${cell * 7}px 100%`,
          backgroundPositionX: monday * cell,
        }}
      />
      {Array.from({ length: days }, (_, i) => addDays(start, i)).map((day, i) => {
        if (workdays.works(day)) return null;
        const holiday = workdays.holiday(day);
        return (
          <div
            key={day}
            className={cn("absolute inset-y-0", holiday ? "bg-destructive/9" : "bg-foreground/[0.045]")}
            style={{ left: i * cell, width: cell, paddingTop: covered }}
          >
            {holiday && zoom === "hari" && (
              <div className="sticky top-17 flex justify-center">
                <span className="text-destructive/75 max-h-44 truncate text-[0.6875rem] leading-4 [writing-mode:vertical-rl]">{holiday}</span>
              </div>
            )}
          </div>
        );
      })}
    </>
  );
});

/** Rentang yang sedang ditunjuk atau digeser, ditandai di deret tanggal. */
export function HeaderRange({ start, span, zoom }: { start: string; span: Span | null; zoom: Zoom }) {
  if (!span) return null;
  const cell = cellOf(zoom);
  return (
    <div
      aria-hidden
      className="bg-brand/15 border-brand absolute bottom-0 h-9 border-b-2"
      style={{ left: diffDays(start, span.start) * cell, width: (diffDays(span.start, span.end) + 1) * cell }}
    />
  );
}
