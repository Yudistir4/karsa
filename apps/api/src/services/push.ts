import { pushDeviceInput } from "@karsa/shared";
import { and, eq, gt } from "drizzle-orm";
import { requireStaff, type Ctx } from "../context.ts";
import type { Db } from "../db.ts";
import { AppError, parse, safeError } from "../lib/errors.ts";
import { isPushService, newPushKey, publicKeyOf, type PushMessage, type PushSend } from "../lib/push.ts";
import { pushDevices, secrets, sessions } from "../schema.ts";
import { limit } from "./notify-prefs.ts";

const KEY = "push";

async function serverKey(db: Db): Promise<string> {
  const read = async () => (await db.select().from(secrets).where(eq(secrets.key, KEY)))[0]?.value;
  const existing = await read();
  if (existing) return existing;
  await db.insert(secrets).values({ key: KEY, value: newPushKey() }).onConflictDoNothing();
  return (await read())!;
}
export const pushPublicKey = async (db: Db): Promise<string> => publicKeyOf(await serverKey(db));

const GREETING: PushMessage = {
  title: "Pengingat sudah menyala",
  body: "Sesi yang mau mulai dan tenggat hari ini muncul di sini.",
  link: "/jadwal",
  tag: "pengingat-menyala",
};

/**
 * Perangkatnya terikat ke sesi masuknya. Jadi begitu orangnya keluar, dikeluarkan, atau mengganti kata sandi, perangkat itu
 * berhenti menerima judul tugasnya.
 */
export async function saveDevice(ctx: Ctx, send: PushSend, sessionHash: string, input: unknown): Promise<void> {
  requireStaff(ctx);
  const { endpoint, keys, greet } = parse(pushDeviceInput, input);
  if (!isPushService(endpoint)) throw new AppError(400, "Browser ini belum bisa menerima pengingat");
  const device = { endpoint, ...keys };
  if (greet) {
    limit(`pengingat|${ctx.user.id}`, ctx.now.getTime(), 10, 10 * 60_000, "Terlalu sering dinyalakan. Coba lagi 10 menit lagi.");
    // Disimpan hanya kalau percobaannya diterima, supaya yang tertulis menyala memang menyala.
    const result = await send(await serverKey(ctx.db), device, GREETING, 60, true).catch((err: unknown) => {
      console.error("Pengingat percobaan gagal:", safeError(err));
      return "gagal";
    });
    if (result === "hilang") console.error("Pengingat percobaan gagal: alamatnya tidak dikenal layanan notifikasi");
    if (result !== "terkirim") throw new AppError(502, "Pengingatnya belum bisa dikirim ke perangkat ini. Coba lagi sebentar.");
  }
  await ctx.db.transaction(async (tx) => {
    await tx.delete(pushDevices).where(eq(pushDevices.endpoint, endpoint));
    const row = { ...device, userId: ctx.user.id };
    await tx.insert(pushDevices).values({ ...row, sessionHash }).onConflictDoUpdate({ target: pushDevices.sessionHash, set: row });
  });
}

export async function dropDevice(ctx: Ctx, sessionHash: string): Promise<void> {
  await ctx.db.delete(pushDevices).where(eq(pushDevices.sessionHash, sessionHash));
}

export type Device = typeof pushDevices.$inferSelect;
export async function activeDevices(db: Db, now: Date): Promise<Device[]> {
  const rows = await db
    .select({ device: pushDevices })
    .from(pushDevices)
    .innerJoin(sessions, and(eq(sessions.tokenHash, pushDevices.sessionHash), gt(sessions.expiresAt, now)));
  return rows.map((r) => r.device);
}

/** Satu perangkat yang gagal tidak menahan yang lain, dan yang izinnya sudah dicabut dihapus. */
export async function pushTo(db: Db, send: PushSend, devices: Device[], message: PushMessage, ttlSeconds: number): Promise<void> {
  const key = await serverKey(db);
  await Promise.all(
    devices.map(async (device) => {
      try {
        const result = await send(key, device, message, ttlSeconds);
        if (result === "hilang") await db.delete(pushDevices).where(eq(pushDevices.endpoint, device.endpoint));
      } catch (err) {
        console.error("Pengingat gagal dikirim:", safeError(err));
      }
    }),
  );
}
