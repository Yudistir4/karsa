/** Di Mac tombol pintasannya ⌘, bukan Ctrl. */
export const MAC = /Mac|iPhone|iPad/.test(navigator.platform);
export const MOD = MAC ? "⌘" : "Ctrl";
export const modKey = (e: { ctrlKey: boolean; metaKey: boolean }) => (MAC ? e.metaKey : e.ctrlKey);

/** Titik di layar, tempat menu muncul. */
export interface Point {
  x: number;
  y: number;
}
export const below = (el: Element): Point => {
  const { left, bottom } = el.getBoundingClientRect();
  return { x: left, y: bottom };
};
