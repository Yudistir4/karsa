import { localTime } from "@karsa/shared";
import { settings } from "../schema.ts";
import { deliver } from "../services/outbox.ts";
import type { JobOptions } from "./index.ts";

/** WhatsApp berbunyi di HP orang, jadi malam hari ditahan sampai pagi. */
const QUIET_FROM = "21:00";
const QUIET_UNTIL = "07:00";

export async function sendOutbox({ db, now, appUrl, mailer, whatsapp }: JobOptions): Promise<void> {
  if (!mailer && !whatsapp) return;
  const [row] = await db.select().from(settings);
  if (!row) return;
  const source = { db, now, appUrl, settings: row };

  if (mailer)
    await deliver(source, {
      name: "Email",
      sentAt: "emailedAt",
      atOnce: 4,
      pauseMs: 0,
      addressOf: (user) => (user.notifyEmail ? user.email : null),
      send: (to, { subject, text }) =>
        mailer.send({ to, subject, text: `${text}\n\nEmail ini bisa dimatikan di Karsa: Pengaturan, lalu Pemberitahuan.` }),
    });

  const time = localTime(now, row.timezone);
  if (whatsapp && time >= QUIET_UNTIL && time < QUIET_FROM)
    await deliver(source, {
      name: "WhatsApp",
      sentAt: "waSentAt",
      // Satu per satu dengan jeda: nomor yang mengirim beruntun gampang dianggap spam.
      atOnce: 1,
      pauseMs: 1000,
      addressOf: (user) => (user.notifyWa ? user.phone : null),
      send: (phone, { text }) => whatsapp.send({ phone, text }),
    });
}
