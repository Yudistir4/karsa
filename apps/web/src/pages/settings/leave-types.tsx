import { LEAVE_TYPES, type LeaveBalance, type LeaveKind, type LeaveQuotaInput, type LeaveType, type Person } from "@karsa/shared";
import { Pencil, Plus } from "lucide-react";
import { useState } from "react";
import { LoadError, Skeleton, UserAvatar } from "@/components/common";
import { useConfirm } from "@/components/confirm";
import { Field, Section } from "@/components/form";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { api } from "@/lib/api";
import { STATUS_LABEL, today } from "@/lib/format";
import { can, useLeaveTypes, useMe, useSend, useTeamBalances } from "@/lib/queries";

/** Nama jenisnya ikut tampil di daftar pengajuan. */
const TYPE_KEYS = ["leave-types", "leave-balances", "leaves"];

export function LeaveTypes() {
  const me = useMe();
  const { data, error, refetch } = useLeaveTypes();
  const [editing, setEditing] = useState<LeaveKind | "new" | null>(null);
  const toggle = useSend(({ id, active }: { id: string; active: boolean }) => api.patch(`/leave-types/${id}`, { active }), TYPE_KEYS, undefined, (client, { id, active }) =>
    client.setQueryData<LeaveKind[]>(["leave-types"], (old) => old?.map((t) => (t.id === id ? { ...t, active } : t))),
  );
  return (
    <>
      <Section
        title="Jenis izin"
        description="Pilihan yang muncul saat orang mengajukan izin. Yang dimatikan tidak bisa dipilih lagi, tapi riwayatnya tetap ada."
      >
        {error && !data && <LoadError error={error} retry={() => void refetch()} />}
        {!data && !error && <Skeleton className="h-32 rounded-lg" />}
        {data && (
          <ul className="divide-y rounded-lg border">
            {data.map((t) => (
              <li key={t.id} className="flex items-center gap-3 px-3 py-2 text-[0.8125rem]">
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{t.name}</span>
                  <span className="text-muted-foreground block text-xs">
                    {[
                      `Dihitung sebagai ${STATUS_LABEL[t.kind].toLowerCase()}`,
                      t.yearlyQuota === null ? "tanpa batas" : `${t.yearlyQuota} hari setahun`,
                      t.needsProof && "perlu bukti",
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </span>
                <Switch
                  aria-label={`${t.name} bisa dipilih`}
                  checked={t.active}
                  onCheckedChange={(active) => toggle.mutate({ id: t.id, active })}
                />
                <Button variant="ghost" size="icon-sm" aria-label={`Ubah ${t.name}`} onClick={() => setEditing(t)}>
                  <Pencil />
                </Button>
              </li>
            ))}
          </ul>
        )}
        <Button variant="outline" className="justify-self-start" onClick={() => setEditing("new")}>
          <Plus /> Tambah jenis
        </Button>
      </Section>
      <Section
        title="Jatah per orang"
        description="Untuk orang yang jatahnya berbeda, misalnya baru bergabung di tengah tahun. Kosongkan isiannya untuk kembali ke jatah umum."
      >
        <Quotas types={data ?? []} />
      </Section>
      <Dialog open={editing !== null} onOpenChange={(open) => !open && setEditing(null)}>
        <DialogContent className="sm:max-w-md">
          {editing && <TypeForm type={editing === "new" ? null : editing} close={() => setEditing(null)} />}
        </DialogContent>
      </Dialog>
    </>
  );
}

function TypeForm({ type, close }: { type: LeaveKind | null; close: () => void }) {
  const [name, setName] = useState(type?.name ?? "");
  const [kind, setKind] = useState<LeaveType>(type?.kind ?? "izin");
  const [quota, setQuota] = useState(type?.yearlyQuota?.toString() ?? "");
  const [needsProof, setProof] = useState(type?.needsProof ?? false);
  const save = useSend(
    () => {
      const input = { name, needsProof, yearlyQuota: quota ? Number(quota) : null };
      return type ? api.patch(`/leave-types/${type.id}`, input) : api.post("/leave-types", { ...input, kind });
    },
    TYPE_KEYS,
    "Jenis izin disimpan",
  );
  const remove = useSend(() => api.delete(`/leave-types/${type?.id}`), TYPE_KEYS, "Jenis izin dihapus");
  const confirm = useConfirm();
  const askRemove = async () => {
    if (await confirm({ title: `Hapus “${type?.name}”?`, description: "Jatah khusus per orang untuk jenis ini ikut terhapus.", action: "Hapus jenis izin", destructive: true }))
      remove.mutate(undefined, { onSuccess: close });
  };
  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate(undefined, { onSuccess: close });
      }}
    >
      <DialogHeader>
        <DialogTitle>{type ? "Ubah jenis izin" : "Tambah jenis izin"}</DialogTitle>
        <DialogDescription>Misalnya cuti melahirkan, cuti menikah, atau dinas luar.</DialogDescription>
      </DialogHeader>
      <Field label="Nama">
        {(id) => <Input id={id} required maxLength={40} value={name} onChange={(e) => setName(e.target.value)} />}
      </Field>
      <Field
        label="Dihitung sebagai"
        hint={
          type
            ? "Tidak bisa diganti, supaya rekap yang lama tetap benar."
            : "Menentukan masuk kolom mana di rekap. Tidak bisa diganti setelah disimpan."
        }
      >
        {(id) => (
          <Select value={kind} onValueChange={(v) => setKind(v as LeaveType)} disabled={type !== null}>
            <SelectTrigger id={id} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {LEAVE_TYPES.map((k) => (
                <SelectItem key={k} value={k}>
                  {STATUS_LABEL[k]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </Field>
      <Field label="Jatah setahun (hari kerja)" hint="Kosongkan kalau tidak dibatasi.">
        {(id) => (
          <Input
            id={id}
            type="number"
            min={0}
            max={366}
            value={quota}
            placeholder="Tanpa batas"
            onChange={(e) => setQuota(e.target.value)}
          />
        )}
      </Field>
      <Label className="text-[0.8125rem] font-normal">
        <Checkbox checked={needsProof} onCheckedChange={(on) => setProof(on === true)} /> Perlu bukti, misalnya surat dokter
      </Label>
      <DialogFooter>
        {type && (
          <Button
            type="button"
            variant="ghost"
            className="text-destructive sm:mr-auto"
            disabled={remove.isPending}
            onClick={() => void askRemove()}
          >
            Hapus
          </Button>
        )}
        <Button type="button" variant="outline" onClick={close}>
          Batal
        </Button>
        <Button type="submit" disabled={!name.trim() || save.isPending}>
          Simpan
        </Button>
      </DialogFooter>
    </form>
  );
}

function Quotas({ types }: { types: LeaveKind[] }) {
  const thisYear = Number(today().slice(0, 4));
  const [year, setYear] = useState(thisYear);
  const { data, error, refetch } = useTeamBalances(year);
  const rows = data?.rows ?? [];
  const columns = types.filter((t) => rows.some((r) => r.balances.some((b) => b.leaveTypeId === t.id && b.quota !== null)));
  return (
    <>
      <Select value={String(year)} onValueChange={(y) => setYear(Number(y))}>
        <SelectTrigger size="sm" aria-label="Tahun jatah">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {[thisYear - 1, thisYear, thisYear + 1].map((y) => (
            <SelectItem key={y} value={String(y)}>
              {y}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {error && !data && <LoadError error={error} retry={() => void refetch()} />}
      {!data && !error && <Skeleton className="h-40 rounded-lg" />}
      {data && !columns.length && (
        <p className="text-muted-foreground text-[0.8125rem]">
          {rows.length
            ? "Belum ada jenis izin yang punya jatah. Isi jatahnya di daftar di atas dulu."
            : "Belum ada anggota yang ikut absensi."}
        </p>
      )}
      {data && columns.length > 0 && (
        <div className="thin-scroll overflow-x-auto rounded-lg border">
          <table className="w-full text-[0.8125rem]">
            <thead className="text-muted-foreground text-xs">
              <tr className="[&>th]:h-9 [&>th]:border-b [&>th]:px-3 [&>th]:font-medium [&>th]:whitespace-nowrap">
                <th scope="col" className="bg-background sticky left-0 text-left">
                  Nama
                </th>
                {columns.map((t) => (
                  <th key={t.id} scope="col" className="text-left">
                    {t.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="[&>tr:not(:last-child)>*]:border-b">
              {rows.map(({ person, balances }) => (
                <tr key={person.id}>
                  <th scope="row" className="bg-background sticky left-0 px-3 py-2 text-left font-medium">
                    <span className="flex items-center gap-2">
                      <UserAvatar id={person.id} name={person.name} />
                      <span className="max-w-28 truncate sm:max-w-44">{person.active ? person.name : `${person.name} (nonaktif)`}</span>
                    </span>
                  </th>
                  {columns.map((t) => {
                    const balance = balances.find((b) => b.leaveTypeId === t.id);
                    return (
                      <td key={t.id} className="px-3 py-2">
                        {balance ? <QuotaCell person={person} balance={balance} general={t.yearlyQuota} /> : "–"}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

function QuotaCell({ person, balance: b, general }: { person: Person; balance: LeaveBalance; general: number | null }) {
  const save = useSend((input: LeaveQuotaInput) => api.put("/leave-quotas", input), ["leave-balances"], "Jatah disimpan");
  const shown = b.quota?.toString() ?? "";
  return (
    <span className="flex items-center gap-2 whitespace-nowrap tabular-nums">
      <Input
        key={`${b.year}-${shown}`}
        type="number"
        min={0}
        max={366}
        defaultValue={shown}
        placeholder="Bebas"
        aria-label={`Jatah ${b.name} ${person.name} tahun ${b.year}`}
        className="h-8 w-18 px-2"
        onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
        onBlur={(e) => {
          const input = e.target;
          if (!input.validity.valid || input.value === shown) {
            input.value = shown;
            return;
          }
          const days = input.value === "" ? null : Number(input.value);
          // Yang dikosongkan langsung menunjukkan jatah umumnya lagi.
          if (days === null) input.value = general?.toString() ?? "";
          save.mutate(
            { userId: person.id, leaveTypeId: b.leaveTypeId, year: b.year, days },
            { onError: () => (input.value = shown) },
          );
        }}
      />
      <span className="text-muted-foreground text-xs">
        {b.quota === null ? `${b.used} terpakai` : `sisa ${Math.max(0, b.quota - b.used - b.pending)}`}
        {b.pending > 0 && `, ${b.pending} menunggu`}
      </span>
    </span>
  );
}
