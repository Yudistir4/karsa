import { addDays, NATIONAL_HOLIDAYS, type Holiday, type HolidayInput, type NationalHolidaysInput } from "@karsa/shared";
import { cn } from "cn";
import { CalendarDays, Download, Plus, X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { LoadError, Skeleton } from "@/components/common";
import { Field, Section } from "@/components/form";
import { DatePicker } from "@/components/pickers";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { api } from "@/lib/api";
import { mediumDate, today } from "@/lib/format";
import { useHolidays, useSend } from "@/lib/queries";

/** Hari libur ikut menentukan jumlah hari izin, sisa jatah, dan rekap. */
const HOLIDAY_KEYS = ["holidays", "attendance", "leaves", "leave-balances"];

export function Holidays() {
  const { data, error, refetch } = useHolidays();
  return (
    <Section
      title="Hari libur"
      description="Di hari ini tidak ada yang dihitung tanpa kabar atau terlambat, dan jatah cuti tidak berkurang."
    >
      <National />
      <AddHoliday />
      {error && !data && <LoadError error={error} retry={() => void refetch()} />}
      {!data && !error && <Skeleton className="h-32 rounded-lg" />}
      {data && !data.length && (
        <p className="text-muted-foreground text-[13px]">Belum ada hari libur. Isi dari daftar resmi, atau tambah sendiri.</p>
      )}
      {data && <ByYear holidays={data} />}
    </Section>
  );
}

const YEARS = Object.keys(NATIONAL_HOLIDAYS);

function National() {
  const [year, setYear] = useState(YEARS.find((y) => y >= today().slice(0, 4)) ?? YEARS.at(-1) ?? "");
  const [joint, setJoint] = useState(false);
  const fill = useSend((input: NationalHolidaysInput) => api.post<{ added: number }>("/holidays/national", input), HOLIDAY_KEYS);
  const jointDays = NATIONAL_HOLIDAYS[Number(year)]?.filter((h) => h.joint).length ?? 0;
  return (
    <div className="grid gap-3 rounded-lg border p-3">
      <p className="text-muted-foreground text-xs text-pretty">
        Daftar resmi pemerintah (SKB 3 Menteri) bisa diisi sekaligus. Tanggal yang sudah ada di daftarmu tidak berubah.
      </p>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <Select value={year} onValueChange={setYear}>
          <SelectTrigger size="sm" aria-label="Tahun libur nasional">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {YEARS.map((y) => (
              <SelectItem key={y} value={y}>
                {y}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Label className="text-[13px] font-normal">
          <Checkbox checked={joint} onCheckedChange={(on) => setJoint(on === true)} /> Sertakan {jointDays} hari cuti bersama
        </Label>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={!year || fill.isPending}
          onClick={() =>
            fill.mutate(
              { year: Number(year), joint },
              {
                onSuccess: ({ added }) =>
                  toast.success(added ? `${added} hari libur ditambahkan` : "Semua tanggalnya sudah ada di daftar"),
              },
            )
          }
        >
          <Download /> Isi libur nasional
        </Button>
      </div>
    </div>
  );
}

function AddHoliday() {
  const [date, setDate] = useState<string | null>(null);
  const [endDate, setEnd] = useState<string | null>(null);
  const [name, setName] = useState("");
  const add = useSend((input: HolidayInput) => api.post("/holidays", input), HOLIDAY_KEYS, "Hari libur ditambahkan");
  const pickStart = (next: string | null) => {
    setDate(next);
    if (!next || (endDate && (endDate < next || endDate > addDays(next, 30)))) setEnd(null);
  };
  return (
    <form
      className="grid gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (!date) return;
        add.mutate(
          { date, name, ...(endDate ? { endDate } : {}) },
          {
            onSuccess: () => {
              setName("");
              pickStart(null);
            },
          },
        );
      }}
    >
      <div className="grid grid-cols-2 gap-3">
        <Field label="Tanggal">
          {(id) => (
            <DatePicker value={date} onChange={pickStart}>
              <Button
                id={id}
                type="button"
                variant="outline"
                className={cn("justify-start font-normal", !date && "text-muted-foreground")}
              >
                <CalendarDays /> {date ? mediumDate(date) : "Pilih"}
              </Button>
            </DatePicker>
          )}
        </Field>
        <Field label="Sampai">
          {(id) => (
            <DatePicker value={endDate} min={date} max={date && addDays(date, 30)} onChange={setEnd}>
              <Button
                id={id}
                type="button"
                variant="outline"
                disabled={!date}
                className={cn("justify-start font-normal", !endDate && "text-muted-foreground")}
              >
                <CalendarDays /> {endDate ? mediumDate(endDate) : "Sehari saja"}
              </Button>
            </DatePicker>
          )}
        </Field>
      </div>
      <div className="flex gap-2">
        <Input
          value={name}
          maxLength={80}
          onChange={(e) => setName(e.target.value)}
          placeholder="Nama hari libur"
          aria-label="Nama hari libur"
        />
        <Button type="submit" disabled={!date || !name.trim() || add.isPending}>
          <Plus /> Tambah
        </Button>
      </div>
    </form>
  );
}

function ByYear({ holidays }: { holidays: Holiday[] }) {
  const now = today();
  const years = [...new Set(holidays.map((h) => h.date.slice(0, 4)))];
  return years.map((year) => {
    const all = holidays.filter((h) => h.date.startsWith(year));
    const past = all.filter((h) => h.date < now);
    const upcoming = all.filter((h) => h.date >= now);
    return (
      <div key={year} className="grid gap-2">
        <h3 className="text-[13px] font-medium">{year}</h3>
        {upcoming.length > 0 && <HolidayList holidays={upcoming} />}
        {past.length > 0 && (
          <details>
            <summary className="text-muted-foreground hover:text-foreground w-fit cursor-pointer text-xs">
              {past.length} hari yang sudah lewat
            </summary>
            <div className="mt-2">
              <HolidayList holidays={past} />
            </div>
          </details>
        )}
      </div>
    );
  });
}

function HolidayList({ holidays }: { holidays: Holiday[] }) {
  const remove = useSend((day: string) => api.delete(`/holidays/${day}`), HOLIDAY_KEYS);
  return (
    <ul className="divide-y rounded-lg border">
      {holidays.map((h) => (
        <li key={h.date} className="flex items-center gap-3 px-3 py-2 text-[13px]">
          <span className="min-w-0 flex-1 truncate">{h.name}</span>
          <span className="text-muted-foreground shrink-0 text-xs">{mediumDate(h.date)}</span>
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={`Hapus ${h.name}, ${mediumDate(h.date)}`}
            disabled={remove.isPending}
            onClick={() => remove.mutate(h.date)}
          >
            <X />
          </Button>
        </li>
      ))}
    </ul>
  );
}
