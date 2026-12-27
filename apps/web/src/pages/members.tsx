import type { InviteInput, Member, UpdateMemberInput } from "@karsa/shared";
import { cn } from "cn";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { KeyRound, Settings2, UserPlus, X } from "lucide-react";
import { useEffect, useState } from "react";
import { EmptyState, LoadError, Skeleton, UserAvatar } from "@/components/common";
import { useConfirm } from "@/components/confirm";
import { CopyField, Field } from "@/components/form";
import { PageHeader } from "@/components/shell";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { api } from "@/lib/api";
import { ago, dayOf } from "@/lib/format";
import { accessSummary } from "@/lib/permissions";
import { can, useInvites, useMe, useMembers, useProjects, useRoles, useSend } from "@/lib/queries";

function access(m: Member, projectName: (id: string) => string) {
  if (m.allProjects) return "Semua proyek";
  if (!m.projectIds.length) return "Belum ada proyek";
  return m.projectIds.length <= 2 ? m.projectIds.map(projectName).join(", ") : `${m.projectIds.length} proyek`;
}

export function MembersPage() {
  const me = useMe();
  const admin = can(me, "members.manage");
  const { undang, cari } = useSearch({ from: "/app/anggota" });
  const navigate = useNavigate();
  const { data: members, error, refetch } = useMembers();
  const { data: invites = [] } = useInvites(admin);
  const { data: projects = [] } = useProjects();
  const { data: roles = [] } = useRoles();
  const [editing, setEditing] = useState<Member | null>(null);
  const [password, setPassword] = useState<{ name: string; password: string } | null>(null);
  const [query, setQuery] = useState(cari ?? "");
  useEffect(() => setQuery(cari ?? ""), [cari]);
  const cancel = useSend((id: string) => api.delete(`/invites/${id}`), ["invites"], "Undangan dihapus");
  const renew = useSend((id: string) => api.post<{ url: string }>(`/invites/${id}/renew`), ["invites"]);
  const [link, setLink] = useState<{ who: string; url: string } | null>(null);
  const askRenew = async (id: string, who: string) => {
    const yes = await confirm({
      title: `Buat link baru untuk ${who}?`,
      description: "Link yang lama tidak bisa ditampilkan lagi. Setelah yang baru dibuat, yang lama tidak berlaku.",
      action: "Buat link baru",
    });
    if (yes) renew.mutate(id, { onSuccess: ({ url }) => setLink({ who, url }) });
  };
  const confirm = useConfirm();
  const askCancel = async (id: string, who: string) => {
    if (await confirm({ title: "Hapus undangan ini?", description: `Link untuk ${who} langsung tidak berlaku lagi.`, action: "Hapus undangan", destructive: true }))
      cancel.mutate(id);
  };
  const projectName = (id: string) => projects.find((p) => p.id === id)?.name ?? "–";
  const setInviting = (open: boolean) => void navigate({ to: "/anggota", search: { ...(cari ? { cari } : {}), ...(open ? { undang: true } : {}) }, replace: true });

  const words = query.trim().toLowerCase();
  const found = members?.filter((m) => [m.name, m.email, m.roleName].some((text) => text.toLowerCase().includes(words))) ?? [];
  const inactive = found.filter((m) => !m.active);
  // Orang hanya bisa membagikan proyek yang bisa dia buka sendiri.
  const sharesAll = members?.find((m) => m.id === me.id)?.allProjects ?? false;
  const row = (m: Member) => (
    <tr key={m.id} className="[&>td]:border-b [&>td]:px-4 [&>td]:py-2.5">
      {/* max-w-0 membuat nama dan email yang panjang terpotong, bukan melebarkan halaman di HP. */}
      <td className="w-full max-w-0 md:w-auto md:max-w-72">
        <span className="flex items-center gap-2.5">
          <UserAvatar id={m.id} name={m.name} className="size-8 text-xs" />
          <span className="min-w-0">
            <span className="block truncate font-medium">
              {m.name}
              {m.id === me.id && <span className="text-muted-foreground hidden font-normal sm:inline"> (kamu)</span>}
            </span>
            <span className="text-muted-foreground block truncate text-xs">{m.email}</span>
          </span>
        </span>
      </td>
      <td className={cn("max-w-28 md:max-w-48", !m.active && "text-muted-foreground")}>
        <span className="block truncate">{m.roleName}</span>
        {m.active && !m.external && !m.tracked && <span className="text-muted-foreground block text-xs">Tidak ikut absensi</span>}
      </td>
      <td className="text-muted-foreground hidden md:table-cell">{access(m, projectName)}</td>
      <td className="text-muted-foreground hidden lg:table-cell">{dayOf(m.createdAt)}</td>
      {admin && (
        <td className="text-right">
          {(m.manageable || !m.external) && (
            <Button variant="ghost" size="sm" aria-label={`Atur ${m.name}`} onClick={() => setEditing(m)}>
              Atur
            </Button>
          )}
        </td>
      )}
    </tr>
  );

  return (
    <>
      <PageHeader title="Anggota">
        {can(me, "roles.manage") && (
          <Button variant="ghost" size="sm" className="text-muted-foreground" asChild>
            <Link to="/pengaturan" search={{ tab: "peran" }} aria-label="Atur peran" title="Atur peran">
              <Settings2 className="sm:hidden" /> <span className="hidden sm:inline">Atur peran</span>
            </Link>
          </Button>
        )}
        {admin && (
          <Button size="sm" onClick={() => setInviting(true)}>
            <UserPlus /> Undang
          </Button>
        )}
      </PageHeader>
      {members && (members.length > 8 || query) && (
        <div className="shrink-0 border-b px-4 py-2">
          <Input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Cari nama, email, atau peran"
            aria-label="Cari anggota"
            className="h-8 sm:max-w-72"
          />
        </div>
      )}
      <div className="thin-scroll flex-1 overflow-y-auto">
        {error && !members && <LoadError error={error} retry={() => void refetch()} />}
        {!members && !error && <Skeleton className="m-4 h-60" />}
        {members && !found.length && <EmptyState title="Tidak ada yang cocok">Coba kata lain, atau kosongkan pencariannya.</EmptyState>}
        {found.length > 0 && (
          <table className="w-full text-[0.8125rem]">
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
            <tbody>{found.filter((m) => m.active).map(row)}</tbody>
            {inactive.length > 0 && (
              <tbody>
                <tr>
                  <th scope="rowgroup" colSpan={5} className="text-muted-foreground border-b px-4 pt-6 pb-2 text-left text-xs font-medium">
                    Nonaktif ({inactive.length})
                  </th>
                </tr>
                {inactive.map(row)}
              </tbody>
            )}
          </table>
        )}
        {invites.length > 0 && (
          <section className="p-4">
            <h2 className="text-[0.8125rem] font-semibold">Undangan yang belum dipakai</h2>
            <ul className="mt-2 divide-y rounded-lg border">
              {invites.map((i) => (
                <li key={i.id} className="flex items-center gap-3 px-3 py-2 text-[0.8125rem]">
                  <span className="min-w-0 flex-1 truncate">
                    {i.email ?? "Siapa pun yang memegang link"} <span className="text-muted-foreground">· {i.roleName}</span>
                  </span>
                  <span className="text-muted-foreground text-xs">s.d. {dayOf(i.expiresAt)}</span>
                  {roles.find((r) => r.id === i.role)?.assignable && (
                    <Button variant="outline" size="xs" disabled={renew.isPending} onClick={() => void askRenew(i.id, i.email ?? `peran ${i.roleName}`)}>
                      Link baru
                    </Button>
                  )}
                  {roles.find((r) => r.id === i.role)?.assignable && (
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      aria-label={`Hapus undangan ${i.email ?? i.roleName}`}
                      disabled={cancel.isPending}
                      onClick={() => void askCancel(i.id, i.email ?? `peran ${i.roleName}`)}
                    >
                      <X />
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>

      <Dialog open={admin && undang === true && members !== undefined} onOpenChange={setInviting}>
        <DialogContent className={DIALOG}>
          <InviteForm sharesAll={sharesAll} close={() => setInviting(false)} />
        </DialogContent>
      </Dialog>
      <Dialog open={editing !== null} onOpenChange={(open) => !open && setEditing(null)}>
        <DialogContent className={DIALOG}>
          {editing && (
            <MemberForm
              key={editing.id}
              member={editing}
              sharesAll={sharesAll}
              close={() => setEditing(null)}
              onPassword={(password) => {
                setPassword({ name: editing.name, password });
                setEditing(null);
              }}
            />
          )}
        </DialogContent>
      </Dialog>
      <Dialog open={link !== null} onOpenChange={(open) => !open && setLink(null)}>
        <DialogContent className={DIALOG}>
          <InviteLink who={link?.who ?? ""} url={link?.url ?? ""} />
          <DialogFooter>
            <Button onClick={() => setLink(null)}>Selesai</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {/* Hanya tertutup lewat tombolnya. Kalau tidak sengaja tertutup, kata sandinya hilang dan yang lama sudah tidak berlaku. */}
      <AlertDialog open={password !== null}>
        <AlertDialogContent onEscapeKeyDown={(e) => e.preventDefault()}>
          <AlertDialogHeader>
            <AlertDialogTitle>Kata sandi baru untuk {password?.name}</AlertDialogTitle>
            <AlertDialogDescription>Hanya terlihat sekali. Salin, lalu sampaikan langsung ke orangnya. Dia bisa menggantinya setelah masuk.</AlertDialogDescription>
          </AlertDialogHeader>
          <CopyField label="Kata sandi sementara" value={password?.password ?? ""} />
          <AlertDialogFooter>
            <AlertDialogAction onClick={() => setPassword(null)}>Sudah kusalin</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

/** Isinya bisa lebih tinggi dari layar HP. */
const DIALOG = "max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-md";

interface Access {
  role: string;
  allProjects: boolean;
  projectIds: string[];
}

function AccessFields({ value, sharesAll, onChange }: { value: Access; sharesAll: boolean; onChange: (value: Access) => void }) {
  const { data: projects = [] } = useProjects();
  const { data: roles = [] } = useRoles();
  const chosen = roles.find((r) => r.id === value.role);
  const seesAll = chosen?.permissions.includes("projects.all") ?? false;
  const pickProjects = chosen !== undefined && !seesAll && (chosen.external || !value.allProjects);
  const pickRole = (role: string) => {
    // Yang boleh dilihat orang luar selalu dipilih dari awal, bukan terbawa dari proyek internalnya.
    const leaves = roles.find((r) => r.id === role)?.external && !chosen?.external;
    onChange({ ...value, role, projectIds: leaves ? [] : value.projectIds });
  };
  return (
    <>
      <Field label="Peran" hint={chosen && accessSummary(chosen)}>
        {(id) => (
          <Select value={value.role} onValueChange={pickRole}>
            <SelectTrigger id={id} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {roles
                .filter((r) => r.assignable || r.id === value.role)
                .map((r) => (
                  <SelectItem key={r.id} value={r.id}>
                    {r.name}
                  </SelectItem>
                ))}
            </SelectContent>
          </Select>
        )}
      </Field>
      {chosen && !chosen.external && !seesAll && sharesAll && (
        <Label className="gap-3 text-[0.8125rem] font-normal">
          <Switch checked={value.allProjects} onCheckedChange={(allProjects) => onChange({ ...value, allProjects })} />
          Bisa membuka semua proyek
        </Label>
      )}
      {pickProjects && (
        <fieldset>
          <legend className="text-[0.8125rem] font-medium">Proyek yang bisa dibuka</legend>
          <div className="thin-scroll mt-2 max-h-44 space-y-1 overflow-y-auto rounded-md border p-2">
            {projects.map((p) => (
              <Label key={p.id} className="hover:bg-accent rounded px-1.5 py-1.5 text-[0.8125rem] font-normal">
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

const InviteLink = ({ who, url }: { who: string; url: string }) => (
  <>
    <DialogHeader>
      <DialogTitle className="wrap-anywhere">Link undangan untuk {who}</DialogTitle>
      <DialogDescription>Kirim sendiri lewat WhatsApp atau email. Berlaku 7 hari dan hanya untuk satu orang.</DialogDescription>
    </DialogHeader>
    <CopyField label="Link undangan" value={url} />
  </>
);

function InviteForm({ sharesAll, close }: { sharesAll: boolean; close: () => void }) {
  const me = useMe();
  const { data: roles } = useRoles();
  const [email, setEmail] = useState("");
  const [value, setValue] = useState<Access>({ role: "", allProjects: sharesAll, projectIds: [] });
  const create = useSend((input: InviteInput) => api.post<{ url: string }>("/invites", input), ["invites"]);
  const choices = roles?.filter((r) => r.assignable) ?? [];
  const chosen =
    choices.find((r) => r.id === value.role) ?? choices.find((r) => r.id === "member") ?? choices.find((r) => !r.external) ?? choices[0];
  if (create.data)
    return (
      <>
        <InviteLink who={email.trim() || `peran ${chosen?.name ?? "ini"}`} url={create.data.url} />
        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => {
              // Perannya biasanya sama, orangnya pasti lain.
              setEmail("");
              create.reset();
            }}
          >
            Undang lagi
          </Button>
          <Button onClick={close}>Selesai</Button>
        </DialogFooter>
      </>
    );
  const header = (
    <DialogHeader>
      <DialogTitle>Undang orang</DialogTitle>
      <DialogDescription>Kamu akan mendapat link untuk dikirim sendiri.</DialogDescription>
    </DialogHeader>
  );
  if (!roles)
    return (
      <>
        {header}
        <Skeleton className="h-40" />
      </>
    );
  if (!chosen)
    return (
      <>
        {header}
        <p className="text-[0.8125rem] text-pretty">
          Belum ada peran yang bisa kamu berikan. Kamu hanya bisa mengundang orang ke peran yang aksesnya di bawah peranmu.{" "}
          {can(me, "roles.manage") ? (
            <Link to="/pengaturan" search={{ tab: "peran" }} className="font-medium underline underline-offset-4">
              Buat peran
            </Link>
          ) : (
            "Minta pemilik membuatkannya."
          )}
        </p>
      </>
    );
  const access = { ...value, role: chosen.id };
  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        create.mutate({ email, ...access });
      }}
    >
      {header}
      <AccessFields value={access} sharesAll={sharesAll} onChange={setValue} />
      <Field label="Email" hint="Boleh kosong. Kalau diisi, undangan hanya bisa dipakai dengan email ini.">
        {(id) => <Input id={id} type="email" value={email} onChange={(e) => setEmail(e.target.value)} />}
      </Field>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={close}>
          Batal
        </Button>
        <Button type="submit" disabled={create.isPending || (chosen.external && !value.projectIds.length)}>
          Buat link
        </Button>
      </DialogFooter>
    </form>
  );
}

interface MemberFormProps {
  member: Member;
  sharesAll: boolean;
  close: () => void;
  onPassword: (password: string) => void;
}
function MemberForm({ member, sharesAll, close, onPassword }: MemberFormProps) {
  const { data: roles = [] } = useRoles();
  const canManage = member.manageable;
  const [value, setValue] = useState<Access>({
    role: member.role,
    // Kalau aksesnya dari peran, pilihannya sendiri tidak ikut menyala.
    allProjects: member.allProjects && !member.allProjectsByRole,
    projectIds: member.projectIds,
  });
  // Klien yang dijadikan anggota tim ikut absensi, kecuali dimatikan.
  const [tracked, setTracked] = useState(member.external || member.tracked);
  const [active, setActive] = useState(member.active);
  const save = useSend(
    (input: UpdateMemberInput) => api.patch(`/members/${member.id}`, input),
    ["members", "people", "attendance", "state", "project"],
    "Perubahan disimpan",
  );
  const reset = useSend(() => api.post<{ password: string }>(`/members/${member.id}/reset-password`), []);
  const confirm = useConfirm();
  const askReset = async () => {
    const yes = await confirm({
      title: `Buat kata sandi baru untuk ${member.name}?`,
      description: "Kata sandi lamanya langsung tidak berlaku, dia keluar dari semua perangkat, dan kunci asisten AI-nya dihapus.",
      action: "Buat kata sandi baru",
      destructive: true,
    });
    if (yes) reset.mutate(undefined, { onSuccess: ({ password }) => onPassword(password) });
  };
  const role = roles.find((r) => r.id === value.role);
  const external = role?.external ?? member.external;
  const byRole = role?.permissions.includes("projects.all") ?? member.allProjectsByRole;
  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        const { allProjects, ...access } = value;
        // Peran yang membuka semua proyek tidak dicatat sebagai pilihan orangnya, supaya hilang juga saat perannya diganti.
        save.mutate({ tracked, ...(canManage ? { ...access, active, ...(byRole ? {} : { allProjects }) } : {}) }, { onSuccess: close });
      }}
    >
      <DialogHeader>
        <DialogTitle>{member.name}</DialogTitle>
        <DialogDescription>
          {member.roleName} · bergabung {ago(member.createdAt)}
        </DialogDescription>
      </DialogHeader>
      {canManage && <AccessFields value={value} sharesAll={sharesAll} onChange={setValue} />}
      {external && !member.external && (
        <p className="text-warn text-xs text-pretty">
          Dia jadi orang luar tim: tidak ikut absensi lagi, tugas yang dia pegang dilepas, dan kunci asisten AI-nya dihapus.
        </p>
      )}
      {!external && (
        <Label className="gap-3 text-[0.8125rem] font-normal">
          <Switch checked={tracked} onCheckedChange={setTracked} />
          Ikut absensi
        </Label>
      )}
      {canManage && (
        <>
          <Label className="gap-3 text-[0.8125rem] font-normal">
            <Switch checked={active} onCheckedChange={setActive} />
            {active ? "Akun aktif" : "Akun nonaktif, tidak bisa masuk"}
          </Label>
          {member.active && !active && (
            <p className="text-warn text-xs text-pretty">Dia langsung keluar dari semua perangkat, dan tugas yang dia pegang dilepas.</p>
          )}
          <div className="border-t pt-4">
            <Button type="button" variant="outline" size="sm" disabled={reset.isPending} onClick={() => void askReset()}>
              <KeyRound /> Lupa kata sandi? Buatkan yang baru
            </Button>
          </div>
        </>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={close}>
          Batal
        </Button>
        <Button type="submit" disabled={save.isPending || (canManage && active && external && !value.projectIds.length)}>
          Simpan
        </Button>
      </DialogFooter>
    </form>
  );
}
