/**
 * node deploy/kirim.mjs
 * Bangun di komputer ini, kirim ke VPS, lalu nyalakan ulang. Yang dikirim hanya hasil jadi: tidak ada kode sumber dan .env.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";

const VPS = process.env.VPS ?? "root@contoh.com";
const DOMAIN = process.env.DOMAIN ?? "karsa.contoh.com";
const TARGET = "/opt/karsa";
process.chdir(resolve(import.meta.dirname, ".."));

const pnpm = (...args) => execFileSync("pnpm", args, { stdio: "inherit", shell: process.platform === "win32" });
const remote = (script, options = {}) => execFileSync("ssh", ["-o", "ConnectTimeout=15", VPS, script], { stdio: "inherit", ...options });

pnpm("typecheck");
pnpm("build");
rmSync("apps/api/dist", { recursive: true, force: true });
pnpm("--filter", "@karsa/api", "bundle");

// Dikecilkan sekarang, supaya server tidak perlu bekerja setiap kali halaman dibuka.
const dist = "apps/web/dist";
for (const name of readdirSync(dist, { recursive: true })) {
  const path = join(dist, name);
  if (!/\.(js|css|html|svg|json|webmanifest)$/.test(path) || statSync(path).size < 1400) continue;
  const content = readFileSync(path);
  writeFileSync(`${path}.gz`, gzipSync(content, { level: 9 }));
  writeFileSync(`${path}.br`, brotliCompressSync(content, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }));
}

const tar = spawnSync("tar", ["-czf", "-", "deploy", "apps/web/dist", "apps/api/dist", "apps/api/drizzle"], { maxBuffer: 2 ** 28 });
if (tar.status !== 0) throw new Error(String(tar.stderr));
console.log(`Kirim ${(tar.stdout.length / 2 ** 20).toFixed(1)} MB ke ${VPS}`);

remote(
  `set -eu; umask 077; mkdir -p ${TARGET}/pgdata ${TARGET}/berkas ${TARGET}/cadangan; cd ${TARGET}
  chown 70:70 pgdata cadangan; chown 1000:1000 berkas
  rm -rf app.baru; mkdir app.baru; (umask 022; tar -xzf - -C app.baru); chmod -R a+rX app.baru
  rm -rf app.lama; [ -d app ] && mv app app.lama; mv app.baru app; chmod 755 app
  cp app/deploy/docker-compose.yml docker-compose.yml
  printf 'DOMAIN=%s\n' '${DOMAIN}' > .env
  printf 'APP_URL=https://%s\n' '${DOMAIN}' > alamat.env
  [ -f pengaturan.env ] || cp app/deploy/pengaturan.contoh.env pengaturan.env
  if [ ! -f rahasia.env ]; then
    sandi=$(openssl rand -hex 24); kode=$(openssl rand -hex 12)
    printf 'POSTGRES_PASSWORD=%s\nDATABASE_URL=postgres://karsa:%s@karsa-db:5432/karsa\nSETUP_CODE=%s\n' "$sandi" "$sandi" "$kode" > rahasia.env
    echo "Link penyiapan pertama: https://${DOMAIN}/?kode=$kode"
  fi`,
  { input: tar.stdout, stdio: ["pipe", "inherit", "inherit"] },
);
remote(`cd ${TARGET} && docker compose up -d --build --quiet-pull --remove-orphans 2>&1 | tail -6`);

for (let attempt = 0; ; attempt++) {
  const res = await fetch(`https://${DOMAIN}/api/health`).catch(() => null);
  if (res?.ok) {
    console.log(`Hidup: https://${DOMAIN}`);
    break;
  }
  if (attempt === 40) {
    console.error(`Belum menjawab. Lihat: ssh ${VPS} docker logs karsa`);
    process.exit(1);
  }
  await new Promise((done) => setTimeout(done, 1500));
}
