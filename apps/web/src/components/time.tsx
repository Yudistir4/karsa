import type { TaskDetail } from "@karsa/shared";

/** Penghitung waktu yang sedang jalan, di menu samping. */
export function TimerPill() {
  return null;
}

export function TaskTime(_props: { task: TaskDetail; canEdit: boolean }) {
  return null;
}

export function EstimateField(_props: { task: TaskDetail; disabled: boolean; onChange: (minutes: number | null) => void }) {
  return null;
}
