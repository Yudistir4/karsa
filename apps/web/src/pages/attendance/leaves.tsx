import { addDays, isWorkday, type Attachment, type Leave, type LeaveBalance, type LeaveInput } from "@karsa/shared";
import { useNavigate } from "@tanstack/react-router";
import { cn } from "cn";
import { CalendarDays, Check, X } from "lucide-react";
import { useState } from "react";
import { Attachments } from "@/components/attachments";
import { EmptyState, LoadError, Skeleton, UserAvatar } from "@/components/common";
import { Field, Segmented } from "@/components/form";
import { DatePicker } from "@/components/pickers";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api";
import { dateRange, mediumDate, today } from "@/lib/format";
import {
  can,
  useHolidays,
  useLeaveBalances,
  useLeaves,
  useLeaveTypes,
  useMe,
  usePersonName,
  useSend,
  useSettings,
  useTeamBalances,
} from "@/lib/queries";

/** Semua yang ikut berubah kalau sebuah pengajuan berubah. */
const LEAVE_KEYS = ["leaves", "leave-balances", "away", "attendance"];

const LEAVE_STATUS: Record<Leave["status"], [string, string]> = {
  pending: ["Menunggu", "bg-warn/14 text-warn"],
  approved: ["Disetujui", "bg-ok/12 text-ok"],
  rejected: ["Ditolak", "bg-destructive/12 text-destructive"],
};

const yearOf = (date: string) => Number(date.slice(0, 4));
/** Biasanya satu tahun, dua kalau izinnya melewati tahun baru. */
const yearsOf = (start: string, end: string) => [...new Set([yearOf(start), yearOf(end)])];
/** Sisa yang masih bisa diajukan, jadi yang menunggu sudah dikurangkan. null = tidak dibatasi. */
const leftOf = (b: LeaveBalance) => (b.quota === null ? null : Math.max(0, b.quota - b.used - b.pending));

export function Leaves() {
  const me = useMe();
  const decides = can(me, "leaves.decide");
  const nameOf = usePersonName();
  const { data, error, refetch } = useLeaves();
  const [picked, setFilter] = useState<"pending" | "all" | null>(null);
  const [rejecting, setRejecting] = useState<Leave | null>(null);
  const [cancelling, setCancelling] = useState<Leave | null>(null);
  const cancel = useSend((id: string) => api.delete(`/leaves/${id}`), LEAVE_KEYS, "Izin dibatalkan");

  const waiting = data?.filter((l) => l.status === "pending") ?? [];
  // Selama masih ada yang menunggu, itu dulu yang perlu dilihat.
  const filter = picked ?? (waiting.length ? "pending" : "all");
  const shown = decides && filter === "pending" ? waiting : data;
  return (
    <>
      {me.tracked && <MyBalances />}
      {decides && data && (
        <div className="flex border-b px-3 py-2">
          <Segmented
            label="Saring pengajuan"
            value={filter}
            onChange={setFilter}
            options={[
              { value: "pending", label: `Menunggu (${waiting.length})` },
              { value: "all", label: "Semua" },
            ]}
          />
        </div>
      )}
      {error && !data && <LoadError error={error} retry={() => void refetch()} />}
      {!data && !error && <Skeleton className="m-4 h-40" />}
      {data && !shown?.length && (
        <EmptyState title={data.length ? "Tidak ada yang menunggu" : "Belum ada pengajuan"}>
          {data.length ? "Semua pengajuan sudah diputuskan." : "Izin, sakit, dan cuti yang diajukan akan muncul di sini."}
        </EmptyState>
      )}
      <ul>
        {shown?.map((l) => <LeaveItem key={l.id} leave={l} onReject={() => setRejecting(l)} onCancel={() => setCancelling(l)} />)}
      </ul>

      <Dialog open={rejecting !== null} onOpenChange={(open) => !open && setRejecting(null)}>
        <DialogContent className="sm:max-w-md">
          {rejecting && <RejectForm leave={rejecting} close={() => setRejecting(null)} />}
        </DialogContent>
      </Dialog>
      <AlertDialog open={cancelling !== null} onOpenChange={(open) => !open && setCancelling(null)}>
        <AlertDialogContent>
          {cancelling && (
            <>
              <AlertDialogHeader>
                <AlertDialogTitle>Batalkan izin ini?</AlertDialogTitle>
                <AlertDialogDescription>
                  {cancelling.typeName} {dateRange(cancelling.startDate, cancelling.endDate)} akan dihapus dari daftar beserta buktinya.
                  {cancelling.userId !== me.id && ` ${nameOf(cancelling.userId)} akan diberi tahu.`}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Tidak jadi</AlertDialogCancel>
                <AlertDialogAction variant="destructive" onClick={() => cancel.mutate(cancelling.id)}>
                  Batalkan izin
                </AlertDialogAction>
              </AlertDialogFooter>
            </>
          )}
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function MyBalances() {
  const year = yearOf(today());
  const { data, error, refetch } = useLeaveBalances(year);
  if (error && !data) return <LoadError error={error} retry={() => void refetch()} />;
  if (!data) return <Skeleton className="m-4 h-9" />;
  return (
    <section aria-label={`Jatahmu tahun ${year}`} className="border-b px-4 py-3">
      <dl className="flex flex-wrap gap-x-8 gap-y-2">
        {data.map((b) => {
          const left = leftOf(b);
          return (
            <div key={b.leaveTypeId}>
              <dt className="text-muted-foreground text-xs">
                {b.name} {year}
              </dt>
              <dd className="text-[13px] tabular-nums">
                {left !== null ? `${left} dari ${b.quota} hari tersisa` : b.used ? `${b.used} hari terpakai` : "Belum terpakai"}
                {b.pending > 0 && <span className="text-muted-foreground"> · {b.pending} hari menunggu</span>}
              </dd>
            </div>
          );
        })}
      </dl>
    </section>
  );
}

function LeaveItem({ leave: l, onReject, onCancel }: { leave: Leave; onReject: () => void; onCancel: () => void }) {
  const me = useMe();
  const nameOf = usePersonName();
  const { data: types } = useLeaveTypes();
  const approve = useSend(() => api.post(`/leaves/${l.id}/decide`, { approve: true }), LEAVE_KEYS, "Izin disetujui");
  const decides = can(me, "leaves.decide");
  const mine = l.userId === me.id;
  const waiting = l.status === "pending";
  const rejected = l.status === "rejected";
  const canDecide = waiting && decides && (!mine || me.role === "owner");
  // Untuk izinnya sendiri, yang berhak memutuskan pun mengikuti aturan pemohon biasa. Kecuali pemilik.
  const canCancel = !rejected && ((decides && (!mine || me.role === "owner")) || waiting || l.startDate > today());
  const lacksProof = !rejected && !l.attachments.length && types?.find((t) => t.id === l.leaveTypeId)?.needsProof === true;
  const canDeleteProof = (file: Attachment) => {
    if (decides && (!mine || me.role === "owner")) return true;
    return waiting && file.userId === me.id;
  };
  const [status, style] = LEAVE_STATUS[l.status];
  return (
    <li className="flex items-start gap-3 border-b px-4 py-3 text-[13px]">
      <UserAvatar id={l.userId} name={nameOf(l.userId)} className="size-8 text-xs" />
      <div className="min-w-0 flex-1 space-y-1">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="font-medium">{nameOf(l.userId)}</span>
          <span className={cn("rounded-md px-2 py-0.5 text-xs font-medium", style)}>{status}</span>
          {lacksProof && <span className="text-warn text-xs">Belum ada bukti</span>}
        </p>
        <p>
          {l.typeName} · {dateRange(l.startDate, l.endDate)} · {l.days} hari kerja
        </p>
        <p className="text-muted-foreground text-xs break-words">{l.reason}</p>
        {l.decisionNote && (
          <p className="text-xs break-words">
            <span className="text-muted-foreground">Catatan {nameOf(l.decidedBy)}:</span> {l.decisionNote}
          </p>
        )}
        {waiting &&
          decides &&
          !mine &&
          yearsOf(l.startDate, l.endDate).map((year) => <RequesterQuota key={year} leave={l} year={year} />)}
        {/* Bukti yang dikirim lewat jalur lain boleh dilampirkan oleh yang memutuskan. */}
        <Attachments target={{ leaveId: l.id }} files={l.attachments} canAdd={mine ? !rejected : lacksProof} canDelete={canDeleteProof} />
        {(canDecide || canCancel) && (
          <div className="flex flex-wrap gap-1.5 pt-1">
            {canDecide && (
              <>
                <Button size="sm" disabled={approve.isPending} onClick={() => approve.mutate(undefined)}>
                  <Check /> Setujui
                </Button>
                <Button size="sm" variant="outline" disabled={approve.isPending} onClick={onReject}>
                  <X /> Tolak
                </Button>
              </>
            )}
            {canCancel && (
              <Button size="sm" variant="ghost" className={cn("text-muted-foreground", !canDecide && "-ml-3")} onClick={onCancel}>
                Batalkan
              </Button>
            )}
          </div>
        )}
      </div>
    </li>
  );
}

function RequesterQuota({ leave, year }: { leave: Leave; year: number }) {
  const { data } = useTeamBalances(year);
  // Data tahun lain masih ditampilkan sebentar selagi yang baru dimuat.
  const row = data?.year === year ? data.rows.find((r) => r.person.id === leave.userId) : undefined;
  const balance = row?.balances.find((b) => b.leaveTypeId === leave.leaveTypeId);
  if (!balance || balance.quota === null) return null;
  return (
    <p className="text-muted-foreground text-xs tabular-nums">
      Sisa jatah {year}: {Math.max(0, balance.quota - balance.used)} dari {balance.quota} hari, belum dikurangi yang masih menunggu
    </p>
  );
}

function RejectForm({ leave, close }: { leave: Leave; close: () => void }) {
  const nameOf = usePersonName();
  const [note, setNote] = useState("");
  const reject = useSend(() => api.post(`/leaves/${leave.id}/decide`, { approve: false, note }), LEAVE_KEYS, "Pengajuan ditolak");
  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        reject.mutate(undefined, { onSuccess: close });
      }}
    >
      <DialogHeader>
        <DialogTitle>Tolak pengajuan {nameOf(leave.userId)}?</DialogTitle>
        <DialogDescription>
          {leave.typeName} · {dateRange(leave.startDate, leave.endDate)}
        </DialogDescription>
      </DialogHeader>
      <Field label="Catatan" hint="Boleh kosong. Kalau diisi, pemohon akan membacanya.">
        {(id) => <Textarea id={id} rows={3} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />}
      </Field>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={close}>
          Batal
        </Button>
        <Button type="submit" variant="destructive" disabled={reject.isPending}>
          Tolak
        </Button>
      </DialogFooter>
    </form>
  );
}

interface DateButtonProps {
  id: string;
  value: string;
  onChange: (date: string) => void;
  min: string;
  max?: string;
}
function DateButton({ id, value, onChange, min, max }: DateButtonProps) {
  return (
    <DatePicker value={value} clearable={false} min={min} max={max ?? null} onChange={(d) => d && onChange(d)}>
      <Button id={id} type="button" variant="outline" className="justify-start font-normal">
        <CalendarDays /> {mediumDate(value)}
      </Button>
    </DatePicker>
  );
}

/** Hitungan hari kerja yang sama dengan server, supaya angkanya sudah terlihat sebelum dikirim. null = bahannya belum dimuat. */
function useWorkdays(): ((start: string, end: string) => number) | null {
  const { data: settings } = useSettings();
  const { data: holidays } = useHolidays();
  if (!settings || !holidays) return null;
  const closed = new Set(holidays.map((h) => h.date));
  return (start, end) => {
    let n = 0;
    for (let day = start; day <= end; day = addDays(day, 1)) if (isWorkday(day, settings) && !closed.has(day)) n++;
    return n;
  };
}

export function LeaveForm({ close }: { close: () => void }) {
  const me = useMe();
  const owner = me.role === "owner";
  const navigate = useNavigate();
  const { data: types, error, refetch } = useLeaveTypes();
  const [picked, setType] = useState<string | null>(null);
  const [startDate, setStart] = useState(today());
  const [endDate, setEnd] = useState(today());
  const [reason, setReason] = useState("");
  const choices = types?.filter((t) => t.active) ?? [];
  const type = choices.find((t) => t.id === picked) ?? choices[0];

  const workdays = useWorkdays();
  const days = workdays?.(startDate, endDate);
  const balances = [...(useLeaveBalances(yearOf(startDate)).data ?? []), ...(useLeaveBalances(yearOf(endDate)).data ?? [])];
  const quotas = yearsOf(startDate, endDate).flatMap((year) => {
    const balance = balances.find((b) => b.year === year && b.leaveTypeId === type?.id);
    const left = balance ? leftOf(balance) : null;
    if (left === null || !workdays) return [];
    const [first, last] = [`${year}-01-01`, `${year}-12-31`];
    const needed = workdays(startDate > first ? startDate : first, endDate < last ? endDate : last);
    return [{ year, left, over: needed > left }];
  });
  const blocked = days === 0 || quotas.some((q) => q.over);

  const sent = owner ? "Izin tercatat" : "Pengajuan dikirim ke admin";
  const send = useSend(
    (input: LeaveInput) => api.post("/leaves", input),
    LEAVE_KEYS,
    type?.needsProof ? `${sent}. Lampirkan buktinya di daftar Izin & cuti.` : sent,
  );
  if (error && !types) return <LoadError error={error} retry={() => void refetch()} />;
  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!type) return;
        send.mutate(
          { leaveTypeId: type.id, startDate, endDate, reason },
          {
            onSuccess: () => {
              close();
              if (type.needsProof) void navigate({ to: "/absensi", search: { tab: "pengajuan" } });
            },
          },
        );
      }}
    >
      <DialogHeader>
        <DialogTitle>Ajukan izin</DialogTitle>
        <DialogDescription>
          {owner ? "Pengajuan pemilik langsung disetujui." : "Admin akan menerima kabar dan memutuskannya."}
        </DialogDescription>
      </DialogHeader>
      <Field
        label="Jenis"
        hint={type?.needsProof && "Jenis ini perlu bukti, misalnya surat dokter. Lampirkan setelah pengajuannya terkirim."}
      >
        {(id) => (
          <Select value={type?.id ?? ""} onValueChange={setType} disabled={!type}>
            <SelectTrigger id={id} className="w-full">
              <SelectValue placeholder="Memuat…" />
            </SelectTrigger>
            <SelectContent>
              {choices.map((t) => (
                <SelectItem key={t.id} value={t.id}>
                  {t.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Mulai">
          {(id) => (
            <DateButton
              id={id}
              value={startDate}
              min={addDays(today(), -30)}
              onChange={(d) => {
                setStart(d);
                if (d > endDate || endDate > addDays(d, 92)) setEnd(d);
              }}
            />
          )}
        </Field>
        <Field label="Sampai">
          {(id) => <DateButton id={id} value={endDate} min={startDate} max={addDays(startDate, 92)} onChange={setEnd} />}
        </Field>
      </div>
      <div className="text-muted-foreground grid min-h-4 gap-1 text-xs tabular-nums" aria-live="polite">
        {days === 0 && <p className="text-destructive">Semua tanggal itu hari libur, jadi tidak perlu izin.</p>}
        {days !== undefined && days > 0 && <p>{days} hari kerja. Akhir pekan dan hari libur tidak dihitung.</p>}
        {quotas.map((q) => (
          <p key={q.year} className={cn(q.over && "text-destructive")}>
            Sisa jatah {q.year}: {q.left} hari{q.over && ", tidak cukup untuk tanggal ini"}
          </p>
        ))}
      </div>
      <Field label="Alasan">
        {(id) => <Textarea id={id} required rows={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />}
      </Field>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={close}>
          Batal
        </Button>
        <Button type="submit" disabled={!type || !reason.trim() || blocked || send.isPending}>
          Kirim
        </Button>
      </DialogFooter>
    </form>
  );
}
