import type { UploadInput, UploadTicket } from "@karsa/shared";
import { useSyncExternalStore } from "react";
import { api, ApiError } from "./api";
import { queryClient } from "./queries";

/**
 * Unggahan disimpan di luar komponen, jadi tetap jalan (dan tetap terlihat) walau panel tugasnya ditutup lalu dibuka lagi.
 * Isinya dikirim langsung ke penyimpanan memakai izin dari server.
 */
export interface Upload {
  id: number;
  /** Alamat API tujuannya, misalnya "/tasks/abc/attachments". */
  path: string;
  file: File;
  /** Data yang disegarkan setelah selesai. */
  refresh: string[];
  state: "waiting" | "sending" | "failed";
  sentBytes: number;
  error: string | null;
  /** Mencoba lagi ada gunanya; false misalnya kalau berkasnya terlalu besar. */
  retryable: boolean;
}

/**
 * Berapa yang dikirim bersamaan. Dimulai dari satu, dan naik kalau ternyata isinya langsung ke R2: kiriman ke server
 * sendiri diputus setelah satu menit, jadi jangan sampai saling berebut kecepatan.
 */
let maxActive = 1;
const MAX_ACTIVE_REMOTE = 3;
const THUMB_SIDE = 480;
const MAX_THUMB_BYTES = 300_000;

let uploads: Upload[] = [];
let nextId = 1;
let active = 0;
const running = new Map<number, AbortController>();
const listeners = new Set<() => void>();
/** Batas ukuran baru diketahui dari penolakan server. Yang sebesar itu atau lebih tidak perlu ditanyakan lagi. */
let tooBig: { size: number; message: string } | null = null;

function change(next: Upload[]) {
  uploads = next;
  for (const listener of listeners) listener();
}
const patch = (id: number, values: Partial<Upload>) => change(uploads.map((u) => (u.id === id ? { ...u, ...values } : u)));
const drop = (id: number) => change(uploads.filter((u) => u.id !== id));
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export const useUploads = (path: string) => useSyncExternalStore(subscribe, () => uploads).filter((u) => u.path === path);

export function addUploads(path: string, files: File[], refresh: string[]) {
  const added = files.map(
    (file): Upload => ({ id: nextId++, path, file, refresh, state: "waiting", sentBytes: 0, error: null, retryable: true }),
  );
  change([...uploads, ...added]);
  startNext();
}
export function retryUpload(id: number) {
  patch(id, { state: "waiting", sentBytes: 0, error: null });
  startNext();
}
export function cancelUpload(id: number) {
  running.get(id)?.abort();
  drop(id);
}

function startNext() {
  while (active < maxActive) {
    const next = uploads.find((u) => u.state === "waiting");
    if (!next) return;
    active++;
    patch(next.id, { state: "sending" });
    void run(next).finally(() => {
      active--;
      startNext();
    });
  }
}

async function run({ id, path, file, refresh }: Upload) {
  const abort = new AbortController();
  running.set(id, abort);
  try {
    await transfer(path, file, abort.signal, (sentBytes) => patch(id, { sentBytes }));
    await Promise.all(refresh.map((key) => queryClient.invalidateQueries({ queryKey: [key] })));
    drop(id);
  } catch (err) {
    if (err instanceof ApiError && err.status === 413) tooBig = { size: file.size, message: err.message };
    patch(id, {
      state: "failed",
      error: err instanceof Error ? err.message : String(err),
      retryable: !(err instanceof ApiError && [400, 403, 404, 413].includes(err.status)),
    });
  } finally {
    running.delete(id);
  }
}

async function transfer(path: string, file: File, signal: AbortSignal, onProgress: (sentBytes: number) => void) {
  if (tooBig && file.size >= tooBig.size) throw new ApiError(413, tooBig.message);
  const image = await readImage(file);
  const input: UploadInput = {
    name: file.name.slice(-200),
    size: file.size,
    ...(file.type ? { mime: file.type } : {}),
    ...(image ? { width: image.width, height: image.height } : {}),
    ...(image?.thumb ? { thumbSize: image.thumb.size } : {}),
  };
  for (let attempt = 1; ; attempt++) {
    const ticket = await api.post<UploadTicket>(path, input);
    maxActive = ticket.file.url.startsWith("/") ? 1 : MAX_ACTIVE_REMOTE;
    startNext();
    try {
      signal.throwIfAborted();
      await put(ticket.file, file, signal, onProgress);
      // Gambar kecil hanya pelengkap: kalau gagal, lampirannya tetap jadi.
      if (ticket.thumb && image?.thumb) await put(ticket.thumb, image.thumb, signal).catch(() => {});
      signal.throwIfAborted();
      await api.post(`/attachments/${ticket.id}/done`);
      signal.throwIfAborted();
      return;
    } catch (err) {
      // Izin yang gagal dibuang supaya tidak memakan jatah penyimpanan.
      void api.delete(`/attachments/${ticket.id}`).catch(() => {});
      if (signal.aborted || attempt === 2) throw err;
      onProgress(0);
    }
  }
}

/** XMLHttpRequest, karena fetch belum bisa melaporkan kemajuan unggahan. */
function put(target: UploadTicket["file"], content: Blob, signal: AbortSignal, onProgress?: (sentBytes: number) => void) {
  return new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const cancel = () => xhr.abort();
    const fail = (message: string) => () => reject(new Error(message));
    xhr.open("PUT", target.url);
    for (const [name, value] of Object.entries(target.headers)) xhr.setRequestHeader(name, value);
    if (onProgress) xhr.upload.onprogress = (e) => onProgress(e.loaded);
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : fail("Penyimpanan menolak berkas ini. Coba lagi.")());
    xhr.onerror = fail("Gagal terkirim. Cek internetmu, lalu coba lagi.");
    xhr.onabort = fail("Dibatalkan");
    xhr.onloadend = () => signal.removeEventListener("abort", cancel);
    signal.addEventListener("abort", cancel);
    xhr.send(content);
  });
}

/** Ukuran gambar dan versi kecilnya. null kalau bukan gambar atau tidak bisa dibuka browser. */
async function readImage(file: File): Promise<{ width: number; height: number; thumb: Blob | null } | null> {
  if (!file.type.startsWith("image/") || file.type.startsWith("image/svg")) return null;
  try {
    // Arah foto dari kamera ikut diterapkan di sini.
    const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    const { width, height } = bitmap;
    const scale = Math.min(1, THUMB_SIDE / Math.max(width, height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const thumb = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/webp", 0.8));
    // Browser yang tidak bisa membuat WebP diam-diam memberi PNG.
    const usable = thumb?.type === "image/webp" && thumb.size <= MAX_THUMB_BYTES;
    return { width, height, thumb: usable ? thumb : null };
  } catch {
    return null;
  }
}

const UNITS = ["B", "KB", "MB", "GB"];
export function readableSize(bytes: number): string {
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < UNITS.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value.toLocaleString("id-ID", { maximumFractionDigits: unit > 1 ? 1 : 0 })} ${UNITS[unit]}`;
}
