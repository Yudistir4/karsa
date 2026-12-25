import { formatDuration, WORK_MODES, type CheckInInput, type WorkMode } from "@karsa/shared";
import { Building2, House, LogIn, LogOut, MapPin } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import { clock, longDate, MODE_LABEL, shortDate, STATUS_LABEL } from "@/lib/format";
import { useMe, useSend, useToday } from "@/lib/queries";
import { LoadError, Skeleton, StatusBadge } from "./common";
import { Segmented } from "./form";

const MODE_ICON = { kantor: Building2, wfh: House, luar: MapPin };

function useNow() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 10_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

function readPosition(): Promise<{ lat: number; lng: number; accuracyM: number }> {
  if (!window.isSecureContext || !navigator.geolocation)
    return Promise.reject(new Error("Lokasi hanya bisa dibaca lewat alamat https. Pilih WFH atau Luar kantor dulu."));
  return new Promise((resolve, reject) =>
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => resolve({ lat: coords.latitude, lng: coords.longitude, accuracyM: coords.accuracy }),
      (err) =>
        reject(
          new Error(
            err.code === err.PERMISSION_DENIED
              ? "Izin lokasi ditolak. Nyalakan izin lokasi untuk situs ini, lalu coba lagi."
              : "Lokasi belum terbaca. Coba lagi di tempat yang lebih terbuka.",
          ),
        ),
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 0 },
    ),
  );
}

export function CheckInCard() {
  const me = useMe();
  const { data, error, refetch } = useToday();
  const now = useNow();
  const [mode, setMode] = useState<WorkMode>("kantor");
  const [note, setNote] = useState("");
  const needsLocation = mode === "kantor" && data?.settings.officeLat != null;

  const checkIn = useSend(
    async () => {
      // Lokasi hanya diminta kalau memang dipakai untuk mencocokkan jarak ke kantor.
      const input: CheckInInput = { mode, note, ...(needsLocation ? await readPosition() : {}) };
      return api.post("/attendance/in", input);
    },
    ["attendance"],
    "Absen masuk tercatat",
  );
  const checkOut = useSend(() => api.post("/attendance/out", {}), ["attendance"], "Absen pulang tercatat");

  if (error) return <LoadError error={error} retry={() => void refetch()} />;
  if (!data) return <Skeleton className="h-44 rounded-xl" />;
  if (!me.tracked)
    return (
      <section className="rounded-xl border p-4">
        <h2 className="text-[13px] font-semibold">Absensi</h2>
        <p className="text-muted-foreground mt-1 text-[13px]">Akunmu tidak ikut absensi. Admin bisa mengubahnya di halaman Anggota.</p>
      </section>
    );

  const { record, settings, status, date } = data;
  const running = record && !record.checkOutAt;
  const elapsed = record ? Math.max(0, Math.floor((now.getTime() - new Date(record.checkInAt).getTime()) / 60_000)) : 0;

  return (
    <section aria-label="Absensi hari ini" className="rounded-xl border p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-muted-foreground text-xs">{longDate(date)}</p>
          <p className="text-3xl font-semibold tracking-tight tabular-nums">{clock(now)}</p>
        </div>
        <StatusBadge status={status} />
      </div>

      {!record && (
        <form
          className="mt-4 grid gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            checkIn.mutate(undefined, { onSuccess: () => setNote("") });
          }}
        >
          <Segmented
            label="Tempat kerja"
            value={mode}
            onChange={setMode}
            options={WORK_MODES.map((m) => {
              const Icon = MODE_ICON[m];
              return {
                value: m,
                label: (
                  <>
                    <Icon className="size-3.5" /> {MODE_LABEL[m]}
                  </>
                ),
              };
            })}
          />
          <Input value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} placeholder="Catatan (boleh kosong)" aria-label="Catatan" />
          <Button type="submit" size="lg" disabled={checkIn.isPending}>
            <LogIn /> {checkIn.isPending && needsLocation ? "Membaca lokasi…" : "Absen masuk"}
          </Button>
          <p className="text-muted-foreground text-xs">
            {status === "belum"
              ? `Jam kerja ${settings.workStart}–${settings.workEnd}, toleransi ${settings.lateToleranceMin} menit.`
              : `Hari ini tercatat ${STATUS_LABEL[status].toLowerCase()}. Kamu tetap bisa absen kalau masuk kerja.`}
            {needsLocation && " Lokasimu dibaca sekali saat menekan tombol."}
          </p>
        </form>
      )}

      {record && (
        <div className="mt-4">
          <dl className="grid grid-cols-3 gap-2">
            <Fact name="Masuk" value={clock(record.checkInAt)} />
            <Fact name="Pulang" value={record.checkOutAt ? clock(record.checkOutAt) : "–"} />
            <Fact name={running ? "Berjalan" : "Total"} value={formatDuration(running ? elapsed : record.workedMinutes)} />
          </dl>
          <p className="text-muted-foreground mt-3 text-xs">
            {MODE_LABEL[record.mode]}
            {record.date !== date && ` · mulai ${shortDate(record.date)}`}
            {record.lateMinutes > 0 && ` · terlambat ${formatDuration(record.lateMinutes)}`}
            {record.note && ` · ${record.note}`}
          </p>
          {running && (
            <Button size="lg" className="mt-3 w-full" disabled={checkOut.isPending} onClick={() => checkOut.mutate(undefined)}>
              <LogOut /> Absen pulang
            </Button>
          )}
        </div>
      )}
    </section>
  );
}

function Fact({ name, value }: { name: string; value: string }) {
  return (
    <div className="bg-muted rounded-md px-2.5 py-2">
      <dt className="text-muted-foreground text-xs">{name}</dt>
      <dd className="text-[13px] font-semibold tabular-nums">{value}</dd>
    </div>
  );
}
