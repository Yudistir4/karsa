import type { InviteInput, Member, UpdateMemberInput } from "@karsa/shared";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { KeyRound, UserPlus, X } from "lucide-react";
import { useState } from "react";
import { LoadError, Skeleton, UserAvatar } from "@/components/common";
import { CopyField, Field } from "@/components/form";
import { PageHeader } from "@/components/shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { api } from "@/lib/api";
import { ago, ROLE_LABEL, shortDate } from "@/lib/format";
import { isAdmin, useInvites, useMe, useMembers, useProjects, useSend } from "@/lib/queries";

type InvitedRole = InviteInput["role"];
const ROLE_HINT: Record<InvitedRole, string> = {
  admin: "Mengatur anggota, absensi, dan semua proyek.",
  member: "Mengerjakan tugas dan absen.",
  client: "Hanya melihat proyek yang dipilih dan menulis komentar. Tidak melihat absensi, anggota lain, atau komentar internal.",
};

function access(m: Member, projectName: (id: string) => string) {
  if (m.allProjects) return "Semua proyek";
  if (!m.projectIds.length) return "Belum ada proyek";
  return m.projectIds.length <= 2 ? m.projectIds.map(projectName).join(", ") : `${m.projectIds.length} proyek`;
}

export function MembersPage() {
  const me = useMe();
  const admin = isAdmin(me);
  const { undang } = useSearch({ from: "/app/anggota" });
  const navigate = useNavigate();
  const { data: members, error, refetch } = useMembers();
  const { data: invites = [] } = useInvites(admin);
  const { data: projects = [] } = useProjects();
  const [editing, setEditing] = useState<Member | null>(null);
  const cancel = useSend((id: string) => api.delete(`/invites/${id}`), ["invites"], "Undangan dibatalkan");
  const projectName = (id: string) => projects.find((p) => p.id === id)?.name ?? "–";
  const canManage = (m: Member) => admin && m.role !== "owner" && m.id !== me.id && (me.role === "owner" || m.role !== "admin");
  const setInviting = (open: boolean) => void navigate({ to: "/anggota", search: open ? { undang: true } : {}, replace: true });

  return (
    <>
      <PageHeader title="Anggota">
        {admin && (
          <Button size="sm" onClick={() => setInviting(true)}>
            <UserPlus /> Undang
          </Button>
        )}
      </PageHeader>
      <div className="thin-scroll flex-1 overflow-y-auto">
        {error && <LoadError error={error} retry={() => void refetch()} />}
        {!members && !error && <Skeleton className="m-4 h-60" />}
        {members && (
          <table className="w-full text-[13px]">
            <thead className="text-muted-foreground bg-muted sticky top-0 z-10 text-xs">
              <tr className="[&>th]:h-9 [&>th]:border-b [&>th]:px-4 [&>th]:text-left [&>th]:font-medium">
                <th scope="col">Nama</th>
                <th scope="col">Peran</th>
                <th scope="col" className="hidden md:table-cell">
                  Akses
                </th>
                <th scope="col" className="hidden lg:table-cell">
                  Bergabung
                </th>
                {admin && (
                  <th scope="col">
                    <span className="sr-only">Tindakan</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {members.map((m) => (
                <tr key={m.id} className="[&>td]:border-b [&>td]:px-4 [&>td]:py-2.5">
                  <td>
                    <span className="flex items-center gap-2.5">
                      <UserAvatar id={m.id} name={m.name} className="size-8 text-xs" />
                      <span className="min-w-0">
                        <span className="block truncate font-medium">
                          {m.name}
                          {m.id === me.id && <span className="text-muted-foreground font-normal"> (kamu)</span>}
                        </span>
                        <span className="text-muted-foreground block truncate text-xs">{m.email}</span>
                      </span>
                    </span>
                  </td>
                  <td>
                    {m.active ? ROLE_LABEL[m.role] : <Badge variant="secondary">Nonaktif</Badge>}
                    {m.active && m.role !== "client" && !m.tracked && (
                      <span className="text-muted-foreground block text-xs">Tidak ikut absensi</span>
                    )}
                  </td>
                  <td className="text-muted-foreground hidden md:table-cell">{access(m, projectName)}</td>
                  <td className="text-muted-foreground hidden lg:table-cell">{shortDate(m.createdAt.slice(0, 10))}</td>
                  {admin && (
                    <td className="text-right">
                      {(canManage(m) || m.role !== "client") && (
                        <Button variant="ghost" size="sm" onClick={() => setEditing(m)}>
                          Atur
                        </Button>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {invites.length > 0 && (
          <section className="p-4">
            <h2 className="text-[13px] font-semibold">Undangan yang belum dipakai</h2>
            <ul className="mt-2 divide-y rounded-lg border">
              {invites.map((i) => (
                <li key={i.id} className="flex items-center gap-3 px-3 py-2 text-[13px]">
                  <span className="min-w-0 flex-1 truncate">
                    {i.email ?? "Siapa pun yang memegang link"} <span className="text-muted-foreground">· {ROLE_LABEL[i.role]}</span>
                  </span>
                  <span className="text-muted-foreground text-xs">s.d. {shortDate(i.expiresAt.slice(0, 10))}</span>
                  <Button variant="ghost" size="icon-xs" aria-label="Batalkan undangan" onClick={() => cancel.mutate(i.id)}>
                    <X />
                  </Button>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>

      <Dialog open={admin && undang === true} onOpenChange={setInviting}>
        <DialogContent className="sm:max-w-md">
          <InviteForm close={() => setInviting(false)} />
        </DialogContent>
      </Dialog>
      <Dialog open={editing !== null} onOpenChange={(open) => !open && setEditing(null)}>
        <DialogContent className="sm:max-w-md">
          {editing && <MemberForm key={editing.id} member={editing} canManage={canManage(editing)} close={() => setEditing(null)} />}
        </DialogContent>
      </Dialog>
    </>
  );
}

interface Access {
  role: InvitedRole;
  allProjects: boolean;
  projectIds: string[];
}

function AccessFields({ value, onChange }: { value: Access; onChange: (value: Access) => void }) {
  const me = useMe();
  const { data: projects = [] } = useProjects();
  const roles: InvitedRole[] = me.role === "owner" ? ["member", "admin", "client"] : ["member", "client"];
  const pickProjects = value.role === "client" || (value.role === "member" && !value.allProjects);
  return (
    <>
      <Field label="Peran" hint={ROLE_HINT[value.role]}>
        {(id) => (
          <Select value={value.role} onValueChange={(role) => onChange({ ...value, role: role as InvitedRole })}>
            <SelectTrigger id={id} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {roles.map((r) => (
                <SelectItem key={r} value={r}>
                  {ROLE_LABEL[r]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </Field>
      {value.role === "member" && (
        <Label className="gap-3 text-[13px] font-normal">
          <Switch checked={value.allProjects} onCheckedChange={(allProjects) => onChange({ ...value, allProjects })} />
          Bisa membuka semua proyek
        </Label>
      )}
      {pickProjects && (
        <fieldset>
          <legend className="text-[13px] font-medium">Proyek yang bisa dibuka</legend>
          <div className="thin-scroll mt-2 max-h-44 space-y-1 overflow-y-auto rounded-md border p-2">
            {projects.map((p) => (
              <Label key={p.id} className="hover:bg-accent rounded px-1.5 py-1.5 text-[13px] font-normal">
                <Checkbox
                  checked={value.projectIds.includes(p.id)}
                  onCheckedChange={(on) =>
                    onChange({ ...value, projectIds: on ? [...value.projectIds, p.id] : value.projectIds.filter((x) => x !== p.id) })
                  }
                />
                {p.name}
              </Label>
            ))}
            {!projects.length && <p className="text-muted-foreground p-1 text-xs">Belum ada proyek</p>}
          </div>
        </fieldset>
      )}
    </>
  );
}

function InviteForm({ close }: { close: () => void }) {
  const [email, setEmail] = useState("");
  const [value, setValue] = useState<Access>({ role: "member", allProjects: true, projectIds: [] });
  const create = useSend((input: InviteInput) => api.post<{ url: string }>("/invites", input), ["invites"]);
  if (create.data)
    return (
      <>
        <DialogHeader>
          <DialogTitle>Link undangan siap</DialogTitle>
          <DialogDescription>Kirim link ini lewat WhatsApp atau email. Berlaku 7 hari dan hanya untuk satu orang.</DialogDescription>
        </DialogHeader>
        <CopyField label="Link undangan" value={create.data.url} />
        <DialogFooter>
          <Button variant="outline" onClick={() => create.reset()}>
            Undang lagi
          </Button>
          <Button onClick={close}>Selesai</Button>
        </DialogFooter>
      </>
    );
  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        create.mutate({ email, ...value });
      }}
    >
      <DialogHeader>
        <DialogTitle>Undang orang</DialogTitle>
        <DialogDescription>Kamu akan mendapat link untuk dikirim sendiri.</DialogDescription>
      </DialogHeader>
      <AccessFields value={value} onChange={setValue} />
      <Field label="Email" hint="Boleh kosong. Kalau diisi, undangan hanya bisa dipakai dengan email ini.">
        {(id) => <Input id={id} type="email" value={email} onChange={(e) => setEmail(e.target.value)} />}
      </Field>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={close}>
          Batal
        </Button>
        <Button type="submit" disabled={create.isPending || (value.role === "client" && !value.projectIds.length)}>
          Buat link
        </Button>
      </DialogFooter>
    </form>
  );
}

function MemberForm({ member, canManage, close }: { member: Member; canManage: boolean; close: () => void }) {
  const [value, setValue] = useState<Access>({
    role: member.role === "owner" ? "admin" : member.role,
    allProjects: member.allProjects,
    projectIds: member.projectIds,
  });
  const [tracked, setTracked] = useState(member.tracked);
  const [active, setActive] = useState(member.active);
  const save = useSend(
    (input: UpdateMemberInput) => api.patch(`/members/${member.id}`, input),
    ["members", "people", "attendance", "state", "project"],
    "Perubahan disimpan",
  );
  const reset = useSend(() => api.post<{ password: string }>(`/members/${member.id}/reset-password`), []);
  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate({ tracked, ...(canManage ? { ...value, active } : {}) }, { onSuccess: close });
      }}
    >
      <DialogHeader>
        <DialogTitle>{member.name}</DialogTitle>
        <DialogDescription>
          {ROLE_LABEL[member.role]} · bergabung {ago(member.createdAt)}
        </DialogDescription>
      </DialogHeader>
      {canManage && <AccessFields value={value} onChange={setValue} />}
      {value.role !== "client" && (
        <Label className="gap-3 text-[13px] font-normal">
          <Switch checked={tracked} onCheckedChange={setTracked} />
          Ikut absensi
        </Label>
      )}
      {canManage && (
        <>
          <Label className="gap-3 text-[13px] font-normal">
            <Switch checked={active} onCheckedChange={setActive} />
            {active ? "Akun aktif" : "Akun nonaktif, tidak bisa masuk"}
          </Label>
          <div className="border-t pt-4">
            {reset.data ? (
              <>
                <CopyField label="Kata sandi sementara" value={reset.data.password} />
                <p className="text-muted-foreground mt-1.5 text-xs">Hanya terlihat sekali. Sampaikan langsung ke orangnya.</p>
              </>
            ) : (
              <Button type="button" variant="outline" size="sm" disabled={reset.isPending} onClick={() => reset.mutate(undefined)}>
                <KeyRound /> Lupa kata sandi? Buatkan yang baru
              </Button>
            )}
          </div>
        </>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={close}>
          Batal
        </Button>
        <Button type="submit" disabled={save.isPending}>
          Simpan
        </Button>
      </DialogFooter>
    </form>
  );
}
