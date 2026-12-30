import { useMemo } from "react";

/** Berapa lama kursor harus diam di tombol pindah sampai tombolnya tertekan sendiri, dan jeda ke tekanan berikutnya. */
const FIRST = 550;
const AGAIN = 900;

/** Yang ada di bawah kursor selama sesuatu diseret. */
export interface Under {
  /** Tanggal di kalender kecil, deret hari, atau tampilan bulan. */
  date: string | null;
  /** Daftar "Belum punya jam": dilepas di sini berarti jamnya dikosongkan. */
  bin: boolean;
}
export const NOTHING: Under = { date: null, bin: false };

/**
 * Menyeret melewati tepi yang sedang tampil. Tempat menaruhnya cukup diberi `data-tanggal` atau `data-buang`, dan tombol
 * ke minggu atau bulan sebelahnya `data-tahan`, di mana pun letaknya di halaman.
 */
export function useCarry() {
  return useMemo(() => {
    let marked: HTMLElement | null = null;
    let held: HTMLElement | null = null;
    let timer = 0;
    let pressing = false;

    const mark = (el: HTMLElement | null) => {
      if (el === marked) return;
      marked?.removeAttribute("data-sasaran");
      el?.setAttribute("data-sasaran", "");
      marked = el;
    };
    const press = () => {
      if (!held?.isConnected) return hold(null);
      pressing = true;
      held.click();
      pressing = false;
      timer = window.setTimeout(press, AGAIN);
    };
    const hold = (el: HTMLElement | null) => {
      if (el === held) return;
      clearTimeout(timer);
      held?.removeAttribute("data-menunggu");
      el?.setAttribute("data-menunggu", "");
      held = el;
      if (el) timer = window.setTimeout(press, FIRST);
    };
    return {
      /** Tombolnya tertekan karena ditahan, bukan karena klik yang menyusul geseran. */
      pressing: () => pressing,
      look: (x: number, y: number, { bin = false, turn = true }: { bin?: boolean; turn?: boolean } = {}): Under => {
        const el = document.elementFromPoint(x, y);
        const day = el?.closest<HTMLElement>("[data-tanggal]") ?? null;
        const box = bin && !day ? (el?.closest<HTMLElement>("[data-buang]") ?? null) : null;
        hold(turn ? (el?.closest<HTMLElement>("[data-tahan]:not(:disabled)") ?? null) : null);
        mark(day ?? box);
        return { date: day?.dataset.tanggal ?? null, bin: box !== null };
      },
      clear: () => {
        mark(null);
        hold(null);
      },
    };
  }, []);
}
