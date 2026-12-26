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
const installed = () => matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;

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

/** Simpan kerangka aplikasinya di perangkat ini, dan pakai versi baru begitu ada. */
export function keepOnDevice(): void {
  if (!import.meta.env.PROD || !("serviceWorker" in navigator)) return;
  const { serviceWorker } = navigator;
  const first = !serviceWorker.controller;
  let touched = false;
  for (const type of ["pointerdown", "keydown"]) window.addEventListener(type, () => (touched = true), { once: true, capture: true });
  let told = false;
  serviceWorker.addEventListener("controllerchange", () => {
    if (first || told) return;
    told = true;
    // Baru saja dibuka dan belum disentuh: langsung ganti. Selain itu tanya dulu, siapa tahu sedang mengetik.
    if (!touched) return location.reload();
    toast("Karsa versi baru sudah siap", { duration: Infinity, action: { label: "Muat ulang", onClick: () => location.reload() } });
  });
  serviceWorker
    .register("/sw.js")
    .then((registration) => {
      // Aplikasi yang dipasang di HP bisa terbuka berhari-hari, jadi versi baru dicek setiap kali dilihat lagi.
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible") void registration.update().catch(() => {});
      });
    })
    .catch(() => {});
}
