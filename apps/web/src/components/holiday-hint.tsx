import { NATIONAL_HOLIDAYS, type NationalHolidaysInput, type WorkCalendar } from "@karsa/shared";
import { CalendarPlus, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useStored } from "@/hooks/use-stored";
import { api } from "@/lib/api";
import { today } from "@/lib/format";
import { can, HOLIDAY_KEYS, useMe, useSend } from "@/lib/queries";

/** Ajakan mengisi libur nasional, untuk yang boleh mengaturnya, selama tahun itu masih kosong. */
export function HolidayHint({ calendar }: { calendar: WorkCalendar }) {
  const me = useMe();
  const now = today();
  // Mulai November orang sudah menjadwalkan pekerjaan tahun depan.
  const years = [Number(now.slice(0, 4)), ...(now.slice(5) >= "11" ? [Number(now.slice(0, 4)) + 1] : [])];
  const year = years.find((y) => NATIONAL_HOLIDAYS[y]?.some((h) => h.date >= now) && !calendar.holidays.some((h) => h.date.startsWith(String(y))));
  const [dismissed, setDismissed] = useStored<{ years: number[] }>("karsa-abaikan-libur", { years: [] });
  const fill = useSend((input: NationalHolidaysInput) => api.post<{ added: number }>("/holidays/national", input), HOLIDAY_KEYS);
  if (!year || dismissed.years.includes(year) || !can(me, "attendance.settings")) return null;
  return (
    <div className="bg-muted flex flex-wrap items-center gap-x-3 gap-y-1 border-b py-1.5 pr-1.5 pl-3 text-[0.8125rem]">
      <p className="min-w-0 flex-1 text-pretty">Hari libur nasional {year} belum diisi, jadi belum ditandai di sini.</p>
      <Button
        size="sm"
        variant="outline"
        disabled={fill.isPending}
        onClick={() => fill.mutate({ year, joint: false }, { onSuccess: ({ added }) => toast.success(`${added} hari libur ditambahkan`) })}
      >
        <CalendarPlus /> Isi sekarang
      </Button>
      <Button variant="ghost" size="icon-sm" className="text-muted-foreground" aria-label="Tidak perlu" onClick={() => setDismissed({ years: [...dismissed.years, year] })}>
        <X />
      </Button>
    </div>
  );
}
