import { notifyPrefsInput, notifyTestInput, phoneCodeInput, phoneInput, type NotifyPrefs } from "@karsa/shared";
import { and, eq, isNull } from "drizzle-orm";
import { randomInt } from "node:crypto";
import type { Ctx } from "../context.ts";
import { AppError, parse } from "../lib/errors.ts";
import type { AppOptions } from "../routes/env.ts";
import { notifications, users } from "../schema.ts";

type Channels = Pick<AppOptions, "mailer" | "whatsapp">;

const NOT_READY = {
  email: "Email belum dipasang di server. Minta admin menyiapkannya dulu.",
  wa: "WhatsApp belum dipasang di server. Minta admin menyiapkannya dulu.",
};
const NO_PHONE = "Isi nomor WhatsApp dulu";

export async function getNotifyPrefs(ctx: Ctx, { mailer, whatsapp }: Channels): Promise<NotifyPrefs> {
  const [row] = await ctx.db
    .select({ phone: users.phone, notifyEmail: users.notifyEmail, notifyWa: users.notifyWa })
    .from(users)
    .where(eq(users.id, ctx.user.id));
  return { ...row!, emailReady: Boolean(mailer), waReady: Boolean(whatsapp) };
}

export async function updateNotifyPrefs(ctx: Ctx, channels: Channels, input: unknown): Promise<NotifyPrefs> {
  const data = parse(notifyPrefsInput, input);
  const me = eq(users.id, ctx.user.id);
  await ctx.db.transaction(async (tx) => {
    // Barisnya dikunci, supaya menghapus nomor dan menyalakan WhatsApp bersamaan tidak berakhir menyala tanpa nomor.
    const [current] = await tx.select().from(users).where(me).for("update");
    const phone = data.phone === undefined ? current!.phone : null;
    if (data.notifyWa && !phone) throw new AppError(400, NO_PHONE);
    const next = {
      phone,
      notifyEmail: data.notifyEmail ?? current!.notifyEmail,
      notifyWa: phone !== null && (data.notifyWa ?? current!.notifyWa),
    };
    const emailOn = next.notifyEmail && !current!.notifyEmail;
    const waOn = next.notifyWa && !current!.notifyWa;
    if (emailOn && !channels.mailer) throw new AppError(409, NOT_READY.email);
    if (waOn && !channels.whatsapp) throw new AppError(409, NOT_READY.wa);
    await tx.update(users).set(next).where(me);

    // Kabar dari sebelum salurannya dinyalakan dianggap sudah terkirim, supaya tidak menyusul semuanya.
    const mine = eq(notifications.userId, ctx.user.id);
    if (emailOn) await tx.update(notifications).set({ emailedAt: ctx.now }).where(and(mine, isNull(notifications.emailedAt)));
    if (waOn) await tx.update(notifications).set({ waSentAt: ctx.now }).where(and(mine, isNull(notifications.waSentAt)));
  });
  return getNotifyPrefs(ctx, channels);
}

const TEN_MINUTES = 10 * 60_000;
const DAY = 24 * 3_600_000;
const sent = new Map<string, number[]>();

/** Tolak kalau `key` sudah `max` kali dalam `windowMs` terakhir. */
export function limit(key: string, now: number, max: number, windowMs: number, message: string): void {
  const recent = (sent.get(key) ?? []).filter((at) => at > now - windowMs);
  if (recent.length >= max) throw new AppError(429, message);
  sent.set(key, [...recent, now]);
}

interface PendingPhone {
  phone: string;
  code: string;
  until: number;
  tries: number;
}
const MAX_TRIES = 5;
/** Nomor yang menunggu kodenya. Cukup di memori: kalau server menyala ulang, orangnya tinggal minta kode lagi. */
const pending = new Map<string, PendingPhone>();

/**
 * Kirim kode ke nomor yang mau dipakai. Nomornya baru tersimpan setelah kodenya benar, jadi salah ketik tidak
 * mengirim kabar tim ke orang lain, dan nomor kantor tidak bisa dipakai mengirimi orang asing.
 */
export async function requestPhone(ctx: Ctx, { whatsapp }: Channels, input: unknown): Promise<void> {
  const { phone } = parse(phoneInput, input);
  if (!whatsapp) throw new AppError(409, NOT_READY.wa);
  const now = ctx.now.getTime();
  limit(`kode|${ctx.user.id}`, now, 3, TEN_MINUTES, "Sudah minta kode 3 kali. Coba lagi 10 menit lagi.");
  limit(`kode-harian|${ctx.user.id}`, now, 6, DAY, "Sudah terlalu sering minta kode hari ini. Coba lagi besok.");
  limit(`kode-nomor|${phone}`, now, 4, DAY, "Nomor itu sudah terlalu sering dikirimi kode. Coba lagi besok.");
  const code = String(randomInt(1_000_000)).padStart(6, "0");
  pending.set(ctx.user.id, { phone, code, until: now + TEN_MINUTES, tries: 0 });
  await deliver("kode WhatsApp", () =>
    whatsapp.send({ phone, text: `Kode Karsa: ${code}\n\nBerlaku 10 menit. Abaikan pesan ini kalau kamu tidak memintanya.` }),
  );
}

export async function confirmPhone(ctx: Ctx, channels: Channels, input: unknown): Promise<NotifyPrefs> {
  const { code } = parse(phoneCodeInput, input);
  const wanted = pending.get(ctx.user.id);
  if (!wanted || wanted.until < ctx.now.getTime()) throw new AppError(410, "Kodenya sudah tidak berlaku. Minta kode baru.");
  if (++wanted.tries > MAX_TRIES) {
    pending.delete(ctx.user.id);
    throw new AppError(429, "Kodenya sudah salah 5 kali. Minta kode baru.");
  }
  if (wanted.code !== code) throw new AppError(400, "Kodenya salah");
  pending.delete(ctx.user.id);
  await ctx.db.update(users).set({ phone: wanted.phone }).where(eq(users.id, ctx.user.id));
  return getNotifyPrefs(ctx, channels);
}

async function deliver(what: string, send: () => Promise<void>): Promise<void> {
  try {
    await send();
  } catch (err) {
    console.error(`Pengiriman ${what} gagal:`, err instanceof Error ? err.message : err);
    throw new AppError(502, "Pesannya gagal dikirim. Coba lagi sebentar, atau minta admin memeriksa pengaturan server.");
  }
}

/** Pesan percobaan, hanya ke alamat atau nomor milik yang meminta. */
export async function sendTest(ctx: Ctx, { mailer, whatsapp }: Channels, input: unknown): Promise<void> {
  const { channel } = parse(notifyTestInput, input);
  const { email, phone } = ctx.user;
  const text = "Ini pesan percobaan. Pemberitahuan dari Karsa sudah bisa sampai ke sini.";
  let send: () => Promise<void>;
  if (channel === "email") {
    if (!mailer) throw new AppError(409, NOT_READY.email);
    send = () => mailer.send({ to: email, subject: "Pesan percobaan dari Karsa", text });
  } else {
    if (!whatsapp) throw new AppError(409, NOT_READY.wa);
    if (!phone) throw new AppError(409, NO_PHONE);
    send = () => whatsapp.send({ phone, text });
  }
  limit(`percobaan|${ctx.user.id}`, ctx.now.getTime(), 3, TEN_MINUTES, "Sudah dicoba 3 kali. Coba lagi 10 menit lagi.");
  await deliver(`percobaan ${channel}`, send);
}
