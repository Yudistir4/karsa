import { existsSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "../../..");
if (existsSync(resolve(root, ".env"))) process.loadEnvFile(resolve(root, ".env"));

export const env = {
  root,
  port: Number(process.env.PORT ?? 4400),
  host: process.env.HOST ?? "127.0.0.1",
  /** Kosong = pakai PGlite (Postgres di dalam folder .data), cocok untuk satu komputer. */
  databaseUrl: process.env.DATABASE_URL || null,
  dataDir: process.env.DATA_DIR ?? resolve(root, ".data/pglite"),
  /** Alamat yang dibuka orang. Kalau https, cookie login hanya dikirim lewat https. */
  appUrl: process.env.APP_URL ?? "http://localhost:5400",
  /** Isi 1 hanya kalau server ada di belakang proxy sendiri. */
  trustProxy: process.env.TRUST_PROXY === "1",
};
