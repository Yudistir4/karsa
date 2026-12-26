/** Semua tempat sebuah tugas tampil di halaman. Titik tiganya bukan tugas. */
const TASK = "#isi [data-tugas]:not([data-tombol])";

/**
 * Tugas yang tampil, urut seperti di layar, masing-masing sekali. Yang diambil sejenis dengan `like`: di Gantt, dari
 * balok ke balok dan dari nama ke nama.
 */
export function taskElements(like?: HTMLElement | null): HTMLElement[] {
  const bars = like?.hasAttribute("data-bar") ?? false;
  const seen = new Set<string>();
  return [...document.querySelectorAll<HTMLElement>(TASK)].filter((el) => {
    const id = el.dataset.tugas!;
    if (el !== like && (id === like?.dataset.tugas || el.hasAttribute("data-bar") !== bars)) return false;
    if (seen.has(id) || !el.getClientRects().length) return false;
    seen.add(id);
    return true;
  });
}

/** Kartu setinggi ini di kolom sebelahnya. Kolom yang kosong dilewati. */
export function besideCard(card: HTMLElement, step: 1 | -1): HTMLElement | undefined {
  const lanes = [...document.querySelectorAll<HTMLElement>("#isi [data-kolom]")];
  const top = card.getBoundingClientRect().top;
  const away = (el: HTMLElement) => Math.abs(el.getBoundingClientRect().top - top);
  for (let i = lanes.indexOf(card.closest<HTMLElement>("[data-kolom]")!) + step; lanes[i]; i += step) {
    const cards = [...lanes[i]!.querySelectorAll<HTMLElement>("[data-tugas]:not([data-tombol])")];
    if (cards.length) return cards.reduce((best, el) => (away(el) < away(best) ? el : best));
  }
}

/** Setelah tugas ini hilang, fokusnya pindah ke tugas berikutnya, supaya bisa langsung lanjut dengan papan ketik. */
export function focusNextAfter(id: string): void {
  const active = document.activeElement?.closest<HTMLElement>("[data-tugas]");
  const all = taskElements(active?.dataset.tugas === id ? active : null);
  const at = all.findIndex((el) => el.dataset.tugas === id);
  const next = all[at + 1] ?? all[at - 1];
  if (at < 0 || !next) return;
  const since = performance.now();
  const wait = () => {
    if (all[at]!.isConnected) {
      if (performance.now() - since < 1000) requestAnimationFrame(wait);
    } else if (document.activeElement === document.body && next.isConnected) next.focus({ preventScroll: true });
  };
  requestAnimationFrame(wait);
}
