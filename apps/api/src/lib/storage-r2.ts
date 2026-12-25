import { AwsClient } from "aws4fetch";
import type { EnvConfig } from "../env.ts";
import { AppError } from "./errors.ts";
import { disposition, DOWNLOAD_SECONDS, UPLOAD_SECONDS, type Storage } from "./storage.ts";

/** Nama kesalahan dari jawaban R2, misalnya "NoSuchBucket". Sisanya tidak dicatat karena bisa memuat potongan kunci. */
export const errorCode = (xml: string) => xml.match(/<Code>(\w+)<\/Code>/)?.[1] ?? "";

export function openR2({ accountId, accessKeyId, secretAccessKey, bucket, endpoint }: NonNullable<EnvConfig["r2"]>): Storage {
  const client = new AwsClient({ accessKeyId, secretAccessKey, region: "auto", service: "s3", retries: 3 });
  const root = endpoint?.replace(/\/+$/, "") ?? `https://${accountId}.r2.cloudflarestorage.com`;
  const address = (key: string) => new URL(`${root}/${bucket}/${key}`);

  async function presign(method: string, url: URL, seconds: number, headers: Record<string, string> = {}): Promise<string> {
    url.searchParams.set("X-Amz-Expires", String(seconds));
    // Tanpa allHeaders, content-type dan content-length dilewati aws4fetch dan jadi bebas diganti pengunggah.
    const signed = await client.sign(url, { method, headers, aws: { signQuery: true, allHeaders: true } });
    // Spasi ditandatangani sebagai %20, sedangkan URL menuliskannya sebagai "+".
    return signed.url.replaceAll("+", "%20");
  }

  async function call(method: string, key: string): Promise<Response> {
    let res: Response;
    try {
      res = await client.fetch(address(key), { method, signal: AbortSignal.timeout(20_000) });
    } catch (err) {
      console.error(`R2 tidak bisa dihubungi (${method})`, err);
      throw new AppError(502, "Penyimpanan berkas tidak bisa dihubungi. Coba lagi sebentar.");
    }
    if (res.ok || (method === "HEAD" && res.status === 404)) return res;
    console.error(`R2 menolak ${method}: ${res.status} ${errorCode(await res.text())}`);
    throw new AppError(502, "Penyimpanan berkas sedang bermasalah. Coba lagi sebentar.");
  }

  return {
    kind: "r2",
    origins: [new URL(root).origin],
    async uploadUrl(key, { size, mime }) {
      const url = await presign("PUT", address(key), UPLOAD_SECONDS, { "content-type": mime, "content-length": String(size) });
      return { url, headers: { "Content-Type": mime } };
    },
    async downloadUrl(key, { name, mime, inline }) {
      const url = address(key);
      url.searchParams.set("response-content-type", mime);
      url.searchParams.set("response-content-disposition", disposition(name, inline));
      return presign("GET", url, DOWNLOAD_SECONDS);
    },
    async head(key) {
      const res = await call("HEAD", key);
      return res.ok ? { size: Number(res.headers.get("content-length")) } : null;
    },
    async remove(keys) {
      for (const key of keys) await call("DELETE", key);
    },
  };
}
