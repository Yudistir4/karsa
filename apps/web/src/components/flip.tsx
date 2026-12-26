import { Component, createRef, type ComponentProps } from "react";

export const EASE = "cubic-bezier(0.2, 0, 0, 1)";
export const calm = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

interface Seen {
  x: number;
  y: number;
  parent: Element | null;
}

/**
 * Pembungkus yang membuat isinya bergeser halus ke tempat baru, siapa pun yang memindahkan. Yang bergerak adalah
 * unsur dengan `data-flip="kunci"`. Kelas, bukan hook, karena letak lama harus dibaca tepat sebelum layar berubah.
 */
export class Flip extends Component<ComponentProps<"div">> {
  private box = createRef<HTMLDivElement>();

  private items() {
    return [...(this.box.current?.querySelectorAll<HTMLElement>("[data-flip]") ?? [])];
  }

  override getSnapshotBeforeUpdate(): Map<string, Seen> {
    // Termasuk pergeseran yang sedang berjalan, supaya sambungannya mulus.
    return new Map(
      this.items().map((el) => {
        const { left, top } = el.getBoundingClientRect();
        return [el.dataset.flip!, { x: left, y: top, parent: el.parentElement }];
      }),
    );
  }

  override componentDidUpdate(_: unknown, __: unknown, before: Map<string, Seen>) {
    if (calm()) return;
    const moves: [HTMLElement, Keyframe[]][] = [];
    for (const el of this.items()) {
      const old = before.get(el.dataset.flip!);
      if (!old || el.dataset.flipOff !== undefined) continue;
      const running = el.getAnimations().filter((a) => a.id === "flip");
      const { left, top } = el.getBoundingClientRect();
      if (old.parent !== el.parentElement) {
        moves.push([el, [{ opacity: 0, transform: "scale(0.97)" }, { opacity: 1, transform: "none" }]]);
        continue;
      }
      // Tanpa animasi yang sedang berjalan, letaknya sekarang adalah letak akhirnya.
      let x = left;
      let y = top;
      if (running.length) {
        for (const a of running) a.cancel();
        ({ left: x, top: y } = el.getBoundingClientRect());
      }
      const [dx, dy] = [old.x - x, old.y - y];
      if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) moves.push([el, [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }]]);
    }
    for (const [el, frames] of moves) el.animate(frames, { id: "flip", duration: 220, easing: EASE });
  }

  override render() {
    return <div ref={this.box} {...this.props} />;
  }
}
