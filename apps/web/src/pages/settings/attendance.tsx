import { WORK_PLACES, type Settings, type WorkPlace } from "@karsa/shared";
import { MapPin } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { LoadError, Skeleton } from "@/components/common";
import { Field, Section } from "@/components/form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useSaveSettings, useSettings } from "@/lib/queries";
import { Holidays } from "./holidays";
import { LeaveTypes } from "./leave-types";

export function AttendanceSettings() {
  const { data, error, refetch } = useSettings();
  if (error && !data) return <LoadError error={error} retry={() => void refetch()} />;
  if (!data) return <Skeleton className="h-96" />;
  return (
    <>
      <Place settings={data} />
      {data.workPlace !== "wfh" && <Office settings={data} />}
      <Hours settings={data} />
      <Holidays />
      <LeaveTypes />
    </>
  );
}

const PLACES: Record<WorkPlace, [string, string]> = {
  wfh: ["Remote", "Semua bekerja dari mana saja. Saat absen tidak ada yang perlu memilih tempat."],
  kantor: ["Di kantor", "Semua bekerja di kantor. Kalau titik kantornya diisi, absen hanya bisa dilakukan di sana."],
  campuran: ["Campuran", "Tiap orang memilih Kantor, WFH, atau Luar kantor saat absen. Pilihan terakhirnya diingat."],
};

function Place({ settings }: { settings: Settings }) {
  const save = useSaveSettings();
  return (
    <Section title="Tempat kerja tim">
      <PlaceChoice value={settings.workPlace} disabled={save.isPending} onChange={(workPlace) => save.mutate({ workPlace })} />
    </Section>
  );
}

export function PlaceChoice({ value, disabled, onChange }: { value: WorkPlace; disabled?: boolean; onChange: (value: WorkPlace) => void }) {
  return (
    <div role="radiogroup" aria-label="Tempat kerja tim" className="divide-y rounded-lg border">
      {WORK_PLACES.map((place) => {
        const [name, note] = PLACES[place];
        return (
          <Label key={place} className="has-checked:bg-accent/60 items-start gap-3 px-3 py-2.5 font-normal first:rounded-t-lg last:rounded-b-lg">
            <input
              type="radio"
              name="workPlace"
              value={place}
              checked={value === place}
              disabled={disabled}
              onChange={() => onChange(place)}
              className="accent-brand mt-0.5 size-4 shrink-0"
            />
            <span className="min-w-0 leading-snug">
              <span className="block text-[0.8125rem] font-medium">{name}</span>
              <span className="text-muted-foreground mt-0.5 block text-xs text-pretty">{note}</span>
            </span>
          </Label>
        );
      })}
    </div>
  );
}

const DAYS = [
  [1, "Sen"],
  [2, "Sel"],
  [3, "Rab"],
  [4, "Kam"],
  [5, "Jum"],
  [6, "Sab"],
  [0, "Min"],
] as const;

function Hours({ settings }: { settings: Settings }) {
  const [workStart, setStart] = useState(settings.workStart);
  const [workEnd, setEnd] = useState(settings.workEnd);
  const [tolerance, setTolerance] = useState(String(settings.lateToleranceMin));
  const [workDays, setDays] = useState(settings.workDays);
  const save = useSaveSettings();
  return (
    <Section title="Jam kerja" description="Perubahan jam berlaku untuk absen berikutnya. Catatan terlambat yang sudah ada tidak ikut berubah.">
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate({ workStart, workEnd, lateToleranceMin: Number(tolerance), workDays });
        }}
      >
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <Field label="Jam masuk">{(id) => <Input id={id} type="time" required value={workStart} onChange={(e) => setStart(e.target.value)} />}</Field>
          <Field label="Jam pulang">{(id) => <Input id={id} type="time" required value={workEnd} onChange={(e) => setEnd(e.target.value)} />}</Field>
          <Field label="Toleransi (menit)">
            {(id) => <Input id={id} type="number" min={0} max={240} required value={tolerance} onChange={(e) => setTolerance(e.target.value)} />}
          </Field>
        </div>
        <fieldset>
          <legend className="text-[0.8125rem] font-medium">Hari kerja</legend>
          <div className="mt-1.5 grid max-w-96 grid-cols-7 gap-1 sm:gap-1.5">
            {DAYS.map(([day, text]) => {
              const on = workDays.includes(day);
              return (
                <Button
                  key={day}
                  type="button"
                  size="sm"
                  className="px-0"
                  variant={on ? "default" : "outline"}
                  aria-pressed={on}
                  onClick={() => setDays(on ? workDays.filter((d) => d !== day) : [...workDays, day])}
                >
                  {text}
                </Button>
              );
            })}
          </div>
        </fieldset>
        <Button type="submit" className="justify-self-start" disabled={save.isPending}>
          Simpan
        </Button>
      </form>
    </Section>
  );
}

function Office({ settings }: { settings: Settings }) {
  const [lat, setLat] = useState(settings.officeLat?.toString() ?? "");
  const [lng, setLng] = useState(settings.officeLng?.toString() ?? "");
  const [radius, setRadius] = useState(String(settings.officeRadiusM));
  const save = useSaveSettings();
  const active = settings.officeLat !== null;
  const locate = () =>
    navigator.geolocation?.getCurrentPosition(
      ({ coords }) => {
        setLat(coords.latitude.toFixed(6));
        setLng(coords.longitude.toFixed(6));
        toast.success(`Lokasi terbaca, ketelitian ${Math.round(coords.accuracy)} m`);
      },
      () => toast.error("Lokasi tidak terbaca. Cek izin lokasi di browser."),
      { enableHighAccuracy: true, timeout: 15_000 },
    );
  return (
    <Section
      title="Titik kantor"
      description={
        active
          ? "Aktif: absen Kantor hanya bisa dilakukan di sekitar titik ini. WFH dan Luar kantor tidak diperiksa lokasinya."
          : "Belum diatur, jadi absen Kantor bisa dilakukan dari mana saja. Isi titiknya kalau mau dibatasi."
      }
    >
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate({ officeLat: Number(lat), officeLng: Number(lng), officeRadiusM: Number(radius) });
        }}
      >
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <Field label="Lintang">
            {(id) => <Input id={id} type="number" step="any" min={-90} max={90} required value={lat} onChange={(e) => setLat(e.target.value)} placeholder="-6.200000" />}
          </Field>
          <Field label="Bujur">
            {(id) => <Input id={id} type="number" step="any" min={-180} max={180} required value={lng} onChange={(e) => setLng(e.target.value)} placeholder="106.816666" />}
          </Field>
          <Field label="Jarak maksimal (m)">
            {(id) => <Input id={id} type="number" min={20} max={5000} required value={radius} onChange={(e) => setRadius(e.target.value)} />}
          </Field>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={save.isPending}>
            Simpan
          </Button>
          <Button type="button" variant="outline" onClick={locate}>
            <MapPin /> Pakai lokasiku sekarang
          </Button>
          {active && (
            <Button
              type="button"
              variant="ghost"
              onClick={() =>
                save.mutate(
                  { officeLat: null, officeLng: null },
                  {
                    onSuccess: () => {
                      setLat("");
                      setLng("");
                    },
                  },
                )
              }
            >
              Hapus titik
            </Button>
          )}
        </div>
      </form>
    </Section>
  );
}
