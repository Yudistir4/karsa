import type { Leave, LeaveInput } from "@karsa/shared";
import { cn } from "cn";
import { CalendarDays, Check, X } from "lucide-react";
import { useState } from "react";
import { EmptyState, LoadError, Skeleton, UserAvatar } from "@/components/common";
import { Field, Segmented } from "@/components/form";
import { DatePicker } from "@/components/pickers";
import { Button } from "@/components/ui/button";
import { DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api";
import { dateRange, mediumDate, today } from "@/lib/format";
import { can, useLeaves, useLeaveTypes, useMe, usePersonName, useSend } from "@/lib/queries";

const LEAVE_STATUS: Record<Leave["status"], [string, string]> = {
  pending: ["Menunggu", "bg-warn/14 text-warn"],
  approved: ["Disetujui", "bg-ok/12 text-ok"],
  rejected: ["Ditolak", "bg-destructive/12 text-destructive"],
};

export function Leaves() {
  const me = useMe();
  const admin = can(me, "leaves.decide");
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
                  {l.typeName.toLowerCase()} · {dateRange(l.startDate, l.endDate)}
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

export function LeaveForm({ close }: { close: () => void }) {
  const me = useMe();
  const { data: types = [] } = useLeaveTypes();
  const [picked, setType] = useState<string | null>(null);
  const choices = types.filter((t) => t.active);
  const leaveTypeId = picked ?? choices[0]?.id ?? "";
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
        send.mutate({ leaveTypeId, startDate, endDate, reason }, { onSuccess: close });
      }}
    >
      <DialogHeader>
        <DialogTitle>Ajukan izin</DialogTitle>
        <DialogDescription>
          {me.role === "owner" ? "Pengajuan pemilik langsung disetujui." : "Admin akan menerima kabar dan memutuskannya."}
        </DialogDescription>
      </DialogHeader>
      <Segmented label="Jenis" value={leaveTypeId} onChange={setType} options={choices.map((t) => ({ value: t.id, label: t.name }))} />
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
