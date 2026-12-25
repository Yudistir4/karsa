import { MaybeSentError } from "./errors.ts";

export interface WhatsApp {
  send(message: { phone: string; text: string }): Promise<void>;
}

const TIMEOUT_MS = 15_000;
/** Belum sempat tersambung, jadi pasti belum terkirim. */
const NOT_CONNECTED = /^(ECONNREFUSED|ENOTFOUND|EAI_AGAIN|EHOSTUNREACH|ENETUNREACH|UND_ERR_CONNECT_TIMEOUT|.*CERT.*|ERR_TLS.*|ERR_SSL.*)$/;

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
        const code = cause?.code ?? name;
        const message = `Server WhatsApp tidak menjawab (${code})`;
        throw NOT_CONNECTED.test(code) ? new Error(message) : new MaybeSentError(message);
      });
      await res.body?.cancel();
      if (!res.ok) throw new Error(`Server WhatsApp menolak (${res.status})`);
    },
  };
}
