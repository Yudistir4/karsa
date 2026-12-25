export interface WhatsApp {
  send(message: { phone: string; text: string }): Promise<void>;
}

const TIMEOUT_MS = 15_000;

/** Lewat WAHA, server yang menghubungkan nomor WhatsApp biasa. */
export function openWhatsApp({ url, key, session }: { url: string; key: string; session: string }): WhatsApp {
  if (!URL.canParse(url) || !/^https?:$/.test(new URL(url).protocol))
    throw new Error("WAHA_URL tidak bisa dibaca. Contoh yang benar ada di docs/pemberitahuan.md");
  const endpoint = `${url.replace(/\/+$/, "")}/api/sendText`;
  return {
    async send({ phone, text }) {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Api-Key": key },
        body: JSON.stringify({ session, chatId: `${phone}@c.us`, text }),
        // Kuncinya tidak boleh ikut terbawa kalau server mengalihkan ke alamat lain.
        redirect: "manual",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      }).catch((err: unknown) => {
        // Pesan aslinya bisa memuat kunci, jadi hanya kode kesalahannya yang diteruskan.
        const { name, cause } = err as Error & { cause?: { code?: string } };
        throw new Error(`Server WhatsApp tidak menjawab (${cause?.code ?? name})`);
      });
      await res.body?.cancel();
      if (!res.ok) throw new Error(`Server WhatsApp menolak (${res.status})`);
    },
  };
}
