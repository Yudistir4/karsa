import { isWorkday, type AwayDay } from "@karsa/shared";
import { cn } from "cn";
import { useState } from "react";
import { MonthNav } from "@/components/calendar-layout";
import { EmptyState, LoadError, Skeleton, UserAvatar } from "@/components/common";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { calendarDays } from "@/lib/board-view";
import { longDate, mediumDate, STATUS_LABEL, today, weekdayName } from "@/lib/format";
import { can, useAway, useHolidays, useMe, usePersonName, useSettings } from "@/lib/queries";

const MAX_SHOWN = 3;

interface Day {
  date: string;
  holiday: string | undefined;
  away: AwayDay[];
}

/** Kalender siapa yang tidak masuk. */
export function AwayCalendar() {
  const me = useMe();
  const now = today();
  const [month, setMonth] = useState(now.slice(0, 7));
  const dates = calendarDays(month);
  const away = useAway(dates[0]!, dates.at(-1)!);
  const holidays = useHolidays();
  const settings = useSettings();
  const queries = [away, holidays, settings];
  const failed = queries.find((q) => q.error && !q.data);
  const seesTeam = can(me, "attendance.view") || can(me, "leaves.decide");

  const names = new Map(holidays.data?.map((h) => [h.date, h.name]));
  const days: Day[] = dates.map((date) => {
    const holiday = names.get(date);
    // Di hari libur semua orang memang tidak masuk, jadi yang cuti tidak perlu disebut.
    const open = !holiday && settings.data && isWorkday(date, settings.data);
    return { date, holiday, away: open ? (away.data ?? []).filter((a) => a.startDate <= date && a.endDate >= date) : [] };
  });
  const inMonth = days.filter((d) => d.date.startsWith(month) && (d.holiday || d.away.length));

  return (
    <>
      <div className="flex items-center gap-2 border-b px-3 py-1.5">
        <MonthNav month={month} onChange={setMonth} />
        <Button variant="outline" size="sm" className="h-7" onClick={() => setMonth(now.slice(0, 7))}>
          Hari ini
        </Button>
      </div>
      {failed?.error ? (
        <LoadError error={failed.error} retry={() => queries.forEach((q) => void q.refetch())} />
      ) : queries.some((q) => !q.data) ? (
        <Skeleton className="m-4 h-96" />
      ) : (
        <div className={cn("transition-opacity", away.isPlaceholderData && "opacity-60")} aria-busy={away.isPlaceholderData}>
          <div className="hidden sm:block">
            <div className="grid grid-cols-7 border-b" aria-hidden>
              {dates.slice(0, 7).map((d) => (
                <span key={d} className="text-muted-foreground px-2 py-1.5 text-xs">
                  {weekdayName(d)}
                </span>
              ))}
            </div>
            <div className="grid auto-rows-[minmax(6.5rem,auto)] grid-cols-7">
              {days.map((d) => (
                <DayCell key={d.date} day={d} dim={!d.date.startsWith(month)} isToday={d.date === now} />
              ))}
            </div>
          </div>
          <div className="sm:hidden">
            {!inMonth.length && <EmptyState title="Bulan ini kosong">Tidak ada yang izin, cuti, atau hari libur.</EmptyState>}
            <ul>
              {inMonth.map((d) => (
                <li key={d.date} className="space-y-2 border-b px-4 py-3">
                  <p className="text-[0.8125rem] font-medium">
                    {mediumDate(d.date)}
                    {d.date === now && <span className="text-muted-foreground font-normal"> · hari ini</span>}
                  </p>
                  <DayDetail day={d} />
                </li>
              ))}
            </ul>
          </div>
          <p className="text-muted-foreground px-4 py-3 text-xs text-pretty">
            Nama bergaris titik-titik masih menunggu keputusan.
            <span className="hidden sm:inline"> Tekan tanggalnya untuk melihat semua orang.</span>
            {!seesTeam && " Untuk orang lain, sakit ditulis sebagai izin."}
          </p>
        </div>
      )}
    </>
  );
}

function DayCell({ day, dim, isToday }: { day: Day; dim: boolean; isToday: boolean }) {
  const nameOf = usePersonName();
  const { date, holiday, away } = day;
  const className = cn(
    "flex min-w-0 flex-col items-stretch justify-start gap-1 border-r border-b p-1 text-left",
    dim && "bg-lane text-muted-foreground",
  );
  const number = (
    <span
      className={cn(
        "inline-flex size-6 items-center justify-center rounded-full text-xs tabular-nums",
        isToday && "bg-primary text-primary-foreground font-semibold",
      )}
    >
      <span className="sr-only">{longDate(date)}</span>
      <span aria-hidden>{Number(date.slice(8))}</span>
    </span>
  );
  if (!holiday && !away.length) return <div className={className}>{number}</div>;
  const summary = [holiday && `libur ${holiday}`, away.length && `${away.length} orang tidak masuk`].filter(Boolean).join(", ");
  return (
    <Popover>
      <PopoverTrigger
        aria-label={`${longDate(date)}: ${summary}`}
        className={cn(
          className,
          "hover:bg-accent focus-visible:ring-ring/50 outline-none focus-visible:ring-[3px] focus-visible:ring-inset",
        )}
      >
        {number}
        {holiday && <span className="text-destructive line-clamp-2 px-1 text-xs break-words">{holiday}</span>}
        {away.slice(0, MAX_SHOWN).map((a) => (
          <span key={a.userId} className="flex items-center gap-1 px-0.5 text-xs">
            <UserAvatar id={a.userId} name={nameOf(a.userId)} className="size-5 text-[0.5625rem]" />
            <span className={cn("truncate", a.pending && "text-muted-foreground underline decoration-dotted underline-offset-3")}>{nameOf(a.userId).split(" ")[0]}</span>
          </span>
        ))}
        {away.length > MAX_SHOWN && <span className="text-muted-foreground px-1 text-xs">+{away.length - MAX_SHOWN} lagi</span>}
      </PopoverTrigger>
      <PopoverContent className="w-64 space-y-2 p-3">
        <p className="text-xs font-medium">{longDate(date)}</p>
        <DayDetail day={day} />
      </PopoverContent>
    </Popover>
  );
}

function DayDetail({ day: { holiday, away } }: { day: Day }) {
  const nameOf = usePersonName();
  return (
    <>
      {holiday && <p className="text-destructive text-[0.8125rem]">Libur: {holiday}</p>}
      {away.length > 0 && (
        <ul className="space-y-1.5">
          {away.map((a) => (
            <li key={a.userId} className="flex items-center gap-2 text-[0.8125rem]">
              <UserAvatar id={a.userId} name={nameOf(a.userId)} />
              <span className={cn("min-w-0 flex-1 truncate", a.pending && "text-muted-foreground underline decoration-dotted underline-offset-3")}>{nameOf(a.userId)}</span>
              <span className="text-muted-foreground shrink-0 text-xs">
                {STATUS_LABEL[a.type]}
                {a.pending && ", menunggu"}
              </span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
