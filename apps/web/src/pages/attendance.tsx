import {
  addDays,
  formatDuration,
  LEAVE_TYPES,
  WORK_MODES,
  type Attendance,
  type CorrectionInput,
  type DayStatus,
  type Leave,
  type LeaveInput,
  type LeaveType,
  type Person,
  type WorkMode,
} from "@karsa/shared";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { cn } from "cn";
import { CalendarDays, Check, ChevronLeft, ChevronRight, Download, Pencil, Plus, X } from "lucide-react";
import { useState, type ReactNode } from "react";
import { MonthNav } from "@/components/calendar-layout";
import { CheckInCard } from "@/components/check-in";
import { EmptyState, LoadError, Skeleton, StatusBadge, UserAvatar } from "@/components/common";
import { Field, Segmented } from "@/components/form";
import { DatePicker } from "@/components/pickers";
import { PageHeader } from "@/components/shell";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api";
import { clock, dateRange, longDate, mediumDate, MODE_LABEL, monthName, STATUS_LABEL, today } from "@/lib/format";
import { isAdmin, useAttendanceMonth, useLeaves, useMe, usePersonName, useSend, useTeamDay, useTeamRecap } from "@/lib/queries";
import { ATTENDANCE_TABS, type AttendanceTab } from "@/lib/tabs";

const TAB_LABEL: Record<AttendanceTab, string> = { saya: "Saya", tim: "Tim", rekap: "Rekap", pengajuan: "Izin & cuti" };

interface Correcting {
  person: Pick<Person, "id" | "name">;
  date: string;
  record: Attendance | null;
}

export function AttendancePage() {
  const me = useMe();
  const admin = isAdmin(me);
  const navigate = useNavigate();
  const search = useSearch({ from: "/app/absensi" });
  const tabs = ATTENDANCE_TABS.filter((t) => admin || t === "saya" || t === "pengajuan");
  const tab = search.tab && tabs.includes(search.tab) ? search.tab : "saya";
  const pending = useLeaves().data?.filter((l) => l.status === "pending" && l.userId !== me.id).length ?? 0;
  const [correcting, setCorrecting] = useState<Correcting | null>(null);
  const [asking, setAsking] = useState(false);
  return (
    <>
      <PageHeader title="Absensi">
        {me.tracked && (
          <Button variant="outline" size="sm" onClick={() => setAsking(true)}>
            <Plus /> Ajukan izin
          </Button>
        )}
      </PageHeader>
      <div className="flex shrink-0 overflow-x-auto border-b px-2 py-1.5 sm:px-3">
        <Segmented
          label="Bagian absensi"
          value={tab}
          onChange={(t) => void navigate({ to: "/absensi", search: t === "saya" ? {} : { tab: t } })}
          options={tabs.map((t) => ({
            value: t,
            label: (
              <>
                {TAB_LABEL[t]}
                {t === "pengajuan" && admin && pending > 0 && (
                  <span className="bg-warn/20 text-warn rounded-full px-1.5 text-[11px] font-semibold">{pending}</span>
                )}
              </>
            ),
          }))}
        />
      </div>
      <div className="thin-scroll flex-1 overflow-y-auto">
        {tab === "saya" && <Mine />}
        {tab === "tim" && <TeamToday onCorrect={setCorrecting} />}
        {tab === "rekap" && <Recap onCorrect={setCorrecting} />}
        {tab === "pengajuan" && <Leaves />}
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

function MonthView({ person, onCorrect, initialMonth }: { person?: Person; onCorrect?: (c: Correcting) => void; initialMonth?: string }) {
  const thisMonth = today().slice(0, 7);
  const [month, setMonth] = useState(initialMonth ?? thisMonth);
  const { data, error, refetch } = useAttendanceMonth(month, person?.id);
  if (error) return <LoadError error={error} retry={() => void refetch()} />;
  if (!data) return <Skeleton className="h-96 rounded-xl" />;
  const { recap } = data;
  // Hari yang belum tiba tidak perlu memenuhi daftar, kecuali sudah ada izin atau libur bernama.
  const days = data.days.filter((d) => d.date <= today() || ["izin", "sakit", "cuti"].includes(d.status) || d.holiday).reverse();
  const facts: [string, ReactNode][] = [
    ["Hadir", recap.hadir],
    ["Terlambat", recap.terlambat ? `${recap.terlambat}× · ${formatDuration(recap.lateMinutes)}` : 0],
    ["Izin/sakit/cuti", recap.izin + recap.sakit + recap.cuti],
    ["Tanpa kabar", recap.alpa],
    ["Jam kerja", formatDuration(recap.workedMinutes)],
    ["Lupa pulang", recap.noCheckout],
  ];
  return (
    <section aria-label={`Absensi ${monthName(month)}`} className="min-w-0 rounded-xl border">
      <div className="flex items-center justify-center border-b p-1.5 sm:justify-start">
        <MonthNav month={month} onChange={setMonth} />
      </div>
      <dl className="grid grid-cols-3 gap-x-3 gap-y-3 border-b p-4 sm:grid-cols-6">
        {facts.map(([name, value]) => (
          <div key={name}>
            <dt className="text-muted-foreground text-xs">{name}</dt>
            <dd className="text-[13px] font-semibold tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      <ul>
        {days.map((d) => (
          <li key={d.date} className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-0.5 border-b px-4 py-2 text-[13px] last:border-b-0">
            <span className={cn("w-24 shrink-0", d.status === "libur" && "text-muted-foreground")}>{mediumDate(d.date)}</span>
            <StatusBadge status={d.status} />
            <span className="text-muted-foreground min-w-0 flex-1 truncate text-xs">
              {d.holiday ?? (d.record && [MODE_LABEL[d.record.mode], d.record.note].filter(Boolean).join(" · "))}
            </span>
            {d.record && (
              <span className="tabular-nums">
                {clock(d.record.checkInAt)}–{d.record.checkOutAt ? clock(d.record.checkOutAt) : "?"}
              </span>
            )}
            {onCorrect && person && d.date <= today() && (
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
        {!days.length && <li className="text-muted-foreground px-4 py-8 text-center text-[13px]">Belum ada catatan di bulan ini.</li>}
      </ul>
    </section>
  );
}

function TeamToday({ onCorrect }: { onCorrect: (c: Correcting) => void }) {
  const now = today();
  const [date, setDate] = useState(now);
  const { data, error, refetch } = useTeamDay(date);
  const counts = new Map<DayStatus, number>();
  for (const r of data?.rows ?? []) counts.set(r.status, (counts.get(r.status) ?? 0) + 1);
  return (
    <>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b px-3 py-2">
        <div className="flex items-center gap-1">
          <Button variant="ghost" size="icon-sm" aria-label="Hari sebelumnya" onClick={() => setDate(addDays(date, -1))}>
            <ChevronLeft />
          </Button>
          <DatePicker value={date} max={now} clearable={false} onChange={(d) => d && setDate(d)}>
            <Button variant="ghost" size="sm" className="font-medium">
              <CalendarDays /> {date === now ? "Hari ini" : mediumDate(date)}
            </Button>
          </DatePicker>
          <Button variant="ghost" size="icon-sm" aria-label="Hari berikutnya" disabled={date >= now} onClick={() => setDate(addDays(date, 1))}>
            <ChevronRight />
          </Button>
        </div>
        <p className="text-muted-foreground text-xs">
          {[...counts].map(([status, n]) => `${STATUS_LABEL[status]} ${n}`).join(" · ")}
        </p>
      </div>
      {error && <LoadError error={error} retry={() => void refetch()} />}
      {!data && !error && <Skeleton className="m-4 h-60" />}
      {data?.rows.length === 0 && <EmptyState title="Belum ada anggota yang ikut absensi" />}
      <ul>
        {data?.rows.map(({ person, status, record }) => (
          <li key={person.id} className="flex items-center gap-3 border-b px-4 py-2.5 text-[13px]">
            <UserAvatar id={person.id} name={person.name} className="size-8 text-xs" />
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium">{person.name}</span>
              <span className="text-muted-foreground block truncate text-xs">
                {record
                  ? [
                      MODE_LABEL[record.mode],
                      record.distanceM !== null && `${record.distanceM} m dari kantor`,
                      record.lateMinutes > 0 && `terlambat ${formatDuration(record.lateMinutes)}`,
                      record.corrected && "diperbaiki admin",
                      record.note,
                    ]
                      .filter(Boolean)
                      .join(" · ")
                  : "Belum ada catatan"}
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
            <Button variant="ghost" size="icon-sm" aria-label={`Perbaiki absensi ${person.name}`} onClick={() => onCorrect({ person, date, record })}>
              <Pencil />
            </Button>
          </li>
        ))}
      </ul>
    </>
  );
}

function Recap({ onCorrect }: { onCorrect: (c: Correcting) => void }) {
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
      {error && <LoadError error={error} retry={() => void refetch()} />}
      {!data && !error && <Skeleton className="m-4 h-60" />}
      {data && (
        <div className="thin-scroll overflow-x-auto">
          <table className="w-full min-w-3xl text-[13px]">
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
                      <span className="max-w-36 truncate sm:max-w-none">{person.name}</span>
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

const LEAVE_STATUS: Record<Leave["status"], [string, string]> = {
  pending: ["Menunggu", "bg-warn/14 text-warn"],
  approved: ["Disetujui", "bg-ok/12 text-ok"],
  rejected: ["Ditolak", "bg-destructive/12 text-destructive"],
};

function Leaves() {
  const me = useMe();
  const admin = isAdmin(me);
  const { data, error, refetch } = useLeaves();
  const nameOf = usePersonName();
  const decide = useSend(
    ({ id, approve }: { id: string; approve: boolean }) => api.post(`/leaves/${id}/decide`, { approve }),
    ["leaves", "attendance"],
  );
  const cancel = useSend((id: string) => api.delete(`/leaves/${id}`), ["leaves", "attendance"], "Pengajuan dibatalkan");
  if (error) return <LoadError error={error} retry={() => void refetch()} />;
  if (!data) return <Skeleton className="m-4 h-40" />;
  if (!data.length) return <EmptyState title="Belum ada pengajuan">Izin, sakit, dan cuti yang diajukan akan muncul di sini.</EmptyState>;
  return (
    <ul>
      {data.map((l) => {
        const [text, style] = LEAVE_STATUS[l.status];
        const waiting = l.status === "pending";
        return (
          <li key={l.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b px-4 py-3 text-[13px]">
            <UserAvatar id={l.userId} name={nameOf(l.userId)} className="size-8 text-xs" />
            <div className="min-w-40 flex-1">
              <p>
                <span className="font-medium">{nameOf(l.userId)}</span>{" "}
                <span className="text-muted-foreground">
                  {STATUS_LABEL[l.type].toLowerCase()} · {dateRange(l.startDate, l.endDate)}
                </span>
              </p>
              <p className="text-muted-foreground mt-0.5 text-xs break-words">{l.reason}</p>
            </div>
            <span className={cn("rounded-md px-2 py-0.5 text-xs font-medium", style)}>{text}</span>
            {waiting && admin && (l.userId !== me.id || me.role === "owner") && (
              <span className="flex gap-1.5">
                <Button size="sm" disabled={decide.isPending} onClick={() => decide.mutate({ id: l.id, approve: true })}>
                  <Check /> Setujui
                </Button>
                <Button size="sm" variant="outline" disabled={decide.isPending} onClick={() => decide.mutate({ id: l.id, approve: false })}>
                  <X /> Tolak
                </Button>
              </span>
            )}
            {((waiting && l.userId === me.id) || (admin && l.status === "approved")) && (
              <Button size="sm" variant="ghost" disabled={cancel.isPending} onClick={() => cancel.mutate(l.id)}>
                Batalkan
              </Button>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function DateButton({ id, value, onChange, min, max }: { id: string; value: string; onChange: (date: string) => void; min?: string; max?: string }) {
  return (
    <DatePicker value={value} clearable={false} onChange={(d) => d && onChange(d)} {...(min ? { min } : {})} {...(max ? { max } : {})}>
      <Button id={id} type="button" variant="outline" className="justify-start font-normal">
        <CalendarDays /> {mediumDate(value)}
      </Button>
    </DatePicker>
  );
}

function LeaveForm({ close }: { close: () => void }) {
  const me = useMe();
  const [type, setType] = useState<LeaveType>("izin");
  const [startDate, setStart] = useState(today());
  const [endDate, setEnd] = useState(today());
  const [reason, setReason] = useState("");
  const send = useSend(
    (input: LeaveInput) => api.post("/leaves", input),
    ["leaves", "attendance"],
    me.role === "owner" ? "Tercatat" : "Pengajuan dikirim ke admin",
  );
  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        send.mutate({ type, startDate, endDate, reason }, { onSuccess: close });
      }}
    >
      <DialogHeader>
        <DialogTitle>Ajukan izin</DialogTitle>
        <DialogDescription>
          {me.role === "owner" ? "Pengajuan pemilik langsung disetujui." : "Admin akan menerima kabar dan memutuskannya."}
        </DialogDescription>
      </DialogHeader>
      <Segmented label="Jenis" value={type} onChange={setType} options={LEAVE_TYPES.map((t) => ({ value: t, label: STATUS_LABEL[t] }))} />
      <div className="grid grid-cols-2 gap-3">
        <Field label="Mulai">
          {(id) => (
            <DateButton
              id={id}
              value={startDate}
              onChange={(d) => {
                setStart(d);
                if (d > endDate) setEnd(d);
              }}
            />
          )}
        </Field>
        <Field label="Sampai">{(id) => <DateButton id={id} value={endDate} min={startDate} onChange={setEnd} />}</Field>
      </div>
      <Field label="Alasan">
        {(id) => <Textarea id={id} required rows={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />}
      </Field>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={close}>
          Batal
        </Button>
        <Button type="submit" disabled={!reason.trim() || send.isPending}>
          Kirim
        </Button>
      </DialogFooter>
    </form>
  );
}

function CorrectionForm({ person, date, record, close }: Correcting & { close: () => void }) {
  const [checkIn, setIn] = useState(record ? clock(record.checkInAt) : "09:00");
  const [checkOut, setOut] = useState(record?.checkOutAt ? clock(record.checkOutAt) : "");
  const [mode, setMode] = useState<WorkMode>(record?.mode ?? "kantor");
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
      <Segmented label="Tempat kerja" value={mode} onChange={setMode} options={WORK_MODES.map((m) => ({ value: m, label: MODE_LABEL[m] }))} />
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
