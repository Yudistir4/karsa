import { LABEL_COLORS, type LabelColor, type Settings, type SettingsInput } from "@karsa/shared";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { cn } from "cn";
import { CalendarDays, MapPin, Plus, Trash2, X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { DOT, LoadError, Skeleton } from "@/components/common";
import { CopyField, Field, Section, Segmented } from "@/components/form";
import { ColorPicker } from "@/components/new-project";
import { DatePicker } from "@/components/pickers";
import { PageHeader } from "@/components/shell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import { ago, longDate, mediumDate, today } from "@/lib/format";
import { isAdmin, isStaff, useHolidays, useLabels, useMe, useSend, useSettings, useTokens } from "@/lib/queries";
import { SETTINGS_TABS, type SettingsTab } from "@/lib/tabs";

const TAB_LABEL: Record<SettingsTab, string> = { profil: "Profil", mcp: "MCP", tim: "Tim & absensi", label: "Label" };

export function SettingsPage() {
  const me = useMe();
  const navigate = useNavigate();
  const search = useSearch({ from: "/app/pengaturan" });
  const tabs = SETTINGS_TABS.filter((t) => t === "profil" || (t === "mcp" ? isStaff(me) : isAdmin(me)));
  const tab = search.tab && tabs.includes(search.tab) ? search.tab : "profil";
  return (
    <>
      <PageHeader title="Pengaturan" />
      {tabs.length > 1 && (
        <div className="flex shrink-0 overflow-x-auto border-b px-2 py-1.5 sm:px-3">
          <Segmented
            label="Bagian pengaturan"
            value={tab}
            onChange={(t) => void navigate({ to: "/pengaturan", search: t === "profil" ? {} : { tab: t } })}
            options={tabs.map((t) => ({ value: t, label: TAB_LABEL[t] }))}
          />
        </div>
      )}
      <div className="thin-scroll flex-1 overflow-y-auto">
        <div className="mx-auto max-w-2xl p-4 sm:p-8">
          {tab === "profil" && <Profile />}
          {tab === "mcp" && <Mcp />}
          {tab === "tim" && <Team />}
          {tab === "label" && <Labels />}
        </div>
      </div>
    </>
  );
}

function Profile() {
  const me = useMe();
  const [name, setName] = useState(me.name);
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const saveName = useSend((input: { name: string }) => api.patch("/me", input), ["state", "people", "members"], "Nama disimpan");
  const savePassword = useSend(
    (input: { currentPassword: string; newPassword: string }) => api.patch("/me", input),
    [],
    "Kata sandi diganti. Perangkat lain harus masuk ulang.",
  );
  return (
    <>
      <Section title="Profil">
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            saveName.mutate({ name });
          }}
        >
          <Field label="Nama">{(id) => <Input id={id} required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />}</Field>
          <Field label="Email">{(id) => <Input id={id} value={me.email} disabled />}</Field>
          <Button type="submit" className="justify-self-start" disabled={!name.trim() || name === me.name || saveName.isPending}>
            Simpan
          </Button>
        </form>
      </Section>
      <Section title="Kata sandi">
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            savePassword.mutate(
              { currentPassword: current, newPassword: next },
              {
                onSuccess: () => {
                  setCurrent("");
                  setNext("");
                },
              },
            );
          }}
        >
          <input type="email" value={me.email} autoComplete="username" readOnly hidden />
          <Field label="Kata sandi sekarang">
            {(id) => <Input id={id} type="password" autoComplete="current-password" required value={current} onChange={(e) => setCurrent(e.target.value)} />}
          </Field>
          <Field label="Kata sandi baru" hint="Minimal 8 huruf.">
            {(id) => (
              <Input id={id} type="password" autoComplete="new-password" required minLength={8} value={next} onChange={(e) => setNext(e.target.value)} />
            )}
          </Field>
          <Button type="submit" className="justify-self-start" disabled={!current || !next || savePassword.isPending}>
            Ganti kata sandi
          </Button>
        </form>
      </Section>
    </>
  );
}

function Mcp() {
  const { data: tokens = [] } = useTokens();
  const [name, setName] = useState("");
  const create = useSend((input: { name: string }) => api.post<{ token: string; url: string }>("/tokens", input), ["tokens"]);
  const remove = useSend((id: string) => api.delete(`/tokens/${id}`), ["tokens"], "Kunci dihapus");
  const made = create.data;
  return (
    <Section
      title="Sambungkan asisten AI (MCP)"
      description="Dengan kunci ini, asisten seperti Claude bisa membaca dan mengubah tugas memakai aksesmu. Absen masuk dan pulang sengaja tidak bisa dilakukan lewat asisten."
    >
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          create.mutate({ name }, { onSuccess: () => setName("") });
        }}
      >
        <Input value={name} required maxLength={60} onChange={(e) => setName(e.target.value)} placeholder="Nama kunci, misalnya: Claude di laptop" aria-label="Nama kunci" />
        <Button type="submit" disabled={!name.trim() || create.isPending}>
          <Plus /> Buat kunci
        </Button>
      </form>
      {made && (
        <div className="grid gap-4 rounded-lg border p-4">
          <p className="text-[13px]">Salin sekarang. Kunci ini hanya terlihat sekali, dan siapa pun yang memegangnya bisa bertindak sebagai kamu.</p>
          <CopyField label="Kunci" value={made.token} />
          <CopyField
            label="Perintah untuk Claude Code"
            value={`claude mcp add --transport http karsa ${made.url} --header "Authorization: Bearer ${made.token}"`}
          />
        </div>
      )}
      {tokens.length > 0 && (
        <ul className="divide-y rounded-lg border">
          {tokens.map((t) => (
            <li key={t.id} className="flex items-center gap-3 px-3 py-2 text-[13px]">
              <span className="min-w-0 flex-1 truncate font-medium">{t.name}</span>
              <span className="text-muted-foreground text-xs">{t.lastUsedAt ? `Dipakai ${ago(t.lastUsedAt)}` : "Belum pernah dipakai"}</span>
              <Button variant="ghost" size="icon-xs" aria-label={`Hapus kunci ${t.name}`} onClick={() => remove.mutate(t.id)}>
                <Trash2 />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

function Team() {
  const { data, error, refetch } = useSettings();
  if (error) return <LoadError error={error} retry={() => void refetch()} />;
  if (!data) return <Skeleton className="h-96" />;
  return (
    <>
      <Hours settings={data} />
      <Office settings={data} />
      <Holidays />
    </>
  );
}

const useSaveSettings = () =>
  useSend((input: SettingsInput) => api.patch("/settings", input), ["settings", "state", "attendance"], "Pengaturan disimpan");

const DAYS = [
  [1, "Sen"],
  [2, "Sel"],
  [3, "Rab"],
  [4, "Kam"],
  [5, "Jum"],
  [6, "Sab"],
  [0, "Min"],
] as const;

function Hours({ settings }: { settings: Settings }) {
  const [workspaceName, setWorkspaceName] = useState(settings.workspaceName);
  const [workStart, setStart] = useState(settings.workStart);
  const [workEnd, setEnd] = useState(settings.workEnd);
  const [tolerance, setTolerance] = useState(String(settings.lateToleranceMin));
  const [workDays, setDays] = useState(settings.workDays);
  const save = useSaveSettings();
  return (
    <Section title="Tim dan jam kerja" description="Perubahan jam berlaku untuk absen berikutnya. Catatan terlambat yang sudah ada tidak ikut berubah.">
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate({ workspaceName, workStart, workEnd, lateToleranceMin: Number(tolerance), workDays });
        }}
      >
        <Field label="Nama tim">
          {(id) => <Input id={id} required maxLength={60} value={workspaceName} onChange={(e) => setWorkspaceName(e.target.value)} />}
        </Field>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <Field label="Jam masuk">{(id) => <Input id={id} type="time" required value={workStart} onChange={(e) => setStart(e.target.value)} />}</Field>
          <Field label="Jam pulang">{(id) => <Input id={id} type="time" required value={workEnd} onChange={(e) => setEnd(e.target.value)} />}</Field>
          <Field label="Toleransi (menit)">
            {(id) => <Input id={id} type="number" min={0} max={240} required value={tolerance} onChange={(e) => setTolerance(e.target.value)} />}
          </Field>
        </div>
        <fieldset>
          <legend className="text-[13px] font-medium">Hari kerja</legend>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {DAYS.map(([day, text]) => {
              const on = workDays.includes(day);
              return (
                <Button
                  key={day}
                  type="button"
                  size="sm"
                  variant={on ? "default" : "outline"}
                  aria-pressed={on}
                  onClick={() => setDays(on ? workDays.filter((d) => d !== day) : [...workDays, day])}
                >
                  {text}
                </Button>
              );
            })}
          </div>
        </fieldset>
        <Button type="submit" className="justify-self-start" disabled={save.isPending}>
          Simpan
        </Button>
      </form>
    </Section>
  );
}

function Office({ settings }: { settings: Settings }) {
  const [lat, setLat] = useState(settings.officeLat?.toString() ?? "");
  const [lng, setLng] = useState(settings.officeLng?.toString() ?? "");
  const [radius, setRadius] = useState(String(settings.officeRadiusM));
  const save = useSaveSettings();
  const active = settings.officeLat !== null;
  const locate = () =>
    navigator.geolocation?.getCurrentPosition(
      ({ coords }) => {
        setLat(coords.latitude.toFixed(6));
        setLng(coords.longitude.toFixed(6));
        toast.success(`Lokasi terbaca, ketelitian ${Math.round(coords.accuracy)} m`);
      },
      () => toast.error("Lokasi tidak terbaca. Cek izin lokasi di browser."),
      { enableHighAccuracy: true, timeout: 15_000 },
    );
  return (
    <Section
      title="Titik kantor"
      description={
        active
          ? "Aktif: absen Kantor hanya bisa dilakukan di sekitar titik ini. WFH dan Luar kantor tidak diperiksa lokasinya."
          : "Belum diatur, jadi absen Kantor bisa dilakukan dari mana saja. Isi titiknya kalau mau dibatasi."
      }
    >
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate({ officeLat: Number(lat), officeLng: Number(lng), officeRadiusM: Number(radius) });
        }}
      >
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <Field label="Lintang">
            {(id) => <Input id={id} type="number" step="any" min={-90} max={90} required value={lat} onChange={(e) => setLat(e.target.value)} placeholder="-6.200000" />}
          </Field>
          <Field label="Bujur">
            {(id) => <Input id={id} type="number" step="any" min={-180} max={180} required value={lng} onChange={(e) => setLng(e.target.value)} placeholder="106.816666" />}
          </Field>
          <Field label="Jarak maksimal (m)">
            {(id) => <Input id={id} type="number" min={20} max={5000} required value={radius} onChange={(e) => setRadius(e.target.value)} />}
          </Field>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={save.isPending}>
            Simpan
          </Button>
          <Button type="button" variant="outline" onClick={locate}>
            <MapPin /> Pakai lokasiku sekarang
          </Button>
          {active && (
            <Button
              type="button"
              variant="ghost"
              onClick={() =>
                save.mutate(
                  { officeLat: null, officeLng: null },
                  {
                    onSuccess: () => {
                      setLat("");
                      setLng("");
                    },
                  },
                )
              }
            >
              Hapus titik
            </Button>
          )}
        </div>
      </form>
    </Section>
  );
}

function Holidays() {
  const { data = [] } = useHolidays();
  const [date, setDate] = useState<string | null>(null);
  const [name, setName] = useState("");
  const add = useSend((input: { date: string; name: string }) => api.post("/holidays", input), ["holidays", "attendance"]);
  const remove = useSend((day: string) => api.delete(`/holidays/${day}`), ["holidays", "attendance"]);
  const upcoming = data.filter((h) => h.date >= today()).sort((a, b) => a.date.localeCompare(b.date));
  const past = data.length - upcoming.length;
  return (
    <Section title="Hari libur" description="Di hari ini tidak ada yang dihitung tanpa kabar atau terlambat.">
      <form
        className="flex flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (!date) return;
          add.mutate(
            { date, name },
            {
              onSuccess: () => {
                setName("");
                setDate(null);
              },
            },
          );
        }}
      >
        <DatePicker value={date} onChange={setDate}>
          <Button type="button" variant="outline" className={cn("font-normal", !date && "text-muted-foreground")}>
            <CalendarDays /> {date ? mediumDate(date) : "Pilih tanggal"}
          </Button>
        </DatePicker>
        <Input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} placeholder="Nama hari libur" aria-label="Nama hari libur" className="min-w-40 flex-1" />
        <Button type="submit" disabled={!date || !name.trim() || add.isPending}>
          <Plus /> Tambah
        </Button>
      </form>
      {upcoming.length > 0 && (
        <ul className="divide-y rounded-lg border">
          {upcoming.map((h) => (
            <li key={h.date} className="flex items-center gap-3 px-3 py-2 text-[13px]">
              <span className="min-w-0 flex-1 truncate font-medium">{h.name}</span>
              <span className="text-muted-foreground text-xs">{longDate(h.date)}</span>
              <Button variant="ghost" size="icon-xs" aria-label={`Hapus ${h.name}`} onClick={() => remove.mutate(h.date)}>
                <X />
              </Button>
            </li>
          ))}
        </ul>
      )}
      {past > 0 && <p className="text-muted-foreground text-xs">{past} hari libur yang sudah lewat tidak ditampilkan.</p>}
    </Section>
  );
}

function Labels() {
  const { data = [] } = useLabels();
  const [name, setName] = useState("");
  const [color, setColor] = useState<LabelColor>(LABEL_COLORS[1]);
  const add = useSend((input: { name: string; color: LabelColor }) => api.post("/labels", input), ["labels"]);
  const remove = useSend((id: string) => api.delete(`/labels/${id}`), ["labels", "project"], "Label dihapus");
  return (
    <Section title="Label" description="Dipakai bersama di semua proyek. Menghapus label melepasnya dari semua tugas.">
      <form
        className="grid gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          add.mutate({ name, color }, { onSuccess: () => setName("") });
        }}
      >
        <div className="flex gap-2">
          <Input value={name} maxLength={30} onChange={(e) => setName(e.target.value)} placeholder="Nama label" aria-label="Nama label" />
          <Button type="submit" disabled={!name.trim() || add.isPending}>
            <Plus /> Tambah
          </Button>
        </div>
        <ColorPicker value={color} onChange={setColor} />
      </form>
      {data.length > 0 && (
        <ul className="divide-y rounded-lg border">
          {data.map((l) => (
            <li key={l.id} className="flex items-center gap-2.5 px-3 py-2 text-[13px]">
              <span className={cn("size-2 rounded-full", DOT[l.color])} aria-hidden />
              <span className="min-w-0 flex-1 truncate">{l.name}</span>
              <Button variant="ghost" size="icon-xs" aria-label={`Hapus label ${l.name}`} onClick={() => remove.mutate(l.id)}>
                <X />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}
