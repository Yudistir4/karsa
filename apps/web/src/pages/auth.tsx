import type { Role, SetupInput } from "@karsa/shared";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useParams } from "@tanstack/react-router";
import { useState, type FormEvent, type ReactNode } from "react";
import { EmptyState, Skeleton } from "@/components/common";
import { Field } from "@/components/form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import { ROLE_LABEL } from "@/lib/format";

function Frame({ title, description, children }: { title: string; description: ReactNode; children: ReactNode }) {
  return (
    <main className="flex min-h-full items-center justify-center p-4">
      <div className="bg-background w-full max-w-sm rounded-xl border p-6 sm:p-8">
        <img src="/icon.svg" alt="" className="size-9" />
        <h1 className="mt-5 text-xl font-semibold tracking-tight text-balance">{title}</h1>
        <p className="text-muted-foreground mt-1 text-[13px] text-pretty">{description}</p>
        <div className="mt-6">{children}</div>
      </div>
    </main>
  );
}

/** Kirim formulir, lalu muat ulang supaya semua data diambil dengan akun yang baru masuk. */
function useSignIn(path: string, target?: string) {
  return useMutation({
    mutationFn: (input: object) => api.post(path, input),
    onSuccess: () => (target ? location.assign(target) : location.reload()),
  });
}

const values = (e: FormEvent<HTMLFormElement>) => {
  e.preventDefault();
  return Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
};

function FormError({ error }: { error: Error | null }) {
  return error ? (
    <p role="alert" className="text-destructive text-[13px]">
      {error.message}
    </p>
  ) : null;
}

const NewPassword = () => (
  <Field label="Kata sandi" hint="Minimal 8 huruf.">
    {(id) => <Input id={id} name="password" type="password" autoComplete="new-password" minLength={8} required />}
  </Field>
);

export function SetupPage() {
  const send = useSignIn("/auth/setup");
  return (
    <Frame title="Siapkan tempat kerja timmu" description="Akun pertama ini jadi pemilik. Anggota lain diundang setelahnya.">
      <form className="grid gap-4" onSubmit={(e) => send.mutate(values(e) as unknown as SetupInput)}>
        <Field label="Nama tim atau perusahaan">{(id) => <Input id={id} name="workspaceName" required maxLength={60} autoFocus />}</Field>
        <Field label="Namamu">{(id) => <Input id={id} name="name" autoComplete="name" required maxLength={80} />}</Field>
        <Field label="Email">{(id) => <Input id={id} name="email" type="email" autoComplete="email" required />}</Field>
        <NewPassword />
        <FormError error={send.error} />
        <Button type="submit" disabled={send.isPending}>
          Mulai
        </Button>
      </form>
    </Frame>
  );
}

export function LoginPage({ workspaceName }: { workspaceName: string }) {
  const send = useSignIn("/auth/login");
  return (
    <Frame title={`Masuk ke ${workspaceName}`} description="Pakai email dan kata sandi yang kamu daftarkan.">
      <form className="grid gap-4" onSubmit={(e) => send.mutate(values(e))}>
        <Field label="Email">{(id) => <Input id={id} name="email" type="email" autoComplete="email" required autoFocus />}</Field>
        <Field label="Kata sandi" hint="Lupa kata sandi? Minta admin timmu membuatkan yang baru.">
          {(id) => <Input id={id} name="password" type="password" autoComplete="current-password" required />}
        </Field>
        <FormError error={send.error} />
        <Button type="submit" disabled={send.isPending}>
          Masuk
        </Button>
      </form>
    </Frame>
  );
}

export function InvitePage() {
  const { token } = useParams({ from: "/undangan/$token" });
  const [email, setEmail] = useState<string | null>(null);
  const { data: invite, error } = useQuery({
    queryKey: ["invite", token],
    queryFn: () => api.get<{ email: string | null; role: Role; workspaceName: string }>(`/invite/${token}`),
    retry: false,
  });
  const send = useSignIn(`/invite/${token}`, "/");
  if (error) return <EmptyState title="Undangan tidak bisa dipakai">{error.message}</EmptyState>;
  if (!invite) return <Skeleton className="m-auto mt-24 h-80 max-w-sm" />;
  return (
    <Frame
      title={`Gabung ke ${invite.workspaceName}`}
      description={invite.role === "client" ? "Kamu diundang untuk memantau proyekmu." : `Kamu diundang sebagai ${ROLE_LABEL[invite.role].toLowerCase()}.`}
    >
      <form className="grid gap-4" onSubmit={(e) => send.mutate(values(e))}>
        <Field label="Namamu">{(id) => <Input id={id} name="name" autoComplete="name" required maxLength={80} autoFocus />}</Field>
        <Field label="Email">
          {(id) => (
            <Input
              id={id}
              name="email"
              type="email"
              autoComplete="email"
              required
              readOnly={invite.email !== null}
              value={invite.email ?? email ?? ""}
              onChange={(e) => setEmail(e.target.value)}
            />
          )}
        </Field>
        <NewPassword />
        <FormError error={send.error} />
        <Button type="submit" disabled={send.isPending}>
          Gabung
        </Button>
      </form>
    </Frame>
  );
}
