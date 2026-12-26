/**
 * pnpm kirim
 * Bangun di komputer ini, kirim ke server, lalu ganti versi yang jalan. Yang dikirim hanya hasil jadi: tidak ada kode sumber dan .env.
 * Sebelum diganti, databasenya dicadangkan. Kalau versi barunya tidak sehat, versi lama dinyalakan lagi.
 *
 * Servernya diisi di deploy/tujuan.env. Alamat aplikasinya mengikuti yang sudah terpasang, kecuali DOMAIN diisi.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";
import { SERVER } from "./tujuan.mjs";

const TARGET = "/opt/karsa";
process.chdir(resolve(import.meta.dirname, ".."));

const pnpm = (...args) => execFileSync("pnpm", args, { stdio: "inherit", shell: process.platform === "win32" });
/** Skripnya dibaca bash dari stdin, jadi tanda kutipnya tidak diutak-atik terminal mana pun di jalan. Perintah di dalamnya diberi stdin kosong. */
function remote(script, { quiet = false } = {}) {
  const res = spawnSync("ssh", ["-o", "ConnectTimeout=15", SERVER, "bash -s"], {
    input: `set -euo pipefail; umask 077\njalan() {\n${script}\n}\njalan < /dev/null\n`,
    stdio: ["pipe", quiet ? "pipe" : "inherit", "inherit"],
    encoding: "utf8",
  });
  if (res.status !== 0) {
    console.error("Berhenti: perintah di server gagal.");
    process.exit(1);
  }
  return res.stdout?.trim() ?? "";
}

const [saved = "", savedOld = ""] = remote(
  `[ ! -f ${TARGET}/.env ] || { sed -n 's/^DOMAIN=//p' ${TARGET}/.env; sed -n 's/^DOMAIN_LAMA=//p' ${TARGET}/.env; }`,
  { quiet: true },
).split("\n");
const DOMAIN = process.env.DOMAIN || saved;
/** Alamat sebelumnya tetap dilayani, supaya link yang sudah dibagikan dan MCP yang sudah terhubung tidak putus. */
const DOMAIN_LAMA = (saved && saved !== DOMAIN ? saved : savedOld) || DOMAIN;
if (![DOMAIN, DOMAIN_LAMA].every((name) => /^[a-z0-9.-]+$/.test(name))) {
  console.error(DOMAIN ? `Alamat "${DOMAIN}" tidak bisa dipakai` : "Isi DOMAIN di deploy/tujuan.env dulu, misalnya karsa.contoh.com");
  process.exit(1);
}
console.log(`Alamat: https://${DOMAIN}${DOMAIN_LAMA === DOMAIN ? "" : `, dan alamat lama https://${DOMAIN_LAMA}`}`);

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

const tar = spawnSync("tar", ["-czf", "-", "--exclude=tujuan.env", "--exclude=pengaturan.env", "deploy", "apps/web/dist", "apps/api/dist", "apps/api/drizzle"], { maxBuffer: 2 ** 28 });
if (tar.status !== 0) throw new Error(String(tar.stderr));
console.log(`Kirim ${(tar.stdout.length / 2 ** 20).toFixed(1)} MB ke ${SERVER}`);
execFileSync(
  "ssh",
  [
    "-o",
    "ConnectTimeout=15",
    SERVER,
    `set -eu; umask 022; mkdir -p ${TARGET}; cd ${TARGET}; rm -rf app.baru; mkdir app.baru; tar -xzf - --no-same-owner -C app.baru; chmod -R a+rX app.baru`,
  ],
  { input: tar.stdout, stdio: ["pipe", "inherit", "inherit"] },
);

remote(`
cd ${TARGET}
mkdir -p pgdata berkas cadangan
chown 70:70 pgdata cadangan; chown 1000:1000 berkas

# Database dicadangkan dulu, dan versi yang sedang sehat ditandai supaya bisa dinyalakan lagi.
if [ "$(docker inspect -f '{{.State.Health.Status}}' karsa 2>/dev/null || true)" = healthy ]; then
  docker exec karsa-db pg_dump -U karsa -Fc karsa > cadangan/pasang-$(date +%F-%H%M%S).dump
  ls -1 cadangan/pasang-*.dump | sort -r | tail -n +6 | xargs -r rm -f
  docker tag "$(docker inspect -f '{{.Image}}' karsa)" karsa:sebelumnya
fi

rm -rf app; mv app.baru app
cp app/deploy/docker-compose.yml docker-compose.yml
printf 'DOMAIN=%s\\nDOMAIN_LAMA=%s\\n' '${DOMAIN}' '${DOMAIN_LAMA}' > .env
echo 'APP_URL=https://${DOMAIN}' > alamat.env
[ -f pengaturan.env ] || cp app/deploy/pengaturan.contoh.env pengaturan.env
if [ ! -f rahasia.env ]; then
  sandi=$(openssl rand -hex 24)
  printf 'POSTGRES_PASSWORD=%s\\nDATABASE_URL=postgres://karsa:%s@karsa-db:5432/karsa\\nSETUP_CODE=%s\\n' "$sandi" "$sandi" "$(openssl rand -hex 12)" > rahasia.env
fi

if ! docker compose up -d --build --wait --wait-timeout 120 --quiet-pull --remove-orphans > pasang.log 2>&1; then
  tail -n 15 pasang.log
  echo '--- catatan server ---'
  docker logs --tail 25 karsa 2>&1 || true
  if docker image inspect karsa:sebelumnya > /dev/null 2>&1; then
    docker tag karsa:sebelumnya karsa
    docker compose up -d --no-build --wait --wait-timeout 120 > pasang.log 2>&1 && echo 'Versi baru gagal. Versi sebelumnya sudah dinyalakan lagi.' || echo 'Versi baru gagal, dan versi sebelumnya juga tidak mau jalan.'
    echo 'Kalau datanya ikut berubah: sh ${TARGET}/app/deploy/pulihkan.sh cadangan/pasang-TANGGAL.dump'
  fi
  exit 1
fi
# Skripnya ditempel sebagai satu berkas, jadi baru terbaca ulang kalau wadahnya dibuat ulang.
docker compose up -d --force-recreate --no-deps karsa-cadangan > /dev/null 2>&1
docker image prune -f --filter label=karsa > /dev/null
`);
console.log("Versi baru sehat.");

/** Sertifikat https alamat baru butuh waktu sebentar. */
async function ask(path) {
  for (let attempt = 0; attempt < 40; attempt++) {
    const res = await fetch(`https://${DOMAIN}${path}`).catch(() => null);
    if (res?.ok) return res.json();
    await new Promise((done) => setTimeout(done, 1500));
  }
  console.error(`Servernya sehat, tapi https://${DOMAIN} belum bisa dibuka dari sini. Cek alamat dan sertifikatnya.`);
  process.exit(1);
}
const { ready } = await ask("/api/state");
console.log(`Hidup: https://${DOMAIN}`);
if (!ready) {
  const code = remote(`sed -n 's/^SETUP_CODE=//p' ${TARGET}/rahasia.env`, { quiet: true });
  console.log(`Belum disiapkan. Buka link ini untuk membuat tim dan akun pemilik: https://${DOMAIN}/?kode=${code}`);
}
