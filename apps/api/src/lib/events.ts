/** Kabar perubahan untuk layar yang sedang terbuka. Isinya hanya "apa yang berubah", bukan datanya. */
export type LiveEvent =
  | { type: "project"; projectId: string }
  | { type: "projects" }
  | { type: "workspace" }
  | { type: "attendance" }
  /** Jadwal per jam. */
  | { type: "plan" }
  | { type: "inbox"; userId: string }
  /** Penghitung waktu milik satu orang mulai atau berhenti. */
  | { type: "timer"; userId: string };

type Listener = (event: LiveEvent) => void;
const listeners = new Set<Listener>();

export function subscribe(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function publish(event: LiveEvent): void {
  for (const listener of listeners) listener(event);
}
