import { useSyncExternalStore } from "react";
import { toast } from "sonner";

/** Kejadian Chrome yang bisa membuka kotak "Instal aplikasi". Belum ada di daftar jenis bawaan TypeScript. */
interface InstallEvent extends Event {
  prompt: () => Promise<{ outcome: "accepted" | "dismissed" }>;
}

let offer: InstallEvent | null = null;
let watchers: (() => void)[] = [];
const tell = () => {
  for (const run of watchers) run();
};
export const installed = () => matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;

// Ditangkap sedini mungkin, karena hanya dikirim sekali dan bisa datang sebelum halamannya tampil.
window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  offer = event as InstallEvent;
  tell();
});
window.addEventListener("appinstalled", () => {
  offer = null;
  tell();
});

export const isApple = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

/** "siap" = tinggal ditekan. "manual" = browsernya tidak punya tombolnya, jadi perlu ditunjukkan caranya. */
export type InstallState = "terpasang" | "siap" | "manual";
export const useInstall = (): InstallState =>
  useSyncExternalStore(
    (run) => {
      watchers.push(run);
      return () => (watchers = watchers.filter((w) => w !== run));
    },
    () => (installed() ? "terpasang" : offer ? "siap" : "manual"),
  );
export async function install(): Promise<void> {
  const event = offer;
  offer = null;
  await event?.prompt();
  tell();
}

export const useOnline = (): boolean =>
  useSyncExternalStore(
    (run) => {
      window.addEventListener("online", run);
      window.addEventListener("offline", run);
      return () => {
        window.removeEventListener("online", run);
        window.removeEventListener("offline", run);
      };
    },
    () => navigator.onLine,
  );

/** Seberapa sering jendela yang terbuka terus mencari versi baru. */
const CHECK_EVERY = 3_600_000;

/** Simpan kerangka aplikasinya di perangkat ini, dan pakai versi baru begitu ada. `quietly`: tanpa bertanya dulu. */
export function keepOnDevice({ quietly = false } = {}): void {
  if (!import.meta.env.PROD) return;
  if (!("serviceWorker" in navigator)) {
    // Aplikasi di Mac: tidak ada yang mengabari versi baru, jadi dimuat ulang sehari sekali selama servernya bisa dihubungi.
    if (quietly) setInterval(() => void fetch("/api/health").then((res) => res.ok && location.reload(), () => {}), 24 * CHECK_EVERY);
    return;
  }
  const { serviceWorker } = navigator;
  let first = !serviceWorker.controller;
  let touched = false;
  for (const type of ["pointerdown", "keydown"]) window.addEventListener(type, () => (touched = true), { once: true, capture: true });
  let told = false;
  serviceWorker.addEventListener("controllerchange", () => {
    // Yang pertama hanya tanda penyimpanannya selesai dipasang, bukan versi baru.
    if (first) return void (first = false);
    if (told) return;
    told = true;
    // Baru saja dibuka dan belum disentuh: langsung ganti. Selain itu tanya dulu, siapa tahu sedang mengetik.
    if (quietly || !touched) return location.reload();
    toast("Karsa versi baru sudah siap", { duration: Infinity, action: { label: "Muat ulang", onClick: () => location.reload() } });
  });
  serviceWorker
    .register("/sw.js")
    .then((registration) => {
      // Aplikasi yang dipasang di HP bisa terbuka berhari-hari, jadi versi baru dicek setiap kali dilihat lagi.
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible") void registration.update().catch(() => {});
      });
      if (quietly) setInterval(() => void registration.update().catch(() => {}), CHECK_EVERY);
    })
    .catch(() => {});
}
