import { randomBytes, scrypt, timingSafeEqual, type ScryptOptions } from "node:crypto";
import { AppError } from "./errors.ts";

const OPTIONS: ScryptOptions = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

/** Mengolah sandi sengaja berat. Dibatasi dan antre, supaya banjir percobaan login tidak menghentikan pekerjaan lain. */
const AT_ONCE = 2;
const MAX_QUEUE = 24;
let working = 0;
const queue: (() => void)[] = [];

async function derive(password: string, salt: Buffer): Promise<Buffer> {
  if (queue.length >= MAX_QUEUE) throw new AppError(503, "Server sedang sibuk. Coba lagi sebentar.");
  if (working >= AT_ONCE) await new Promise<void>((resolve) => queue.push(resolve));
  else working++;
  try {
    return await new Promise((resolve, reject) =>
      scrypt(password.normalize("NFKC"), salt, 32, OPTIONS, (err, key) => (err ? reject(err) : resolve(key))),
    );
  } finally {
    // Gilirannya langsung diserahkan ke yang antre, jadi jumlah yang bekerja tetap.
    const next = queue.shift();
    if (next) next();
    else working--;
  }
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  return `scrypt$${salt.toString("base64")}$${(await derive(password, salt)).toString("base64")}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [, salt = "", key = ""] = stored.split("$");
  const expected = Buffer.from(key, "base64");
  const actual = await derive(password, Buffer.from(salt, "base64"));
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}
