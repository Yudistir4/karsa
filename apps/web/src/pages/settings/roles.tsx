import {
  EXTERNAL_PERMISSIONS,
  PERMISSION_NEEDS,
  withNeededPermissions,
  type Me,
  type Permission,
  type Role,
  type RoleInput,
  type UpdateRoleInput,
} from "@karsa/shared";
import { Link } from "@tanstack/react-router";
import { ChevronRight, Plus, Trash2 } from "lucide-react";
import { useId, useState } from "react";
import { LoadError, Skeleton } from "@/components/common";
import { Field, Section, Segmented } from "@/components/form";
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
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { api } from "@/lib/api";
import { accessCount, PERMISSION_GROUPS, PERMISSION_TEXT } from "@/lib/permissions";
import { can, useMe, useRoles, useSend } from "@/lib/queries";

const REFRESH = ["roles", "state", "members", "people", "invites"];

export function RolesSettings() {
  const me = useMe();
  const { data: roles, error, refetch } = useRoles();
  const [open, setOpen] = useState(false);
  /** null = peran baru. Tidak dikosongkan saat ditutup, supaya isinya tidak hilang selagi panelnya bergeser. */
  const [chosen, setChosen] = useState<Role | null>(null);
  const show = (role: Role | null) => {
    setChosen(role);
    setOpen(true);
  };
  if (error && !roles) return <LoadError error={error} retry={() => void refetch()} />;
  if (!roles) return <Skeleton className="h-96" />;
  const live = chosen && (roles.find((r) => r.id === chosen.id) ?? chosen);
  return (
    <Section
      title="Peran"
      description="Peran menentukan apa yang bisa dilakukan seseorang. Perubahannya langsung berlaku, juga untuk yang sedang memakai aplikasi."
    >
      <ul className="divide-y overflow-hidden rounded-lg border">
        {roles.map((r) => (
          <li key={r.id}>
            <button
              type="button"
              onClick={() => show(r)}
              className="hover:bg-accent focus-visible:ring-ring/50 flex w-full items-center gap-3 px-3 py-2.5 text-left outline-none focus-visible:ring-[3px] focus-visible:ring-inset"
            >
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="max-w-full truncate text-[0.8125rem] font-medium">{r.name}</span>
                  {r.id === me.role && <span className="text-muted-foreground text-xs">peranmu</span>}
                  {r.system && <Badge variant="secondary">Bawaan</Badge>}
                  {r.external && <Badge variant="outline">Orang luar</Badge>}
                </span>
                <span className="text-muted-foreground mt-0.5 block text-xs">{accessCount(r)}</span>
              </span>
              <span className="text-muted-foreground text-xs whitespace-nowrap tabular-nums">{r.memberCount} orang</span>
              <ChevronRight className="text-muted-foreground size-4 shrink-0" aria-hidden />
            </button>
          </li>
        ))}
      </ul>
      <Button variant="outline" className="justify-self-start" onClick={() => show(null)}>
        <Plus /> Peran baru
      </Button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent
          className="w-full gap-0 p-0 outline-none sm:max-w-md"
          onOpenAutoFocus={(e) => {
            // Fokus ke panelnya, bukan ke isian nama, supaya papan ketik HP tidak langsung menutupi isinya.
            e.preventDefault();
            (e.currentTarget as HTMLElement).focus();
          }}
        >
          <RoleEditor key={live?.id ?? "baru"} role={live} roles={roles} close={() => setOpen(false)} />
        </SheetContent>
      </Sheet>
    </Section>
  );
}

function lockedReason(role: Role, me: Me): string | null {
  if (role.id === "owner") return "Pemilik selalu punya semua akses, jadi tidak ada yang bisa diubah di sini.";
  if (role.id === me.role) return "Ini peranmu sendiri. Kalau perlu diubah, minta orang yang aksesnya lebih tinggi.";
  return role.assignable ? null : "Aksesnya setara atau di atas peranmu, jadi kamu hanya bisa melihatnya.";
}

const BLANK = "kosong";
const quoted = (permissions: Permission[]) => permissions.map((p) => `“${PERMISSION_TEXT[p].label}”`).join(" dan ");

function RoleEditor({ role, roles, close }: { role: Role | null; roles: Role[]; close: () => void }) {
  const me = useMe();
  const [name, setName] = useState(role?.name ?? "");
  const [external, setExternal] = useState(role?.external ?? false);
  const [source, setSource] = useState(BLANK);
  const [permissions, setPermissions] = useState(role?.permissions ?? []);
  const [notice, setNotice] = useState("");
  const save = useSend(
    (input: RoleInput | UpdateRoleInput) => (role ? api.patch(`/roles/${role.id}`, input) : api.post("/roles", input)),
    REFRESH,
    role ? "Peran disimpan" : "Peran dibuat",
  );

  const locked = role && lockedReason(role, me);
  const renamed = name.trim() !== role?.name;
  const regranted = permissions.join() !== role?.permissions.join();
  // Yang bisa dipilih hanya hak yang dimiliki sendiri, jadi sama banyak berarti sama persis.
  const tooStrong = !locked && me.role !== "owner" && permissions.length >= me.permissions.length;

  const toggle = (permission: Permission, on: boolean) => {
    const next = on
      ? withNeededPermissions([...permissions, permission])
      : permissions.filter((p) => p !== permission && PERMISSION_NEEDS[p] !== permission);
    const changed = on ? next.filter((p) => !permissions.includes(p)) : permissions.filter((p) => !next.includes(p));
    const also = changed.filter((p) => p !== permission);
    setPermissions(next);
    if (!also.length) setNotice("");
    else setNotice(`${quoted(also)} ikut ${on ? "dinyalakan, karena dibutuhkan" : "dimatikan, karena percuma tanpa ini"}.`);
  };
  const copyFrom = (id: string) => {
    const all = roles.find((r) => r.id === id)?.permissions ?? [];
    const mine = all.filter((p) => can(me, p));
    setSource(id);
    setPermissions(mine);
    setNotice(mine.length < all.length ? "Akses yang tidak kamu punya sendiri tidak ikut disalin." : "");
  };
  const chooseKind = (kind: "tim" | "luar") => {
    setExternal(kind === "luar");
    setSource(BLANK);
    setPermissions(kind === "luar" ? [...EXTERNAL_PERMISSIONS].filter((p) => can(me, p)) : []);
    setNotice("");
  };

  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(e) => {
        e.preventDefault();
        if (locked) return close();
        save.mutate(
          role ? { ...(renamed ? { name } : {}), ...(regranted ? { permissions } : {}) } : { name, external, permissions },
          { onSuccess: close },
        );
      }}
    >
      <SheetHeader className="border-b pr-12">
        <SheetTitle className="truncate">{role ? role.name : "Peran baru"}</SheetTitle>
        <SheetDescription className="text-[0.8125rem] text-pretty">
          {role
            ? (locked ?? `Dipakai ${role.memberCount} orang${role.external ? " dari luar tim" : ""}.`)
            : "Pilih apa saja yang bisa dilakukan orang dengan peran ini."}
        </SheetDescription>
      </SheetHeader>

      <div className="thin-scroll min-h-0 flex-1 space-y-6 overflow-y-auto p-4">
        {!locked && (
          <Field label="Nama peran">
            {(id) => (
              <Input
                id={id}
                required
                maxLength={40}
                value={name}
                placeholder="Misalnya: Keuangan"
                onChange={(e) => setName(e.target.value)}
              />
            )}
          </Field>
        )}
        {!role && (
          <div className="grid gap-1.5">
            <p className="text-[0.8125rem] font-medium">Untuk siapa</p>
            <Segmented
              label="Untuk siapa"
              value={external ? "luar" : "tim"}
              onChange={chooseKind}
              options={[
                { value: "tim", label: "Anggota tim" },
                { value: "luar", label: "Orang luar" },
              ]}
            />
            <p className="text-muted-foreground text-xs text-pretty">
              Orang luar, misalnya klien, tidak ikut absensi dan tidak melihat urusan dalam tim. Pilihan ini tidak bisa diganti setelah
              perannya dibuat.
            </p>
          </div>
        )}
        {!role && !external && (
          <Field label="Mulai dari">
            {(id) => (
              <Select value={source} onValueChange={copyFrom}>
                <SelectTrigger id={id} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={BLANK}>Kosong</SelectItem>
                  {roles
                    .filter((r) => !r.external)
                    .map((r) => (
                      <SelectItem key={r.id} value={r.id}>
                        Salinan {r.name}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            )}
          </Field>
        )}
        {external && (
          <p className="text-muted-foreground text-[0.8125rem] text-pretty">
            Orang luar hanya melihat proyek yang dipilihkan untuknya. Yang bisa diatur hanya boleh berkomentar atau tidak.
          </p>
        )}
        {PERMISSION_GROUPS.map(({ title, items }) => {
          const shown = external ? items.filter((p) => EXTERNAL_PERMISSIONS.includes(p)) : items;
          if (!shown.length) return null;
          return (
            <fieldset key={title}>
              <legend className="text-[0.8125rem] font-semibold">{title}</legend>
              <div className="mt-2 divide-y rounded-lg border">
                {shown.map((p) => (
                  <PermissionRow
                    key={p}
                    permission={p}
                    checked={permissions.includes(p)}
                    disabled={Boolean(locked)}
                    missing={!locked && !can(me, p)}
                    onChange={(on) => toggle(p, on)}
                  />
                ))}
              </div>
            </fieldset>
          );
        })}
        {role && !locked && <DeleteRole role={role} close={close} />}
      </div>

      <div className="border-t p-4">
        <p role="status" className="text-muted-foreground text-xs text-pretty not-empty:mb-3">
          {tooStrong ? "Aksesnya jadi setara dengan peranmu. Matikan minimal satu supaya bisa disimpan." : notice}
        </p>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={close}>
            {locked ? "Tutup" : "Batal"}
          </Button>
          {!locked && (
            <Button type="submit" disabled={!name.trim() || tooStrong || !(renamed || regranted) || save.isPending}>
              {role ? "Simpan" : "Buat peran"}
            </Button>
          )}
        </div>
      </div>
    </form>
  );
}

function PermissionRow({
  permission,
  checked,
  disabled,
  missing,
  onChange,
}: {
  permission: Permission;
  checked: boolean;
  disabled: boolean;
  /** Yang mengatur sendiri tidak punya hak ini, jadi tidak bisa memberikannya. */
  missing: boolean;
  onChange: (on: boolean) => void;
}) {
  const id = useId();
  const { label, hint } = PERMISSION_TEXT[permission];
  return (
    <div className="flex items-start gap-3 px-3 py-2.5">
      <div className="min-w-0 flex-1">
        <Label htmlFor={id} className="text-[0.8125rem] leading-snug">
          {label}
        </Label>
        <p id={`${id}-hint`} className="text-muted-foreground mt-0.5 text-xs text-pretty">
          {hint}
          {missing && <span className="block">Kamu sendiri tidak punya akses ini, jadi tidak bisa memberikannya.</span>}
        </p>
      </div>
      <Switch
        id={id}
        aria-describedby={`${id}-hint`}
        className="mt-0.5"
        checked={checked}
        disabled={disabled || missing}
        onCheckedChange={onChange}
      />
    </div>
  );
}

function DeleteRole({ role, close }: { role: Role; close: () => void }) {
  const [asking, setAsking] = useState(false);
  const remove = useSend(() => api.delete(`/roles/${role.id}`), REFRESH, "Peran dihapus");
  if (role.system) return <p className="text-muted-foreground text-xs">Peran bawaan bisa diubah, tapi tidak bisa dihapus.</p>;
  const used = role.memberCount > 0;
  return (
    <>
      <Button type="button" variant="outline" size="sm" className="text-destructive" onClick={() => setAsking(true)}>
        <Trash2 /> Hapus peran
      </Button>
      <AlertDialog open={asking} onOpenChange={setAsking}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{used ? `${role.name} masih dipakai` : `Hapus peran ${role.name}?`}</AlertDialogTitle>
            <AlertDialogDescription>
              {used
                ? `Ada ${role.memberCount} orang dengan peran ini, termasuk yang nonaktif. Pindahkan dulu mereka ke peran lain di halaman Anggota.`
                : "Undangan yang belum dipakai dengan peran ini ikut dibatalkan."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{used ? "Tutup" : "Batal"}</AlertDialogCancel>
            {used ? (
              <AlertDialogAction asChild>
                <Link to="/anggota">Buka Anggota</Link>
              </AlertDialogAction>
            ) : (
              <AlertDialogAction variant="destructive" onClick={() => remove.mutate(undefined, { onSuccess: close })}>
                Hapus
              </AlertDialogAction>
            )}
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
