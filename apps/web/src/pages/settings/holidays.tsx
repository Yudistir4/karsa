import { cn } from "cn";
import { CalendarDays, Plus, X } from "lucide-react";
import { useState } from "react";
import { Section } from "@/components/form";
import { DatePicker } from "@/components/pickers";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import { longDate, mediumDate, today } from "@/lib/format";
import { useHolidays, useSend } from "@/lib/queries";

export function Holidays() {
  const { data = [] } = useHolidays();
  const [date, setDate] = useState<string | null>(null);
  const [name, setName] = useState("");
  const add = useSend((input: { date: string; name: string }) => api.post("/holidays", input), ["holidays", "attendance"]);
  const remove = useSend((day: string) => api.delete(`/holidays/${day}`), ["holidays", "attendance"]);
  const upcoming = data.filter((h) => h.date >= today()).sort((a, b) => a.date.localeCompare(b.date));
  const past = data.length - upcoming.length;
  return (
    <Section title="Hari libur" description="Di hari ini tidak ada yang dihitung tanpa kabar atau terlambat.">
      <form
        className="flex flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (!date) return;
          add.mutate(
            { date, name },
            {
              onSuccess: () => {
                setName("");
                setDate(null);
              },
            },
          );
        }}
      >
        <DatePicker value={date} onChange={setDate}>
          <Button type="button" variant="outline" className={cn("font-normal", !date && "text-muted-foreground")}>
            <CalendarDays /> {date ? mediumDate(date) : "Pilih tanggal"}
          </Button>
        </DatePicker>
        <Input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} placeholder="Nama hari libur" aria-label="Nama hari libur" className="min-w-40 flex-1" />
        <Button type="submit" disabled={!date || !name.trim() || add.isPending}>
          <Plus /> Tambah
        </Button>
      </form>
      {upcoming.length > 0 && (
        <ul className="divide-y rounded-lg border">
          {upcoming.map((h) => (
            <li key={h.date} className="flex items-center gap-3 px-3 py-2 text-[13px]">
              <span className="min-w-0 flex-1 truncate font-medium">{h.name}</span>
              <span className="text-muted-foreground text-xs">{longDate(h.date)}</span>
              <Button variant="ghost" size="icon-xs" aria-label={`Hapus ${h.name}`} onClick={() => remove.mutate(h.date)}>
                <X />
              </Button>
            </li>
          ))}
        </ul>
      )}
      {past > 0 && <p className="text-muted-foreground text-xs">{past} hari libur yang sudah lewat tidak ditampilkan.</p>}
    </Section>
  );
}
