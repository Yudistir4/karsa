import { useSyncExternalStore } from "react";

/**
 * Ukuran huruf di perangkat ini. Semua tulisan dan jarak memakai rem, jadi yang berganti cukup ukuran dasarnya: lihat
 * data-huruf di index.css. Penerapan awalnya ada di public/theme.js, sebelum halaman tampil.
 */
export const TEXT_SIZES = ["kecil", "normal", "besar", "terbesar"] as const;
export type TextSize = (typeof TEXT_SIZES)[number];

const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
const read = (): TextSize => TEXT_SIZES.find((size) => size === document.documentElement.dataset.huruf) ?? "normal";

let scale: number | null = null;
function setSize(next: TextSize): void {
  document.documentElement.dataset.huruf = next;
  localStorage.setItem("karsa-huruf", next);
  scale = null;
  for (const listener of listeners) listener();
}
export const useTextSize = () => ({ size: useSyncExternalStore(subscribe, read), setSize });

/** 1 untuk ukuran normal. */
export const textScale = (): number => (scale ??= parseFloat(getComputedStyle(document.documentElement).fontSize) / 16);
/** Untuk yang letaknya dihitung sendiri dalam piksel (Gantt, jadwal per jam), supaya ikut membesar bersama hurufnya. */
export const sized = (px: number): number => Math.round(px * textScale());
