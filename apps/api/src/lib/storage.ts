import type { EnvConfig } from "../env.ts";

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
  remove(keys: string[]): Promise<void>;
}

/** Berkas baru masuk ke `primary`; yang lama tetap dibaca dari tempatnya masing-masing. */
export interface Storages {
  primary: Storage;
  byKind: { disk: Storage; r2?: Storage };
  /** Batas satu berkas dan batas seluruhnya, dalam byte. */
  maxFileBytes: number;
  limitBytes: number;
}

export type StorageConfig = Pick<EnvConfig, "filesDir" | "r2" | "maxFileBytes" | "storageLimitBytes" | "appUrl">;

export function openStorages(config: StorageConfig): Storages {
  const none: Storage = {
    kind: "disk",
    origins: [],
    uploadUrl: async () => ({ url: "", headers: {} }),
    downloadUrl: async () => "",
    head: async () => null,
    remove: async () => {},
  };
  return { primary: none, byKind: { disk: none }, maxFileBytes: config.maxFileBytes, limitBytes: config.storageLimitBytes };
}
