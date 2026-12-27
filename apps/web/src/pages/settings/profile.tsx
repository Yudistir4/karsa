import { useState } from "react";
import { Field, Section, Segmented } from "@/components/form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import { accessSummary } from "@/lib/permissions";
import { isStaff, useMe, useSend } from "@/lib/queries";
import { TEXT_SIZES, useTextSize, type TextSize } from "@/lib/text-size";

const SIZE_LABEL: Record<TextSize, string> = { kecil: "Kecil", normal: "Normal", besar: "Besar", terbesar: "Terbesar" };

function TextSizeSetting() {
  const { size, setSize } = useTextSize();
  return (
    <Section title="Ukuran huruf" description="Hanya berlaku di perangkat ini, jadi di HP dan di komputer boleh berbeda.">
      <Segmented
        label="Ukuran huruf"
        value={size}
        onChange={setSize}
        options={TEXT_SIZES.map((value) => ({ value, label: SIZE_LABEL[value] }))}
        className="w-full max-w-md"
      />
    </Section>
  );
}

export function Profile() {
  const me = useMe();
  const [name, setName] = useState(me.name);
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const saveName = useSend((input: { name: string }) => api.patch("/me", input), ["state", "people", "members"], "Nama disimpan");
  const savePassword = useSend(
    (input: { currentPassword: string; newPassword: string }) => api.patch("/me", input),
    ["tokens"],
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
          <Field label="Peran" hint={me.external ? null : accessSummary(me)}>
            {(id) => <Input id={id} value={me.roleName} disabled />}
          </Field>
          <Button type="submit" className="justify-self-start" disabled={!name.trim() || name === me.name || saveName.isPending}>
            Simpan
          </Button>
        </form>
      </Section>
      <TextSizeSetting />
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
          <Field label="Kata sandi baru" hint={`Minimal 8 huruf. Setelah diganti, perangkat lain harus masuk ulang${isStaff(me) ? " dan kunci asisten AI perlu dibuat lagi" : ""}.`}>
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
