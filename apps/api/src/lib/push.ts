/** Mengirim notifikasi ke browser (Web Push). Isinya disandi di sini, jadi perantaranya di Google, Apple, atau Mozilla tidak bisa membacanya. */
import { createCipheriv, createECDH, createPrivateKey, generateKeyPairSync, hkdfSync, randomBytes, sign, type JsonWebKey } from "node:crypto";

/** Alamat dan kunci yang dibuat browsernya saat orangnya mengizinkan notifikasi. */
export interface PushTarget {
  endpoint: string;
  p256dh: string;
  auth: string;
}
export interface PushMessage {
  title: string;
  body: string;
  /** Halaman yang dibuka kalau diketuk. */
  link: string;
  /** Yang tandanya sama saling menggantikan di layar. */
  tag: string;
}
/**
 * "hilang" = izinnya sudah dicabut di perangkatnya, jadi alamatnya tidak akan pernah dipakai lagi. `fresh` untuk alamat yang
 * baru saja dibuat: layanannya kadang belum mengenalnya selama beberapa detik, jadi ditunggu dulu.
 */
export type PushSend = (key: string, target: PushTarget, message: PushMessage, ttlSeconds: number, fresh?: boolean) => Promise<"terkirim" | "hilang">;

const HOSTS = ["googleapis.com", "google.com", "push.apple.com", "push.services.mozilla.com", "notify.windows.com"];
/** Server hanya boleh disuruh menghubungi layanan notifikasi browser, bukan alamat sembarang. */
export function isPushService(endpoint: string): boolean {
  if (!URL.canParse(endpoint)) return false;
  const { protocol, hostname, port, username } = new URL(endpoint);
  return protocol === "https:" && !port && !username && HOSTS.some((host) => hostname === host || hostname.endsWith(`.${host}`));
}

const decode = (text: string) => Buffer.from(text, "base64url");
const derive = (secret: Buffer, salt: Buffer, info: Buffer | string, length: number) => Buffer.from(hkdfSync("sha256", secret, salt, info, length));

/** Sandi aes128gcm menurut RFC 8291. `fixed` hanya untuk mencocokkan dengan contoh di RFC-nya. */
export function encrypt(text: string, { p256dh, auth }: Pick<PushTarget, "p256dh" | "auth">, fixed?: { privateKey: Buffer; salt: Buffer }): Buffer {
  const own = createECDH("prime256v1");
  if (fixed) own.setPrivateKey(fixed.privateKey);
  else own.generateKeys();
  const salt = fixed?.salt ?? randomBytes(16);
  const theirs = decode(p256dh);
  const info = Buffer.concat([Buffer.from("WebPush: info\0"), theirs, own.getPublicKey()]);
  const secret = derive(own.computeSecret(theirs), decode(auth), info, 32);
  const cipher = createCipheriv(
    "aes-128-gcm",
    derive(secret, salt, "Content-Encoding: aes128gcm\0", 16),
    derive(secret, salt, "Content-Encoding: nonce\0", 12),
  );
  const size = Buffer.alloc(5);
  size.writeUInt32BE(4096);
  size.writeUInt8(own.getPublicKey().length, 4);
  // Angka 2 di ujung berarti ini potongan terakhir.
  return Buffer.concat([salt, size, own.getPublicKey(), cipher.update(text), cipher.update(Buffer.of(2)), cipher.final(), cipher.getAuthTag()]);
}

/** Kunci pengenal server. Dibuat sekali, lalu setiap perangkat terikat ke kunci itu. */
export const newPushKey = (): string => JSON.stringify(generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey.export({ format: "jwk" }));
export function publicKeyOf(key: string): string {
  const { x, y } = JSON.parse(key) as { x: string; y: string };
  return Buffer.concat([Buffer.of(4), decode(x), decode(y)]).toString("base64url");
}

const HALF_DAY = 12 * 3600;
const TIMEOUT_MS = 10_000;
const FRESH_PAUSES_MS = [500, 1000, 2000, 4000];

export function openPush(appUrl: string): PushSend {
  // Layanannya meminta alamat https yang bisa dihubungi kalau kirimannya bermasalah.
  const contact = appUrl.startsWith("https://") ? appUrl : "https://example.com";
  return async (key, { endpoint, ...keys }, message, ttlSeconds, fresh = false) => {
    if (!isPushService(endpoint)) throw new Error("Bukan alamat layanan notifikasi");
    const claims = { aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + HALF_DAY, sub: contact };
    const unsigned = [{ typ: "JWT", alg: "ES256" }, claims].map((part) => Buffer.from(JSON.stringify(part)).toString("base64url")).join(".");
    const privateKey = createPrivateKey({ key: JSON.parse(key) as JsonWebKey, format: "jwk" });
    const signature = sign("sha256", Buffer.from(unsigned), { key: privateKey, dsaEncoding: "ieee-p1363" }).toString("base64url");
    const send = () =>
      fetch(endpoint, {
        method: "POST",
        headers: {
          Authorization: `vapid t=${unsigned}.${signature}, k=${publicKeyOf(key)}`,
          "Content-Encoding": "aes128gcm",
          "Content-Type": "application/octet-stream",
          TTL: String(ttlSeconds),
          Urgency: "high",
        },
        body: new Uint8Array(encrypt(JSON.stringify(message), keys)),
        redirect: "error",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    for (const pause of fresh ? [...FRESH_PAUSES_MS, null] : [null]) {
      // Gangguan sesaat dicoba sekali lagi. Lebih dari itu pengingatnya keburu basi.
      let res = await send().catch(() => null);
      if (!res || res.status >= 500) res = await send();
      await res.body?.cancel();
      if (res.ok) return "terkirim";
      if (res.status !== 404 && res.status !== 410) throw new Error(`Layanan notifikasi menolak (${res.status})`);
      if (pause) await new Promise((resolve) => setTimeout(resolve, pause));
    }
    return "hilang";
  };
}
