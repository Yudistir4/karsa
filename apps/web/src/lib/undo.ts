import { toast } from "sonner";

/** Ctrl+Z hanya untuk yang baru saja dilakukan. Lebih lama dari ini, orang sudah lupa apa yang akan kembali. */
const LIMIT = 60_000;
interface Step {
  undo: () => void;
  at: number;
  toastId?: string | number;
}
let last: Step | null = null;

/** Bisa diurungkan dengan Ctrl+Z, tanpa kabar. */
export function rememberUndo(undo: () => void): void {
  last = { undo, at: Date.now() };
}

/** Cukup lama untuk dibaca dan ditekan. Di HP lebih singkat, karena kabarnya menutupi isi halaman. */
const shownFor = () => (window.matchMedia("(pointer: coarse)").matches ? 6000 : 10_000);

/** Kabar sesudah mengubah sesuatu yang masih bisa dikembalikan. */
export function toastUndo(title: string, undo: () => void, options: { id?: string; description?: string } = {}): void {
  const step: Step = { undo, at: Date.now() };
  const run = () => {
    if (last === step) last = null;
    undo();
  };
  step.toastId = toast(title, { ...options, duration: shownFor(), action: { label: "Urungkan", onClick: run } });
  last = step;
}

/** false = tidak ada yang bisa diurungkan. */
export function undoLast(): boolean {
  const step = last;
  last = null;
  if (!step || Date.now() - step.at > LIMIT) return false;
  if (step.toastId !== undefined) toast.dismiss(step.toastId);
  step.undo();
  toast("Diurungkan", { duration: 2000 });
  return true;
}
