/**
 * pnpm ambil-cadangan [folder]
 * Salin cadangan database dan lampiran dari VPS ke komputer ini. Yang sudah pernah disalin dilewati, dan tidak ada yang dihapus,
 * jadi salinannya tetap ada walau VPS-nya hilang atau isinya terhapus.
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";

const VPS = process.env.VPS ?? "root@contoh.com";
const SOURCE = "/opt/karsa";
const target = resolve(process.argv[2] ?? join(import.meta.dirname, "../.data/cadangan-vps"));
const ssh = (command) => ["-o", "ConnectTimeout=15", VPS, command];
mkdirSync(target, { recursive: true });

const listed = spawnSync("ssh", ssh(`cd ${SOURCE} && find cadangan berkas -type f ! -name '*.sementara' -printf '%T@ %p\\n'`), {
  encoding: "utf8",
  maxBuffer: 2 ** 28,
});
if (listed.status !== 0) throw new Error(`VPS tidak bisa dibaca. ${listed.stderr}`);
const files = listed.stdout
  .split("\n")
  .filter(Boolean)
  .map((line) => ({ at: Number(line.split(" ")[0]) * 1000, path: line.slice(line.indexOf(" ") + 1) }));

const missing = files.filter((f) => !existsSync(join(target, f.path)));
if (missing.length) {
  const send = spawn("ssh", ssh(`cd ${SOURCE} && tar -czf - -T -`), { stdio: ["pipe", "pipe", "inherit"] });
  const unpack = spawn("tar", ["-xzf", "-", "-C", target], { stdio: ["pipe", "inherit", "inherit"] });
  send.stdout.pipe(unpack.stdin);
  send.stdin.end(missing.map((f) => f.path).join("\n"));
  const codes = await Promise.all([send, unpack].map((p) => new Promise((done) => p.on("close", done))));
  if (codes.some(Boolean)) throw new Error("Penyalinan terputus. Jalankan lagi.");
}
console.log(`${missing.length} berkas baru disalin ke ${target}`);

const newest = Math.max(0, ...files.filter((f) => f.path.startsWith("cadangan/karsa-")).map((f) => f.at));
if (Date.now() - newest > 26 * 3_600_000) {
  console.error("Cadangan harian terakhir sudah lebih dari sehari. Lihat: ssh VPS docker logs karsa-cadangan");
  process.exit(1);
}
