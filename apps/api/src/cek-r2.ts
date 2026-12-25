/** Dijalankan pemilik setelah mengisi R2_* di .env: pnpm cek-r2. Tidak pernah mencetak kunci atau alamat bertanda tangan. */
import { newId } from "./lib/ids.ts";
import { errorCode, openR2 } from "./lib/storage-r2.ts";

const CONTENT = "Tes penyimpanan Karsa";
const MIME = "text/plain";

class CheckFailed extends Error {}

const say = (ok: boolean, text: string) => console.log(`${ok ? "[oke]  " : "[gagal]"} ${text}`);

/** Penyebab yang paling mungkin, dalam kalimat yang bisa langsung ditindaklanjuti. */
async function explain(res: Response): Promise<string> {
  const code = errorCode(await res.text());
  if (code === "NoSuchBucket") return "Bucket dengan nama itu tidak ada. Periksa R2_BUCKET.";
  if (code === "SignatureDoesNotMatch") return "Kunci rahasianya tidak cocok. Periksa R2_SECRET_ACCESS_KEY.";
  if (res.status === 401 || res.status === 403)
    return "Kuncinya ditolak. Periksa R2_ACCESS_KEY_ID dan R2_SECRET_ACCESS_KEY, dan pastikan izinnya Object Read & Write untuk bucket ini.";
  return `Cloudflare menjawab ${res.status} ${code}`.trim() + ".";
}

async function request(url: string, init: RequestInit = {}): Promise<Response> {
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(20_000) });
  } catch {
    throw new CheckFailed("Cloudflare R2 tidak bisa dihubungi. Periksa R2_ACCOUNT_ID dan sambungan internet server ini.");
  }
}

async function main(): Promise<boolean> {
  const { env } = await import("./env.ts");
  if (!env.r2) {
    say(false, "R2 belum diatur. Isi R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, dan R2_BUCKET di .env.");
    return false;
  }
  const origin = new URL(env.appUrl).origin;
  say(true, `Pengaturan lengkap. Bucket "${env.r2.bucket}", alamat aplikasi ${origin}.`);

  const storage = openR2(env.r2);
  const key = `cek/${newId()}`;
  const read = async () => request(await storage.downloadUrl(key, { name: "tes karsa.txt", mime: MIME, inline: false }));

  const empty = await read();
  if (empty.status !== 404 || errorCode(await empty.clone().text()) === "NoSuchBucket") throw new CheckFailed(await explain(empty));
  say(true, "Bucket bisa dihubungi dan kuncinya diterima.");

  const { url, headers } = await storage.uploadUrl(key, { size: CONTENT.length, mime: MIME });
  let named = false;
  try {
    const sent = await request(url, { method: "PUT", headers, body: CONTENT });
    if (!sent.ok) throw new CheckFailed(`Mengunggah gagal. ${await explain(sent)}`);
    const back = await read();
    if (!back.ok) throw new CheckFailed(`Membaca gagal. ${await explain(back)}`);
    if ((await back.text()) !== CONTENT) throw new CheckFailed("Isi yang dibaca tidak sama dengan yang diunggah.");
    named = back.headers.get("content-disposition")?.includes("tes karsa.txt") ?? false;
    say(true, "Mengunggah dan membaca berkas percobaan berhasil.");
  } finally {
    await storage.remove([key]);
  }
  if (await storage.head(key)) throw new CheckFailed("Berkas percobaan tidak terhapus. Pastikan izin kuncinya Object Read & Write.");
  say(true, "Menghapus berkas percobaan berhasil.");
  // Dokumentasi R2 tidak menyebut dukungan ini, jadi dibuktikan di sini.
  if (named) say(true, "Nama asli berkas ikut saat diunduh.");
  else say(false, "Nama asli berkas tidak ikut saat diunduh; berkas akan bernama acak. Laporkan hasil ini ke pengembang Karsa.");

  const preflight = await request(url, {
    method: "OPTIONS",
    headers: { Origin: origin, "Access-Control-Request-Method": "PUT", "Access-Control-Request-Headers": "content-type" },
  });
  const allows = (name: string, wanted: string) =>
    (preflight.headers.get(`access-control-allow-${name}`) ?? "").split(",").some((v) => ["*", wanted].includes(v.trim().toLowerCase()));
  if (preflight.ok && allows("origin", origin) && allows("methods", "put") && allows("headers", "content-type")) {
    say(true, `CORS sudah mengizinkan ${origin}.`);
    return named;
  }
  say(false, `CORS bucket belum mengizinkan ${origin}, jadi browser akan menolak mengunggah.`);
  const rule = { AllowedOrigins: [origin], AllowedMethods: ["PUT"], AllowedHeaders: ["Content-Type"], MaxAgeSeconds: 3600 };
  console.log(`
Buka Cloudflare > R2 > bucket "${env.r2.bucket}" > Settings > CORS Policy, lalu tempel ini di tab JSON:

${JSON.stringify([rule], null, 2)}

Tunggu sekitar 30 detik setelah disimpan, lalu jalankan pemeriksaan ini lagi.`);
  return false;
}

const passed = await main().catch((err: unknown) => {
  say(false, err instanceof Error ? err.message : String(err));
  return false;
});
console.log(passed ? "\nPenyimpanan R2 siap dipakai." : "\nMasih ada yang perlu dibetulkan.");
process.exitCode = passed ? 0 : 1;
