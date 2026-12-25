/**
 * Server tujuan pemasangan, dibaca dari deploy/tujuan.env yang tidak ikut git (contohnya tujuan.contoh.env).
 * Yang sudah diisi di terminal didahulukan.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";

const file = join(import.meta.dirname, "tujuan.env");
if (existsSync(file)) process.loadEnvFile(file);
if (!process.env.SERVER) {
  console.error("Server tujuannya belum diisi. Salin deploy/tujuan.contoh.env jadi deploy/tujuan.env, lalu isi.");
  process.exit(1);
}
export const SERVER = process.env.SERVER;
