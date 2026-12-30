import { toast } from "sonner";

/** Ctrl+Z hanya untuk yang baru saja dilakukan. Lebih lama dari ini, orang sudah lupa apa yang akan kembali. */
const LIMIT = 60_000;
const DEPTH = 20;
interface Step {
  undo: () => void;
  at: number;
  toastId?: string | number;
}
/** Yang terakhir ada di ujung. Ctrl+Z berkali-kali mengurungkan satu per satu ke belakang. */
let steps: Step[] = [];

const remember = (step: Step) => {
  steps = [...steps.slice(1 - DEPTH), step];
};
const drop = (step: Step) => {
  steps = steps.filter((s) => s !== step);
};

/** Bisa diurungkan dengan Ctrl+Z, tanpa kabar. */
export function rememberUndo(undo: () => void): void {
  remember({ undo, at: Date.now() });
}

/** Cukup lama untuk dibaca dan ditekan. Di HP lebih singkat, karena kabarnya menutupi isi halaman. */
const shownFor = () => (window.matchMedia("(pointer: coarse)").matches ? 6000 : 10_000);

/**
 * Kabar sesudah mengubah sesuatu yang masih bisa dikembalikan. Yang dikembalikan: cara menariknya lagi, dipakai kalau
 * perubahannya ternyata ditolak server.
 */
export function toastUndo(title: string, undo: () => void, options: { id?: string; description?: string; cancel?: { label: string; onClick: () => void } } = {}): () => void {
  const step: Step = { undo, at: Date.now() };
  const run = () => {
    drop(step);
    undo();
  };
  step.toastId = toast(title, { ...options, duration: shownFor(), action: { label: "Urungkan", onClick: run } });
  remember(step);
  return () => {
    drop(step);
    toast.dismiss(step.toastId);
  };
}

/** false = tidak ada yang bisa diurungkan. */
export function undoLast(): boolean {
  const step = steps.at(-1);
  if (!step || Date.now() - step.at > LIMIT) {
    steps = [];
    return false;
  }
  drop(step);
  if (step.toastId !== undefined) toast.dismiss(step.toastId);
  step.undo();
  toast("Diurungkan", { id: "diurungkan", duration: 2000 });
  return true;
}
