import {
  addDays,
  defaultMode,
  formatDuration,
  WORK_MODES,
  type Attendance,
  type CorrectionInput,
  type DayStatus,
  type Person,
  type WorkMode,
  type WorkPlace,
} from "@karsa/shared";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { cn } from "cn";
import { CalendarDays, ChevronLeft, ChevronRight, Download, Pencil, Plus, Settings2 } from "lucide-react";
import { useState, type ReactNode } from "react";
import { MonthNav } from "@/components/calendar-layout";
import { CheckInCard, placeLabel } from "@/components/check-in";
import { EmptyState, LoadError, Skeleton, StatusBadge, UserAvatar } from "@/components/common";
import { Field, Segmented, TabStrip } from "@/components/form";
import { DatePicker } from "@/components/pickers";
import { PageHeader } from "@/components/shell";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import { clock, longDate, mediumDate, MODE_LABEL, monthName, STATUS_LABEL, today } from "@/lib/format";
import { can, useAttendanceMonth, useHolidays, useLeaves, useMe, useSend, useSettings, useTeamDay, useTeamRecap } from "@/lib/queries";
import { ATTENDANCE_TABS, type AttendanceTab } from "@/lib/tabs";
import { AwayCalendar } from "./attendance/away";
import { LeaveForm, Leaves } from "./attendance/leaves";

const TAB_LABEL: Record<AttendanceTab, string> = { saya: "Saya", tim: "Tim", rekap: "Rekap", pengajuan: "Izin & cuti", kalender: "Kalender izin" };

/** Absensi sendiri diperbaiki orang lain, kecuali pemilik. */
const useMayCorrect = () => {
  const me = useMe();
  return (person: Pick<Person, "id">) => person.id !== me.id || me.role === "owner";
};
/** Rekap bulan lama juga memuat orang yang sekarang sudah keluar. */
const Left = ({ person }: { person: Person }) => !person.active && <span className="text-muted-foreground font-normal"> (nonaktif)</span>;

/** Catatan orangnya, atau alasan admin kalau jamnya pernah dibetulkan. */
const noteOf = (record: Attendance) => (record.corrected ? `Diperbaiki${record.note ? `: ${record.note}` : ""}` : record.note);
const detailsOf = (record: Attendance, place: WorkPlace | undefined) =>
  [
    placeLabel(record.mode, place),
    record.distanceM !== null && `${record.distanceM} m dari kantor`,
    record.lateMinutes > 0 && `terlambat ${formatDuration(record.lateMinutes)}`,
    noteOf(record),
  ]
    .filter(Boolean)
    .join(" · ");
/** Di ringkasan harian, "Hadir" tidak memuat yang terlambat, jadi ditulis apa adanya. */
const COUNT_LABEL: Partial<Record<DayStatus, string>> = { hadir: "Tepat waktu" };

interface Correcting {
  person: Pick<Person, "id" | "name">;
  date: string;
  record: Attendance | null;
}

export function AttendancePage() {
  const me = useMe();
  const seesTeam = can(me, "attendance.view");
  const decides = can(me, "leaves.decide");
  const navigate = useNavigate();
  const search = useSearch({ from: "/app/absensi" });
  const tabs = ATTENDANCE_TABS.filter((t) => seesTeam || (t !== "tim" && t !== "rekap"));
  const tab = search.tab && tabs.includes(search.tab) ? search.tab : "saya";
  const pending = useLeaves().data?.filter((l) => l.status === "pending" && l.userId !== me.id).length ?? 0;
  const [correcting, setCorrecting] = useState<Correcting | null>(null);
  const asking = search.ajukan === true;
  const setAsking = (open: boolean) => void navigate({ to: "/absensi", search: { ...(search.tab ? { tab: search.tab } : {}), ...(open ? { ajukan: true } : {}) }, replace: true });
  const onCorrect = can(me, "attendance.edit") ? setCorrecting : undefined;
  return (
    <>
      <PageHeader title="Absensi">
        {can(me, "attendance.settings") && (
          <Button asChild variant="ghost" size="icon-sm" className="text-muted-foreground">
            <Link to="/pengaturan" search={{ tab: "absensi" }} aria-label="Pengaturan absensi" title="Jam kerja, hari libur, dan jatah cuti">
              <Settings2 />
            </Link>
          </Button>
        )}
        {(me.tracked || decides) && (
          <Button variant="outline" size="sm" onClick={() => setAsking(true)}>
            <Plus /> {decides ? "Catat izin" : "Ajukan izin/cuti"}
          </Button>
        )}
      </PageHeader>
      <TabStrip
        label="Bagian absensi"
        value={tab}
        onChange={(t) => void navigate({ to: "/absensi", search: t === "saya" ? {} : { tab: t } })}
        options={tabs.map((t) => ({
          value: t,
          label: (
            <>
              {TAB_LABEL[t]}
              {t === "pengajuan" && decides && pending > 0 && <span className="text-warn font-semibold">{pending}</span>}
            </>
          ),
        }))}
      />
      <div className="thin-scroll flex-1 overflow-y-auto">
        {tab === "saya" && <Mine />}
        {tab === "tim" && <TeamToday onCorrect={onCorrect} />}
        {tab === "rekap" && <Recap onCorrect={onCorrect} />}
        {tab === "pengajuan" && <Leaves />}
        {tab === "kalender" && <AwayCalendar />}
      </div>
      <Dialog open={correcting !== null} onOpenChange={(open) => !open && setCorrecting(null)}>
        <DialogContent className="sm:max-w-md">
          {correcting && <CorrectionForm {...correcting} close={() => setCorrecting(null)} />}
        </DialogContent>
      </Dialog>
      <Dialog open={asking} onOpenChange={setAsking}>
        <DialogContent className="sm:max-w-md">
          <LeaveForm close={() => setAsking(false)} />
        </DialogContent>
      </Dialog>
    </>
  );
}

function Mine() {
  return (
    <div className="mx-auto grid max-w-5xl items-start gap-6 p-4 sm:p-6 lg:grid-cols-[20rem_1fr]">
      <CheckInCard />
      <MonthView />
    </div>
  );
}

interface MonthViewProps {
  person?: Person;
  onCorrect?: ((c: Correcting) => void) | undefined;
  initialMonth?: string;
}
function MonthView({ person, onCorrect, initialMonth }: MonthViewProps) {
  const mayCorrect = useMayCorrect();
  const thisMonth = today().slice(0, 7);
  const place = useSettings().data?.workPlace;
  const [month, setMonth] = useState(initialMonth ?? thisMonth);
  const { data, error, refetch } = useAttendanceMonth(month, person?.id);
  if (error && !data) return <LoadError error={error} retry={() => void refetch()} />;
  if (!data) return <Skeleton className="h-96 rounded-xl" />;
  const { recap } = data;
  // Hari yang belum tiba tidak perlu memenuhi daftar, kecuali sudah ada izin atau libur bernama.
  const days = data.days
    .filter((d) => d.status !== "kosong" && (d.date <= today() || ["izin", "sakit", "cuti"].includes(d.status) || d.holiday))
    .reverse();
  const facts: [string, ReactNode][] = [
    ["Hadir", recap.hadir],
    ["Terlambat", recap.terlambat ? `${recap.terlambat}× · ${formatDuration(recap.lateMinutes)}` : 0],
    ["Izin/sakit/cuti", recap.izin + recap.sakit + recap.cuti],
    ["Tanpa kabar", recap.alpa],
    ["Jam kerja", formatDuration(recap.workedMinutes)],
    ["Lupa pulang", recap.noCheckout],
  ];
  return (
    <section aria-label={`Absensi ${monthName(month)}`} className="@container min-w-0 rounded-xl border">
      <div className="flex items-center justify-center border-b p-1.5 sm:justify-start">
        <MonthNav month={month} onChange={setMonth} />
      </div>
      <dl className="grid grid-cols-3 gap-x-3 gap-y-3 border-b p-4 @xl:grid-cols-6">
        {facts.map(([name, value]) => (
          <div key={name}>
            <dt className="text-muted-foreground text-xs">{name}</dt>
            <dd className="text-[0.8125rem] font-semibold tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      <ul>
        {days.map((d) => (
          <li key={d.date} className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-0.5 border-b px-4 py-2 text-[0.8125rem] last:border-b-0">
            <span className={cn("w-24 shrink-0", d.status === "libur" && "text-muted-foreground")}>{mediumDate(d.date)}</span>
            {d.status !== "hadir" && <StatusBadge status={d.status} />}
            {d.record && !d.record.checkOutAt && d.date < today() && (
              <span className="bg-warn/14 text-warn rounded-md px-2 py-0.5 text-xs font-medium">Lupa pulang</span>
            )}
            <span className="text-muted-foreground min-w-0 flex-1 text-xs wrap-anywhere">
              {d.holiday ?? (d.record && [placeLabel(d.record.mode, place), noteOf(d.record)].filter(Boolean).join(" · "))}
            </span>
            {d.record && (
              <span className="tabular-nums">
                {clock(d.record.checkInAt)}–{d.record.checkOutAt ? clock(d.record.checkOutAt) : "?"}
              </span>
            )}
            {onCorrect && person && mayCorrect(person) && d.date <= today() && (
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={`Perbaiki absensi ${longDate(d.date)}`}
                onClick={() => onCorrect({ person, date: d.date, record: d.record })}
              >
                <Pencil />
              </Button>
            )}
          </li>
        ))}
        {!days.length && <li className="text-muted-foreground px-4 py-8 text-center text-[0.8125rem]">Belum ada catatan di bulan ini.</li>}
      </ul>
    </section>
  );
}

interface TeamProps {
  /** Kosong = perannya hanya boleh melihat. */
  onCorrect: ((c: Correcting) => void) | undefined;
}

function TeamToday({ onCorrect }: TeamProps) {
  const mayCorrect = useMayCorrect();
  const now = today();
  const [date, setDate] = useState(now);
  const { data, error, refetch, isPlaceholderData } = useTeamDay(date);
  const place = useSettings().data?.workPlace;
  const holiday = useHolidays().data?.find((h) => h.date === date)?.name;
  const counts = new Map<DayStatus, number>();
  for (const r of data?.rows ?? []) counts.set(r.status, (counts.get(r.status) ?? 0) + 1);
  return (
    <>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b px-3 py-2">
        <div className="flex items-center gap-1">
          <Button variant="ghost" size="icon-sm" aria-label="Hari sebelumnya" aria-keyshortcuts="ArrowLeft" onClick={() => setDate(addDays(date, -1))}>
            <ChevronLeft />
          </Button>
          <DatePicker value={date} max={now} clearable={false} onChange={(d) => d && setDate(d)}>
            <Button variant="ghost" size="sm" className="font-medium">
              <CalendarDays /> {date === now ? "Hari ini" : mediumDate(date)}
            </Button>
          </DatePicker>
          <Button variant="ghost" size="icon-sm" aria-label="Hari berikutnya" aria-keyshortcuts="ArrowRight" disabled={date >= now} onClick={() => setDate(addDays(date, 1))}>
            <ChevronRight />
          </Button>
        </div>
        <p className="text-muted-foreground text-xs">
          {holiday && <span className="text-foreground font-medium">{holiday} · </span>}
          {[...counts].map(([status, n]) => `${COUNT_LABEL[status] ?? STATUS_LABEL[status]} ${n}`).join(" · ")}
        </p>
      </div>
      {error && !data && <LoadError error={error} retry={() => void refetch()} />}
      {!data && !error && <Skeleton className="m-4 h-60" />}
      {data?.rows.length === 0 && <EmptyState title="Belum ada anggota yang ikut absensi" />}
      <ul className={cn("transition-opacity", isPlaceholderData && "opacity-60")} aria-busy={isPlaceholderData}>
        {data?.rows.map(({ person, status, record }) => (
          <li key={person.id} className="flex items-center gap-3 border-b px-4 py-2.5 text-[0.8125rem]">
            <UserAvatar id={person.id} name={person.name} className="size-8 text-xs" />
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium">
                {person.name}
                <Left person={person} />
              </span>
              <span className="text-muted-foreground block truncate text-xs">
                {record && (
                  <span className="text-foreground sm:hidden">
                    {clock(record.checkInAt)}–{record.checkOutAt ? clock(record.checkOutAt) : "…"}
                    {detailsOf(record, place) && " · "}
                  </span>
                )}
                {record ? detailsOf(record, place) : (holiday ?? "Belum ada catatan")}
              </span>
            </span>
            {record && (
              <span className="hidden text-right tabular-nums sm:block">
                {clock(record.checkInAt)}–{record.checkOutAt ? clock(record.checkOutAt) : "…"}
                <span className="text-muted-foreground block text-xs">
                  {record.checkOutAt ? formatDuration(record.workedMinutes) : "belum pulang"}
                </span>
              </span>
            )}
            <StatusBadge status={status} />
            {onCorrect && !mayCorrect(person) && (
              <span className="text-muted-foreground w-8 text-center text-[0.6875rem] leading-tight" title="Absensimu sendiri diperbaiki admin lain atau pemilik">
                kamu
              </span>
            )}
            {onCorrect && mayCorrect(person) && (
              // Tanggalnya dari datanya, bukan dari pemilih: saat pindah hari, daftar lama masih tampil sebentar.
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={`Perbaiki absensi ${person.name}`}
                onClick={() => onCorrect({ person, date: data.date, record })}
              >
                <Pencil />
              </Button>
            )}
          </li>
        ))}
      </ul>
    </>
  );
}

function Recap({ onCorrect }: TeamProps) {
  const [month, setMonth] = useState(today().slice(0, 7));
  const { data, error, refetch } = useTeamRecap(month);
  const [open, setOpen] = useState<Person | null>(null);
  const columns = ["Hadir", "Terlambat", "Izin", "Sakit", "Cuti", "Tanpa kabar", "Lupa pulang", "Jam kerja"];
  return (
    <>
      <div className="flex items-center justify-between gap-2 border-b px-3 py-1.5">
        <MonthNav month={month} onChange={setMonth} max={today().slice(0, 7)} />
        <Button asChild variant="outline" size="sm">
          <a href={`/api/attendance/recap.csv?month=${month}`} download>
            <Download /> <span className="hidden sm:inline">Unduh</span> CSV
          </a>
        </Button>
      </div>
      {error && !data && <LoadError error={error} retry={() => void refetch()} />}
      {!data && !error && <Skeleton className="m-4 h-60" />}
      {data && (
        <div className="thin-scroll overflow-x-auto">
          <table className="w-full min-w-3xl text-[0.8125rem]">
            <thead className="bg-muted text-muted-foreground text-xs">
              <tr className="[&>th]:h-9 [&>th]:border-b [&>th]:px-3 [&>th]:font-medium">
                <th scope="col" className="bg-muted sticky left-0 text-left">
                  Nama
                </th>
                {columns.map((c) => (
                  <th key={c} scope="col" className="text-right">
                    {c}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.rows.map(({ person, recap: r }) => (
                <tr key={person.id} className="[&>td]:border-b [&>td]:px-3 [&>td]:py-2 [&>td]:text-right [&>td]:tabular-nums">
                  <th scope="row" className="bg-background sticky left-0 border-b px-3 text-left font-medium">
                    <button type="button" className="flex items-center gap-2 py-2 hover:underline" onClick={() => setOpen(person)}>
                      <UserAvatar id={person.id} name={person.name} />
                      <span className="max-w-36 truncate sm:max-w-none">
                        {person.name}
                        <Left person={person} />
                      </span>
                    </button>
                  </th>
                  <Num n={r.hadir} />
                  <Num n={r.terlambat} tone="text-warn" />
                  <Num n={r.izin} />
                  <Num n={r.sakit} />
                  <Num n={r.cuti} />
                  <Num n={r.alpa} tone="text-destructive" />
                  <Num n={r.noCheckout} />
                  <td>{formatDuration(r.workedMinutes)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-muted-foreground px-4 py-3 text-xs">Tekan nama untuk melihat rincian per hari.</p>
      <Dialog open={open !== null} onOpenChange={(o) => !o && setOpen(null)}>
        <DialogContent className="flex max-h-[85dvh] flex-col sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{open?.name}</DialogTitle>
            <DialogDescription>Rincian absensi per hari</DialogDescription>
          </DialogHeader>
          <div className="thin-scroll min-h-0 overflow-y-auto">
            {open && <MonthView key={open.id} person={open} initialMonth={month} onCorrect={onCorrect} />}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

const Num = ({ n, tone }: { n: number; tone?: string }) => (
  <td className={cn(n ? tone && `${tone} font-medium` : "text-muted-foreground")}>{n}</td>
);

function CorrectionForm({ person, date, record, close }: Correcting & { close: () => void }) {
  const [checkIn, setIn] = useState(record ? clock(record.checkInAt) : "09:00");
  const [checkOut, setOut] = useState(record?.checkOutAt ? clock(record.checkOutAt) : "");
  const place = useSettings().data?.workPlace;
  const [picked, setMode] = useState<WorkMode | null>(record?.mode ?? null);
  const mode = picked ?? defaultMode(place ?? "wfh");
  const [note, setNote] = useState("");
  const send = useSend((input: CorrectionInput) => api.put("/attendance", input), ["attendance"], "Absensi diperbaiki");
  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        send.mutate({ userId: person.id, date, checkIn, checkOut: checkOut || null, mode, note }, { onSuccess: close });
      }}
    >
      <DialogHeader>
        <DialogTitle>Perbaiki absensi {person.name}</DialogTitle>
        <DialogDescription>{longDate(date)}. Orangnya akan diberi tahu beserta alasannya.</DialogDescription>
      </DialogHeader>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Jam masuk">{(id) => <Input id={id} type="time" required value={checkIn} onChange={(e) => setIn(e.target.value)} />}</Field>
        <Field label="Jam pulang" hint="Kosongkan kalau belum pulang.">
          {(id) => <Input id={id} type="time" value={checkOut} onChange={(e) => setOut(e.target.value)} />}
        </Field>
      </div>
      {(place === "campuran" || mode !== defaultMode(place ?? "wfh")) && (
        <Segmented label="Tempat kerja" value={mode} onChange={setMode} options={WORK_MODES.map((m) => ({ value: m, label: MODE_LABEL[m] }))} />
      )}
      <Field label="Alasan perbaikan">
        {(id) => <Input id={id} required maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Misalnya: lupa absen pulang" />}
      </Field>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={close}>
          Batal
        </Button>
        <Button type="submit" disabled={!note.trim() || send.isPending}>
          Simpan perbaikan
        </Button>
      </DialogFooter>
    </form>
  );
}
