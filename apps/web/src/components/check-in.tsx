import {
  defaultMode,
  formatDuration,
  lateMinutes,
  localTime,
  toMinutes,
  WORK_MODES,
  workedMinutes,
  type Attendance,
  type AttendanceToday,
  type CheckInInput,
  type WorkMode,
} from "@karsa/shared";
import { Building2, House, LogIn, LogOut, MapPin } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useStored } from "@/hooks/use-stored";
import { api } from "@/lib/api";
import { clock, MODE_LABEL, shortDate, STATUS_LABEL } from "@/lib/format";
import { useHolidays, useMe, useSend, useTimer, useToday } from "@/lib/queries";
import { LoadError, Skeleton, StatusBadge } from "./common";
import { Field, Segmented } from "./form";
import { WeekCard } from "./week-card";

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
    return Promise.reject(new Error("Lokasi hanya bisa dibaca lewat alamat https."));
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

/** Tempat kerja hanya disebut kalau memang ada pilihannya, atau kalau berbeda dari kebiasaan tim. */
export function placeLabel(mode: WorkMode, place: AttendanceToday["settings"]["workPlace"] | undefined): string | null {
  return place && place !== "campuran" && mode === defaultMode(place) ? null : MODE_LABEL[mode];
}

export function CheckInCard() {
  const me = useMe();
  const { data, error, refetch } = useToday();
  const now = useNow();
  const [asking, setAsking] = useState<"masuk" | "pulang" | null>(null);

  if (error && !data) return <LoadError error={error} retry={() => void refetch()} />;
  if (!data) return <Skeleton className="h-44 rounded-xl" />;
  if (!me.tracked)
    return (
      <section className="rounded-xl border p-4">
        <h2 className="text-[13px] font-semibold">Absensi</h2>
        <p className="text-muted-foreground mt-1 text-[13px]">Akunmu tidak ikut absensi. Admin bisa mengubahnya di halaman Anggota.</p>
      </section>
    );

  const { record, settings, status, date } = data;
  const close = () => setAsking(null);

  return (
    <section aria-label="Absensi hari ini" className="bg-card min-w-0 overflow-hidden rounded-xl border">
      <div className="p-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-4xl leading-none font-medium">{clock(now)}</p>
            <p className="text-muted-foreground mt-2 text-xs">
              Jam kerja {settings.workStart}–{settings.workEnd}, toleransi {settings.lateToleranceMin} menit
            </p>
          </div>
          <StatusBadge status={status} />
        </div>

        {!record && (
          <Button size="lg" className="mt-4 w-full" onClick={() => setAsking("masuk")}>
            <LogIn /> Absen masuk
          </Button>
        )}

        {record && (
          <div className="mt-4">
            <p className="text-sm font-medium">
              {record.checkOutAt
                ? `${clock(record.checkInAt)}–${clock(record.checkOutAt)}, ${formatDuration(record.workedMinutes)}`
                : `Masuk ${clock(record.checkInAt)}, sudah ${formatDuration(minutesSince(record, now))}`}
            </p>
            <p className="text-muted-foreground mt-0.5 text-xs wrap-anywhere empty:hidden">
              {[
                placeLabel(record.mode, settings.workPlace),
                record.date !== date && `mulai ${shortDate(record.date)}`,
                record.lateMinutes > 0 && `terlambat ${formatDuration(record.lateMinutes)}`,
                record.note,
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
            {!record.checkOutAt && (
              <Button size="lg" variant="outline" className="mt-3 w-full" onClick={() => setAsking("pulang")}>
                <LogOut /> Absen pulang
              </Button>
            )}
          </div>
        )}
      </div>
      <WeekCard date={date} rules={settings} />

      <Dialog open={asking !== null} onOpenChange={(open) => !open && close()}>
        <DialogContent className="sm:max-w-sm" showCloseButton={false}>
          {asking === "masuk" && <CheckInForm today={data} now={now} close={close} />}
          {asking === "pulang" && record && <CheckOutForm record={record} today={data} now={now} close={close} />}
        </DialogContent>
      </Dialog>
    </section>
  );
}

const minutesSince = ({ checkInAt }: Attendance, now: Date) => workedMinutes({ checkInAt, checkOutAt: now });

function Facts({ children }: { children: ReactNode }) {
  return <dl className="divide-y rounded-lg border text-[13px]">{children}</dl>;
}
function Fact({ name, tone, children }: { name: string; tone?: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 px-3 py-2">
      <dt className="text-muted-foreground shrink-0">{name}</dt>
      <dd className={tone ?? "text-right font-medium"}>{children}</dd>
    </div>
  );
}

/** Ditanya dulu, supaya tombol yang tersenggol tidak langsung jadi catatan yang hanya bisa dibetulkan admin. */
function CheckInForm({ today: { settings, status, date }, now, close }: { today: AttendanceToday; now: Date; close: () => void }) {
  const mixed = settings.workPlace === "campuran";
  const [last, setLast] = useStored<{ mode: WorkMode }>("karsa-tempat-absen", { mode: defaultMode(settings.workPlace) });
  const mode = mixed ? last.mode : defaultMode(settings.workPlace);
  const [note, setNote] = useState("");
  const holiday = useHolidays().data?.find((h) => h.date === date)?.name;
  const needsLocation = mode === "kantor" && settings.officeLat != null;
  const free = status !== "belum";
  const late = free ? 0 : lateMinutes(now, settings);
  const send = useSend(
    async () => {
      // Lokasi hanya diminta kalau memang dipakai untuk mencocokkan jarak ke kantor.
      const input: CheckInInput = { mode, note, ...(needsLocation ? await readPosition() : {}) };
      return api.post("/attendance/in", input);
    },
    ["attendance"],
    "Absen masuk tercatat",
  );
  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        send.mutate(undefined, { onSuccess: close });
      }}
    >
      <DialogHeader>
        <DialogTitle>Absen masuk sekarang?</DialogTitle>
        <DialogDescription>
          {free
            ? `Hari ini tercatat ${holiday ? `libur (${holiday})` : STATUS_LABEL[status].toLowerCase()}. Absen saja kalau kamu memang bekerja.`
            : "Pastikan jamnya sudah benar. Setelah tercatat, hanya admin yang bisa mengubahnya."}
        </DialogDescription>
      </DialogHeader>
      <Facts>
        <Fact name="Jam masuk">{clock(now)}</Fact>
        {!free && (
          <Fact name="Tercatat" tone={late ? "text-warn text-right font-medium" : "text-ok text-right font-medium"}>
            {late ? `Terlambat ${formatDuration(late)}` : "Tepat waktu"}
          </Fact>
        )}
      </Facts>
      {mixed && (
        <Segmented
          label="Tempat kerja"
          value={mode}
          onChange={(next) => setLast({ mode: next })}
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
      )}
      <Field label="Catatan" {...(needsLocation ? { hint: "Lokasimu dibaca sekali saat menekan tombol, untuk mencocokkan jarak ke kantor." } : {})}>
        {(id) => <Input id={id} value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} placeholder="Boleh kosong" />}
      </Field>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={close}>
          Batal
        </Button>
        <Button type="submit" autoFocus disabled={send.isPending}>
          <LogIn /> {send.isPending && needsLocation ? "Membaca lokasi…" : "Absen masuk"}
        </Button>
      </DialogFooter>
    </form>
  );
}

function CheckOutForm({ record, today: { settings, date }, now, close }: { record: Attendance; today: AttendanceToday; now: Date; close: () => void }) {
  const running = useTimer().data?.running;
  const [note, setNote] = useState("");
  const send = useSend(() => api.post("/attendance/out", { note }), ["attendance", "timer", "time"], "Absen pulang tercatat");
  const left = record.date === date ? toMinutes(settings.workEnd) - toMinutes(localTime(now, settings.timezone)) : 0;
  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        send.mutate(undefined, { onSuccess: close });
      }}
    >
      <DialogHeader>
        <DialogTitle>Absen pulang sekarang?</DialogTitle>
        <DialogDescription>Absen pulang hanya sekali sehari. Kalau keliru, hanya admin yang bisa membetulkannya.</DialogDescription>
      </DialogHeader>
      <Facts>
        <Fact name="Masuk">
          {record.date !== date && `${shortDate(record.date)}, `}
          {clock(record.checkInAt)}
        </Fact>
        <Fact name="Pulang">{clock(now)}</Fact>
        <Fact name="Lama kerja">{formatDuration(minutesSince(record, now))}</Fact>
      </Facts>
      {(left > 0 || running) && (
        <ul className="text-warn space-y-1 text-[13px] text-pretty">
          {left > 0 && (
            <li>
              Jam pulang masih {formatDuration(left)} lagi ({settings.workEnd}).
            </li>
          )}
          {running && <li>Penghitung waktu di {running.taskCode} ikut berhenti dan waktunya dicatat.</li>}
        </ul>
      )}
      <Field label="Catatan">
        {(id) => <Input id={id} value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} placeholder="Boleh kosong" />}
      </Field>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={close}>
          Batal
        </Button>
        <Button type="submit" autoFocus disabled={send.isPending}>
          <LogOut /> Absen pulang
        </Button>
      </DialogFooter>
    </form>
  );
}
