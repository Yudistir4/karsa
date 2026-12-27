import type { ApiToken } from "@karsa/shared";
import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { LoadError, Skeleton } from "@/components/common";
import { useConfirm } from "@/components/confirm";
import { CopyField, Section } from "@/components/form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import { ago } from "@/lib/format";
import { useSend, useTokens } from "@/lib/queries";

export function Mcp() {
  const { data: tokens, error, refetch } = useTokens();
  const [name, setName] = useState("");
  const create = useSend((input: { name: string }) => api.post<{ token: string; url: string }>("/tokens", input), ["tokens"]);
  const remove = useSend((id: string) => api.delete(`/tokens/${id}`), ["tokens"], "Kunci dihapus");
  const confirm = useConfirm();
  const askRemove = async (token: ApiToken) => {
    const yes = await confirm({
      title: `Hapus kunci “${token.name}”?`,
      description: "Asisten yang memakainya langsung terputus. Kuncinya tidak bisa dikembalikan, tapi bisa dibuat yang baru.",
      action: "Hapus kunci",
      destructive: true,
    });
    if (!yes) return;
    // Kunci yang baru dibuat masih terpampang di atas. Setelah ada yang dihapus, jangan sampai orang menyalin kunci mati.
    remove.mutate(token.id, { onSuccess: () => create.reset() });
  };
  const made = create.data;
  return (
    <Section
      title="Sambungkan asisten AI"
      description="Dengan kunci ini, asisten seperti Claude (lewat MCP) bisa membuat proyek, mengatur tugas, mencatat waktu, dan mengajukan izin memakai aksesmu. Kalau peranmu berubah, akses kuncinya ikut berubah. Absen, keputusan izin, dan mengatur anggota sengaja tidak bisa dilakukan lewat asisten."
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
          <p className="text-[0.8125rem]">Salin sekarang. Kunci ini hanya terlihat sekali, dan siapa pun yang memegangnya bisa bertindak sebagai kamu.</p>
          <CopyField label="Alamat" value={made.url} />
          <CopyField label="Kunci" value={made.token} />
          <CopyField
            label="Perintah untuk Claude Code"
            value={`claude mcp add --transport http karsa ${made.url} --header "Authorization: Bearer ${made.token}"`}
          />
          <p className="text-muted-foreground text-xs text-pretty">
            Di aplikasi Claude, tambahkan konektor khusus dengan alamat di atas, pilih masuk dengan kunci API yang dikirim sebagai Authorization: Bearer, lalu tempel
            kuncinya.
          </p>
        </div>
      )}
      {error && !tokens && <LoadError error={error} retry={() => void refetch()} />}
      {!tokens && !error && <Skeleton className="h-20" />}
      {tokens?.length === 0 && !made && <p className="text-muted-foreground text-[0.8125rem]">Belum ada kunci.</p>}
      {tokens && tokens.length > 0 && (
        <ul className="divide-y rounded-lg border">
          {tokens.map((t) => (
            <li key={t.id} className="flex items-center gap-3 px-3 py-2 text-[0.8125rem]">
              <span className="min-w-0 flex-1 truncate font-medium">{t.name}</span>
              <span className="text-muted-foreground text-xs">{t.lastUsedAt ? `Dipakai ${ago(t.lastUsedAt)}` : "Belum pernah dipakai"}</span>
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={`Hapus kunci ${t.name}`}
                disabled={remove.isPending}
                onClick={() => void askRemove(t)}
              >
                <Trash2 />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}
