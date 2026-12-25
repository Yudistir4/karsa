import type { NotifyPrefs, NotifyPrefsInput } from "@karsa/shared";
import { Send } from "lucide-react";
import { useState, type ReactNode } from "react";
import { LoadError, Skeleton } from "@/components/common";
import { Field, Section } from "@/components/form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { api } from "@/lib/api";
import { useMe, useNotifyPrefs, useSend } from "@/lib/queries";

export function NotificationSettings() {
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
  useSend((input: NotifyPrefsInput) => api.patch<NotifyPrefs>("/me/notify", input), ["notify-prefs"], success);

function EmailRow({ prefs }: { prefs: NotifyPrefs }) {
  const me = useMe();
  const save = useSavePrefs();
  return (
    <Row
      id="kabar-email"
      name="Email"
      detail={prefs.emailReady ? `Dikirim ke ${me.email}` : "Email belum disiapkan di server. Admin perlu memasangnya dulu."}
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
  const [phone, setPhone] = useState(saved);
  const save = useSavePrefs();
  const savePhone = useSavePrefs(phone.trim() ? "Nomor disimpan" : "Nomor dihapus");
  const changed = phone.trim() !== saved;
  let detail = "Isi dan simpan nomormu dulu, baru bisa dinyalakan.";
  if (!prefs.waReady) detail = "WhatsApp belum disiapkan di server. Admin perlu memasangnya dulu.";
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
      {(prefs.waReady || saved) && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            savePhone.mutate({ phone: withCountryCode(phone) }, { onSuccess: (next) => setPhone(readablePhone(next.phone)) });
          }}
        >
          <Field
            label="Nomor WhatsApp"
            hint={prefs.notifyWa && !phone.trim() ? "Kalau nomornya dihapus, WhatsApp ikut mati." : undefined}
          >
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
                <Button type="submit" variant="outline" disabled={!changed || savePhone.isPending}>
                  Simpan
                </Button>
              </div>
            )}
          </Field>
        </form>
      )}
      {prefs.waReady && saved && <TestButton channel="wa" sent={`Terkirim ke ${saved}`} disabled={changed} />}
    </Row>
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
  detail: string;
  on: boolean;
  disabled: boolean;
  onChange: (on: boolean) => void;
  children: ReactNode;
}) {
  return (
    <li className="grid gap-3 p-4">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <Label htmlFor={id} className="text-[13px]">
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

function TestButton({ channel, sent, disabled = false }: { channel: "email" | "wa"; sent: string; disabled?: boolean }) {
  const test = useSend(() => api.post("/me/notify/test", { channel }), [], sent);
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="justify-self-start"
      disabled={disabled || test.isPending}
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
function withCountryCode(typed: string): string | null {
  const phone = typed.trim();
  if (!phone) return null;
  return phone.startsWith("8") ? `0${phone}` : phone;
}
