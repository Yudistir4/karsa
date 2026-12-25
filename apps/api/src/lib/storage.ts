import type { EnvConfig } from "../env.ts";
import { openDisk } from "./storage-disk.ts";
import { openR2 } from "./storage-r2.ts";

/** Tempat menyimpan isi berkas. Server hanya memberi izin (alamat bertanda tangan); isinya lewat langsung dari browser. */
export interface Storage {
  readonly kind: "disk" | "r2";
  /** Alamat situs penyimpanan yang harus diizinkan di CSP; kosong kalau di server sendiri. */
  readonly origins: string[];
  /** Alamat sekali pakai untuk menaruh berkas. Ukuran dan jenisnya ikut ditandatangani. */
  uploadUrl(key: string, file: { size: number; mime: string }): Promise<{ url: string; headers: Record<string, string> }>;
  /** Alamat sementara untuk membaca. `inline` = dibuka di browser, bukan diunduh. */
  downloadUrl(key: string, file: { name: string; mime: string; inline: boolean }): Promise<string>;
  head(key: string): Promise<{ size: number } | null>;
  /** Yang memang sudah tidak ada dianggap berhasil. */
  remove(keys: string[]): Promise<void>;
}

/** Penyimpanan di server sendiri juga melayani alamat yang dia buat. */
export interface DiskStorage extends Storage {
  receive(request: Request): Promise<Response>;
  send(request: Request): Promise<Response>;
}

/** Berkas baru masuk ke `primary`; yang lama tetap dibaca dari tempatnya masing-masing. */
export interface Storages {
  primary: Storage;
  byKind: { disk: DiskStorage; r2?: Storage };
  /** Batas satu berkas dan batas seluruhnya, dalam byte. */
  maxFileBytes: number;
  limitBytes: number;
}

export type StorageConfig = Pick<EnvConfig, "filesDir" | "r2" | "maxFileBytes" | "storageLimitBytes" | "appUrl">;

/** Umur alamat, dalam detik. */
export const UPLOAD_SECONDS = 10 * 60;
export const DOWNLOAD_SECONDS = 5 * 60;

/** Isi Content-Disposition. Nama asli dikirim sebagai UTF-8, dengan cadangan ASCII untuk peramban lama. */
export function disposition(name: string, inline: boolean): string {
  const plain = name.replace(/[^\x20-\x7e]|["\\%]/g, "_");
  const encoded = encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `${inline ? "inline" : "attachment"}; filename="${plain}"; filename*=UTF-8''${encoded}`;
}

export function openStorages(config: StorageConfig): Storages {
  const disk = openDisk(config.filesDir);
  const limits = { maxFileBytes: config.maxFileBytes, limitBytes: config.storageLimitBytes };
  if (!config.r2) return { primary: disk, byKind: { disk }, ...limits };
  const r2 = openR2(config.r2);
  return { primary: r2, byKind: { disk, r2 }, ...limits };
}
