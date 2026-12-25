import { addDays, formatDuration, isWorkday, weekday, type AttendanceDay, type Settings } from "@karsa/shared";
import { cn } from "cn";
import { clock, STATUS_LABEL, weekdayName } from "@/lib/format";
import { useAttendanceMonth } from "@/lib/queries";

/** Tidak masuk dengan alasan, atau libur: satu tulisan menggantikan dua jamnya. */
const REASON = ["izin", "sakit", "cuti", "libur"];

/** Kartu absen minggu ini, seperti kartu kertas di mesin absen: satu lajur per hari, jam masuk di atas jam pulang. */
export function WeekCard({ date, rules }: { date: string; rules: Settings }) {
  const monday = addDays(date, -((weekday(date) + 6) % 7));
  const week = Array.from({ length: 7 }, (_, i) => addDays(monday, i));
  // Minggu di ujung bulan terbagi ke dua bulan. Kalau bulannya sama, permintaannya juga cuma satu.
  const first = useAttendanceMonth(monday.slice(0, 7)).data;
  const last = useAttendanceMonth(week[6]!.slice(0, 7)).data;
  const byDate = new Map([first, last].flatMap((m) => m?.days ?? []).map((d) => [d.date, d]));
  const days = week.filter((d) => isWorkday(d, rules) || byDate.get(d)?.record);
  const records = days.map((d) => byDate.get(d)?.record).filter((r) => r != null);
  const late = records.filter((r) => r.lateMinutes > 0).length;
  const worked = records.reduce((sum, r) => sum + r.workedMinutes, 0);

  return (
    <div className="bg-lane border-t">
      <p className="flex justify-between gap-3 px-4 py-2 text-xs">
        <span>
          Minggu ini
          {late > 0 && <span className="text-warn"> · {late} terlambat</span>}
        </span>
        <span className="text-muted-foreground">{formatDuration(worked)}</span>
      </p>
      <table className="w-full table-fixed border-t text-center text-xs">
        <caption className="sr-only">Jam masuk dan pulang minggu ini</caption>
        <thead>
          <tr className="divide-x">
            {days.map((d) => (
              <th key={d} scope="col" className={cn("pt-2 font-normal", d === date ? "bg-accent font-semibold" : "text-muted-foreground")}>
                {weekdayName(d)}
                {d === date && <span className="sr-only"> (hari ini)</span>}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          <tr className="divide-x">
            {days.map((d) => (
              <Punches key={d} day={byDate.get(d)} isToday={d === date} />
            ))}
          </tr>
        </tbody>
      </table>
    </div>
  );
}

function Punches({ day, isToday }: { day: AttendanceDay | undefined; isToday: boolean }) {
  const record = day?.record;
  return (
    <td className={cn("h-14 pb-2 leading-5", isToday && "bg-accent")}>
      {record ? (
        <>
          <span className={cn("block font-medium", record.lateMinutes > 0 && "text-warn")}>
            {clock(record.checkInAt)}
            {record.lateMinutes > 0 && <span className="sr-only"> terlambat</span>}
          </span>
          <span className={cn("block", !record.checkOutAt && "text-muted-foreground")}>{record.checkOutAt ? clock(record.checkOutAt) : "…"}</span>
        </>
      ) : day && REASON.includes(day.status) ? (
        <span className={day.status === "libur" ? "text-muted-foreground" : "text-info"}>{STATUS_LABEL[day.status]}</span>
      ) : (
        day?.status === "alpa" && (
          <span className="text-destructive">
            <span aria-hidden>–</span>
            <span className="sr-only">{STATUS_LABEL.alpa}</span>
          </span>
        )
      )}
    </td>
  );
}
