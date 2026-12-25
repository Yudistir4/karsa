import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, open, rename, rm, stat } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { AppError, notFound } from "./errors.ts";
import { disposition, DOWNLOAD_SECONDS, UPLOAD_SECONDS, type DiskStorage } from "./storage.ts";

/** Di bawah /api supaya ikut diteruskan Vite saat pengembangan. */
export const DISK_PATH = "/api/berkas";

/** Kunci dibuat server, tetapi tetap diperiksa: tanpa titik selain akhiran gambar kecil, jadi tidak bisa keluar dari foldernya. */
const isKey = (key: string) => /^[\w-]+(\/[\w-]+)*(\.kecil)?$/.test(key);
const isMissing = (err: unknown) => err instanceof Error && "code" in err && err.code === "ENOENT";

/** PDF tanpa "sandbox" karena Chrome dan Safari menolak menampilkannya di dalam sandbox. */
const lockedDown = (mime: string) =>
  `${mime === "application/pdf" ? "" : "sandbox; "}default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; media-src 'self'`;

/** "bytes=0-99", "bytes=100-", atau "bytes=-50". Bentuk lain diabaikan dan dijawab utuh, sesuai aturan HTTP. */
function parseRange(header: string | null, size: number): { start: number; end: number } | "invalid" | null {
  const match = header?.match(/^bytes=(\d*)-(\d*)$/);
  if (!match || (!match[1] && !match[2])) return null;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  return start > end ? "invalid" : { start, end };
}

/** Berkas di folder server, dengan alur yang sama seperti R2: browser menaruh dan membaca lewat alamat bertanda tangan. */
export function openDisk(dir: string): DiskStorage {
  // Alamatnya hanya hidup beberapa menit, jadi rahasianya cukup acak per proses.
  const secret = randomBytes(32);
  /** Yang sedang atau sudah ditulis, supaya satu izin tidak bisa dipakai dua kali. */
  const taken = new Set<string>();

  function pathOf(key: string): string {
    if (!dir) throw new AppError(503, "Penyimpanan berkas belum disiapkan");
    if (!isKey(key)) throw notFound("Berkas");
    return resolve(dir, key);
  }

  const signature = (method: string, key: string, params: URLSearchParams) =>
    createHmac("sha256", secret).update(`${method}\n${key}\n${params}`).digest("base64url");

  function sign(method: string, key: string, seconds: number, values: Record<string, string>): string {
    const params = new URLSearchParams({ exp: String(Date.now() + seconds * 1000), ...values });
    params.set("ttd", signature(method, key, params));
    return `${DISK_PATH}/${key}?${params}`;
  }

  /** Semua isi alamat ikut ditandatangani, jadi yang lolos di sini boleh dipercaya. */
  function verify(request: Request): { key: string; path: string; exp: number; get: (name: string) => string } {
    const { pathname, searchParams } = new URL(request.url);
    const key = pathname.slice(DISK_PATH.length + 1);
    const given = Buffer.from(searchParams.get("ttd") ?? "");
    searchParams.delete("ttd");
    const expected = Buffer.from(signature(request.method, key, searchParams));
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw new AppError(403, "Alamat berkas tidak valid");
    const exp = Number(searchParams.get("exp"));
    if (exp < Date.now()) throw new AppError(403, "Alamat berkas sudah kedaluwarsa. Buka lagi dari aplikasi.");
    return { key, path: pathOf(key), exp, get: (name) => searchParams.get(name) ?? "" };
  }

  return {
    kind: "disk",
    origins: [],
    async uploadUrl(key, { size, mime }) {
      return { url: sign("PUT", key, UPLOAD_SECONDS, { size: String(size), mime }), headers: { "Content-Type": mime } };
    },
    async downloadUrl(key, { name, mime, inline }) {
      return sign("GET", key, DOWNLOAD_SECONDS, { mime, isi: disposition(name, inline) });
    },
    async head(key) {
      if (!dir) return null;
      try {
        return { size: (await stat(pathOf(key))).size };
      } catch (err) {
        if (isMissing(err)) return null;
        throw err;
      }
    },
    async remove(keys) {
      if (!dir) return;
      for (const path of keys.map(pathOf)) {
        await rm(path, { force: true });
        await rm(`${path}.sebagian`, { force: true });
      }
    },

    async receive(request) {
      const { key, path, exp, get } = verify(request);
      const size = Number(get("size"));
      if (request.headers.get("content-type") !== get("mime")) throw new AppError(400, "Jenis berkasnya tidak sesuai izin");
      const announced = request.headers.get("content-length");
      if (announced !== null && Number(announced) !== size) throw new AppError(400, "Ukuran berkasnya tidak sesuai izin");
      if (!request.body) throw new AppError(400, "Berkasnya kosong");
      if (taken.has(key)) throw new AppError(409, "Berkas ini sudah diunggah");
      taken.add(key);

      const partial = `${path}.sebagian`;
      let received = 0;
      try {
        await mkdir(dirname(path), { recursive: true });
        await pipeline(
          Readable.fromWeb(request.body),
          async function* (chunks: AsyncIterable<Uint8Array>) {
            for await (const chunk of chunks) {
              received += chunk.length;
              if (received > size) throw new AppError(413, "Berkasnya lebih besar dari izinnya");
              yield chunk;
            }
          },
          // flush: isinya benar-benar sampai di disk sebelum berkas dianggap ada.
          createWriteStream(partial, { flush: true }),
        );
        if (received < size) throw new AppError(400, "Berkasnya belum terkirim utuh");
        await rename(partial, path);
      } catch (err) {
        await rm(partial, { force: true });
        taken.delete(key);
        if (request.signal.aborted) throw new AppError(400, "Unggahannya terputus");
        throw err;
      }
      setTimeout(() => taken.delete(key), Math.max(0, exp - Date.now())).unref();
      return new Response(null, { status: 200 });
    },

    async send(request) {
      const { path, get } = verify(request);
      const file = await open(path).catch((err: unknown) => {
        throw isMissing(err) ? notFound("Berkas") : err;
      });
      try {
        const { size } = await file.stat();
        const range = parseRange(request.headers.get("range"), size);
        const headers = new Headers({
          "Content-Type": get("mime"),
          "Content-Disposition": get("isi"),
          "Content-Security-Policy": lockedDown(get("mime")),
          "X-Content-Type-Options": "nosniff",
          "Accept-Ranges": "bytes",
          "Cache-Control": "private, no-store",
        });
        if (range === "invalid") {
          await file.close();
          headers.set("Content-Range", `bytes */${size}`);
          return new Response(null, { status: 416, headers });
        }
        const { start, end } = range ?? { start: 0, end: size - 1 };
        headers.set("Content-Length", String(end - start + 1));
        if (range) headers.set("Content-Range", `bytes ${start}-${end}/${size}`);
        const stream = Readable.toWeb(file.createReadStream({ start, end })) as ReadableStream<Uint8Array>;
        return new Response(stream, { status: range ? 206 : 200, headers });
      } catch (err) {
        await file.close();
        throw err;
      }
    },
  };
}
