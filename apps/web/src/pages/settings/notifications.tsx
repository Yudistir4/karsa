import type { NotifyPrefs, NotifyPrefsInput } from "@karsa/shared";
import { useQuery } from "@tanstack/react-query";
import { Send } from "lucide-react";
import { useState, type ReactNode } from "react";
import { LoadError, Skeleton } from "@/components/common";
import { Field, Section } from "@/components/form";
import { InstallButton } from "@/components/install";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { api } from "@/lib/api";
import { can, isStaff, useMe, useNotifyPrefs, useSend } from "@/lib/queries";
import { readReminders, turnOff, turnOn, type ReminderState } from "@/lib/reminders";
import { cn } from "cn";

const GUIDE = "https://github.com/Yudistir4/karsa/blob/main/docs/pemberitahuan.md";

export function NotificationSettings() {
  return (
    <>
      {isStaff(useMe()) && <DeviceReminders />}
      <Channels />
    </>
  );
}

const REMINDERS: Record<ReminderState, string> = {
  nyala: "5 menit sebelum sesimu mulai, dan jam 08.00 kalau ada tenggat hari ini.",
  mati: "5 menit sebelum sesimu mulai, dan jam 08.00 kalau ada tenggat hari ini.",
  diblokir: "Notifikasi Karsa diblokir di sini. Izinkan dulu di pengaturan browsernya.",
  pasang: "Pasang Karsa di layar utama dulu, lalu nyalakan dari sana.",
  "tidak bisa": "Browser ini tidak bisa menerima pengingat.",
};

function DeviceReminders() {
  const { data: state } = useQuery({ queryKey: ["pengingat-perangkat"], queryFn: readReminders });
  const save = useSend((on: boolean) => (on ? turnOn() : turnOff()), ["pengingat-perangkat"]);
  const on = save.isPending ? save.variables : state === "nyala";
  return (
    <Section title="Pengingat">
      {!state && <Skeleton className="h-20" />}
      {state && (
        <ul className="rounded-lg border">
          <Row
            id="pengingat-perangkat"
            name="Di perangkat ini"
            detail={REMINDERS[state]}
            on={on}
            disabled={save.isPending || (state !== "nyala" && state !== "mati")}
            onChange={(next) => save.mutate(next)}
          >
            {state === "pasang" && <InstallButton className={cn(buttonVariants({ variant: "outline", size: "sm" }), "justify-self-start")} />}
          </Row>
        </ul>
      )}
    </Section>
  );
}

function Channels() {
  const { data, error, refetch } = useNotifyPrefs();
  return (
    <Section
      title="Pemberitahuan di luar aplikasi"
      description="Yang dikirim hanya kabar yang belum kamu baca di sini, digabung jadi satu pesan, dan WhatsApp tidak berbunyi dari jam 21.00 sampai 07.00."
    >
      {error && !data && <LoadError error={error} retry={() => void refetch()} />}
      {!data && !error && <Skeleton className="h-52" />}
      {data && (
        <ul className="divide-y rounded-lg border">
          <EmailRow prefs={data} />
          <WhatsAppRow prefs={data} />
        </ul>
      )}
    </Section>
  );
}

const useSavePrefs = (success?: string) =>
  useSend((input: NotifyPrefsInput) => api.patch<NotifyPrefs>("/me/notify", input), ["notify-prefs"], success, (client, input) =>
    client.setQueryData<NotifyPrefs>(["notify-prefs"], (old) => old && { ...old, ...input }),
  );

/** Pemilik bisa memasangnya sendiri, jadi ditunjukkan caranya. Yang lain cukup tahu harus minta ke siapa. */
function NotReady({ what }: { what: string }) {
  if (!can(useMe(), "workspace.manage")) return `${what} belum dipasang di server. Minta admin memasangnya.`;
  return (
    <>
      {what} belum dipasang di server.{" "}
      <a href={GUIDE} target="_blank" rel="noreferrer" className="text-foreground underline underline-offset-4">
        Lihat cara memasangnya
      </a>
    </>
  );
}

function EmailRow({ prefs }: { prefs: NotifyPrefs }) {
  const me = useMe();
  const save = useSavePrefs();
  return (
    <Row
      id="kabar-email"
      name="Email"
      detail={prefs.emailReady ? `Dikirim ke ${me.email}` : <NotReady what="Email" />}
      on={prefs.notifyEmail}
      disabled={save.isPending || (!prefs.emailReady && !prefs.notifyEmail)}
      onChange={(notifyEmail) => save.mutate({ notifyEmail })}
    >
      {prefs.emailReady && <TestButton channel="email" sent="Terkirim. Cek kotak masuk emailmu, juga folder spam." />}
    </Row>
  );
}

function WhatsAppRow({ prefs }: { prefs: NotifyPrefs }) {
  const saved = readablePhone(prefs.phone);
  const save = useSavePrefs();
  let detail: ReactNode = "Isi dan simpan nomormu dulu, baru bisa dinyalakan.";
  if (!prefs.waReady) detail = <NotReady what="WhatsApp" />;
  else if (saved) detail = `Dikirim ke ${saved}`;
  return (
    <Row
      id="kabar-wa"
      name="WhatsApp"
      detail={detail}
      on={prefs.notifyWa}
      disabled={save.isPending || (!prefs.notifyWa && (!prefs.waReady || !saved))}
      onChange={(notifyWa) => save.mutate({ notifyWa })}
    >
      {(prefs.waReady || saved) && <PhoneForm key={saved} saved={saved} on={prefs.notifyWa} />}
      {prefs.waReady && saved && <TestButton channel="wa" sent={`Terkirim ke ${saved}`} />}
    </Row>
  );
}

/** Nomor baru dipastikan dulu lewat kode, supaya kabar tugas tidak nyasar ke orang lain karena salah ketik. */
function PhoneForm({ saved, on }: { saved: string; on: boolean }) {
  const [phone, setPhone] = useState(saved);
  const [code, setCode] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const typed = phone.trim();
  const remove = useSavePrefs("Nomor dihapus");
  const request = useSend((input: { phone: string }) => api.post("/me/notify/phone", input), []);
  const confirm = useSend(
    (input: { code: string }) => api.post<NotifyPrefs>("/me/notify/phone/confirm", input),
    ["notify-prefs"],
    "Nomor disimpan",
  );
  if (sentTo)
    return (
      <form
        className="grid gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          confirm.mutate({ code });
        }}
      >
        <Field label="Kode 6 angka" hint={`Dikirim lewat WhatsApp ke ${sentTo}, berlaku 10 menit.`}>
          {(id) => (
            <div className="flex max-w-sm gap-2">
              <Input
                id={id}
                autoFocus
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]{6}"
                maxLength={6}
                className="tabular-nums"
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
              />
              <Button type="submit" disabled={code.length !== 6 || confirm.isPending}>
                Pastikan
              </Button>
            </div>
          )}
        </Field>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="text-muted-foreground -ml-3 justify-self-start"
          onClick={() => {
            setSentTo(null);
            setCode("");
          }}
        >
          Ganti nomor
        </Button>
      </form>
    );
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (typed) request.mutate({ phone: withCountryCode(typed) }, { onSuccess: () => setSentTo(typed) });
        else remove.mutate({ phone: null });
      }}
    >
      <Field label="Nomor WhatsApp" hint={on && !typed ? "Kalau nomornya dihapus, WhatsApp ikut mati." : undefined}>
        {(id) => (
          <div className="flex max-w-sm gap-2">
            <Input
              id={id}
              type="tel"
              autoComplete="tel"
              maxLength={30}
              placeholder="0812-3456-7890"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
            />
            <Button type="submit" variant="outline" disabled={typed === saved || request.isPending || remove.isPending}>
              {typed || !saved ? "Kirim kode" : "Hapus"}
            </Button>
          </div>
        )}
      </Field>
    </form>
  );
}

function Row({
  id,
  name,
  detail,
  on,
  disabled,
  onChange,
  children,
}: {
  id: string;
  name: string;
  detail: ReactNode;
  on: boolean;
  disabled: boolean;
  onChange: (on: boolean) => void;
  children?: ReactNode;
}) {
  return (
    <li className="grid gap-3 p-4">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <Label htmlFor={id} className="text-[0.8125rem]">
            {name}
          </Label>
          <p id={`${id}-info`} className="text-muted-foreground mt-1 text-xs text-pretty break-words">
            {detail}
          </p>
        </div>
        <Switch id={id} aria-describedby={`${id}-info`} checked={on} disabled={disabled} onCheckedChange={onChange} />
      </div>
      {children}
    </li>
  );
}

function TestButton({ channel, sent }: { channel: "email" | "wa"; sent: string }) {
  const test = useSend(() => api.post("/me/notify/test", { channel }), [], sent);
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="justify-self-start"
      disabled={test.isPending}
      onClick={() => test.mutate(undefined)}
    >
      <Send /> {test.isPending ? "Mengirim…" : "Kirim percobaan"}
    </Button>
  );
}

/** "6281234567890" jadi "+62 812-3456-7890". */
function readablePhone(digits: string | null): string {
  if (!digits) return "";
  if (!digits.startsWith("62")) return `+${digits}`;
  const rest = digits.slice(2);
  return `+62 ${[rest.slice(0, 3), rest.slice(3, 7), rest.slice(7)].filter(Boolean).join("-")}`;
}

/** Orang sering menulis nomornya tanpa 0 di depan. Tanpa ini, "812…" terbaca sebagai nomor Jepang. */
const withCountryCode = (phone: string) => (phone.startsWith("8") ? `0${phone}` : phone);
