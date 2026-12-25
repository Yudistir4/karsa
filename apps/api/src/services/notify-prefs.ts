import { notifyPrefsInput, notifyTestInput, type NotifyPrefs } from "@karsa/shared";
import { and, eq, isNull } from "drizzle-orm";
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
    const phone = data.phone === undefined ? current!.phone : data.phone;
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

const MAX_TESTS = 3;
const TEST_WINDOW_MS = 10 * 60_000;
const tests = new Map<string, number[]>();

function countTest(userId: string, now: number): void {
  const recent = (tests.get(userId) ?? []).filter((at) => at > now - TEST_WINDOW_MS);
  if (recent.length >= MAX_TESTS) throw new AppError(429, "Sudah dicoba 3 kali. Coba lagi 10 menit lagi.");
  tests.set(userId, [...recent, now]);
}

/** Pesan percobaan, hanya ke alamat atau nomor milik yang meminta. */
export async function sendTest(ctx: Ctx, { mailer, whatsapp }: Channels, input: unknown): Promise<void> {
  const { channel } = parse(notifyTestInput, input);
  const { email, phone, name } = ctx.user;
  const text = `Halo ${name}, ini pesan percobaan. Pemberitahuan dari Karsa sudah bisa sampai ke sini.`;
  let send: () => Promise<void>;
  if (channel === "email") {
    if (!mailer) throw new AppError(409, NOT_READY.email);
    send = () => mailer.send({ to: email, subject: "Pesan percobaan dari Karsa", text });
  } else {
    if (!whatsapp) throw new AppError(409, NOT_READY.wa);
    if (!phone) throw new AppError(409, NO_PHONE);
    send = () => whatsapp.send({ phone, text });
  }
  countTest(ctx.user.id, ctx.now.getTime());
  try {
    await send();
  } catch (err) {
    console.error(`Percobaan ${channel} gagal:`, err instanceof Error ? err.message : err);
    throw new AppError(502, "Pesannya gagal dikirim. Coba lagi sebentar, atau minta admin memeriksa pengaturan server.");
  }
}
