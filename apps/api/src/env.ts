import { existsSync } from "node:fs";
import { resolve } from "node:path";

const root = process.env.KARSA_ROOT ?? resolve(import.meta.dirname, "../../..");
if (existsSync(resolve(root, ".env"))) process.loadEnvFile(resolve(root, ".env"));

const port = Number(process.env.PORT ?? 4400);
/** Saat pengembangan, halamannya disajikan Vite di port lain. */
const localUrl = `http://localhost:${process.argv.includes("--dev") ? 5400 : port}`;

/** Semua terisi, atau null. Terisi sebagian berarti salah pasang, jadi server menolak jalan. */
function group<K extends string>(label: string, names: Record<K, string>): Record<K, string> | null {
  const keys = Object.keys(names) as K[];
  const filled = keys.filter((k) => process.env[names[k]]);
  if (!filled.length) return null;
  const missing = keys.filter((k) => !filled.includes(k)).map((k) => names[k]);
  if (missing.length) throw new Error(`Pengaturan ${label} belum lengkap. Yang masih kosong: ${missing.join(", ")}`);
  return Object.fromEntries(keys.map((k) => [k, process.env[names[k]]!])) as Record<K, string>;
}
function positive(name: string, fallback: number): number {
  const value = Number(process.env[name] || fallback);
  if (!(value > 0)) throw new Error(`${name} harus angka lebih dari 0`);
  return value;
}

const r2 = group("Cloudflare R2", {
  accountId: "R2_ACCOUNT_ID",
  accessKeyId: "R2_ACCESS_KEY_ID",
  secretAccessKey: "R2_SECRET_ACCESS_KEY",
  bucket: "R2_BUCKET",
});

export const env = {
  root,
  port,
  host: process.env.HOST ?? "127.0.0.1",
  /** Kosong = pakai PGlite (Postgres di dalam folder .data), cocok untuk satu komputer. */
  databaseUrl: process.env.DATABASE_URL || null,
  dataDir: process.env.DATA_DIR ?? resolve(root, ".data/pglite"),
  /** Alamat yang dibuka orang. Kalau https, cookie login hanya dikirim lewat https. */
  appUrl: process.env.APP_URL ?? localUrl,
  /** Isi 1 hanya kalau server ada di belakang proxy sendiri. */
  trustProxy: process.env.TRUST_PROXY === "1",
  /** Wajib di alamat umum: tanpa ini, siapa pun yang membuka duluan bisa jadi pemilik. */
  setupCode: process.env.SETUP_CODE || null,

  /** Berkas lampiran disimpan di sini selama R2 belum diisi. */
  filesDir: process.env.FILES_DIR ?? resolve(root, ".data/berkas"),
  /** `endpoint` hanya diisi untuk bucket di wilayah khusus, atau R2 tiruan di komputer sendiri. */
  r2: r2 && { ...r2, endpoint: process.env.R2_ENDPOINT || null },
  maxFileBytes: positive("MAX_FILE_MB", 100) * 1024 ** 2,
  storageLimitBytes: positive("STORAGE_LIMIT_GB", 5) * 1024 ** 3,

  mail: group("email", { url: "SMTP_URL", from: "MAIL_FROM" }),
  waha: group("WhatsApp", { url: "WAHA_URL", key: "WAHA_KEY", session: "WAHA_SESSION" }),
};
export type EnvConfig = typeof env;
