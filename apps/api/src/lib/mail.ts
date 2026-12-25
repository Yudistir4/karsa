import { createTransport } from "nodemailer";
import { MaybeSentError } from "./errors.ts";

export interface Mailer {
  send(message: { to: string; subject: string; text: string }): Promise<void>;
}

const TIMEOUT_MS = 15_000;

const ENTITIES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

/** Hanya baris yang isinya cuma alamat yang jadi link, jadi teks buatan orang lain tidak bisa menyelipkan link. */
export function toHtml(text: string): string {
  const lines = text.split("\n").map((line) => {
    const safe = line.replace(/[&<>"']/g, (letter) => ENTITIES[letter]!);
    return /^https?:\/\/\S+$/.test(line) ? `<a href="${safe}">${safe}</a>` : safe;
  });
  return `<div style="font-family:sans-serif;font-size:15px;line-height:1.6">${lines.join("<br>\n")}</div>`;
}

export function openMailer({ url, from }: { url: string; from: string }): Mailer {
  // Alamatnya memuat kata sandi, jadi pesan kesalahannya tidak boleh menampilkannya.
  if (!URL.canParse(url) || !/^smtps?:$/.test(new URL(url).protocol))
    throw new Error("SMTP_URL tidak bisa dibaca. Contoh yang benar ada di docs/pemberitahuan.md");
  const transport = createTransport({
    url,
    dnsTimeout: TIMEOUT_MS,
    connectionTimeout: TIMEOUT_MS,
    greetingTimeout: TIMEOUT_MS,
    socketTimeout: TIMEOUT_MS,
  });
  return {
    async send({ to, subject, text }) {
      await transport
        .sendMail({
          from,
          to: { name: "", address: to },
          subject,
          text,
          html: toHtml(text),
          disableFileAccess: true,
          disableUrlAccess: true,
        })
        .catch((err: Error & { code?: string; timeoutType?: string }) => {
          // Sudah tersambung tapi jawabannya tidak datang: suratnya mungkin sudah diterima.
          if (err.code === "ETIMEDOUT" && err.timeoutType === "SOCKET_TIMEOUT") throw new MaybeSentError(err.message);
          throw err;
        });
    },
  };
}
