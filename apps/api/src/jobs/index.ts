import { safeError } from "../lib/errors.ts";
import type { AppOptions } from "../routes/env.ts";
import { createMissed } from "../services/repeat.ts";
import { purgeTrash } from "../services/trash.ts";
import { sweepFiles } from "./files.ts";
import { sendOutbox } from "./outbox.ts";
import { sendReminders } from "./push.ts";
import { remind } from "./reminders.ts";
import { stopForgottenTimers } from "./timers.ts";

export type JobOptions = Omit<AppOptions, "now" | "clientIp" | "setupCode"> & { now: Date };
type Job = (options: JobOptions) => Promise<void>;

/** Pekerjaan berkala dan jaraknya dalam menit. Semuanya aman dijalankan berulang. */
const JOBS: { name: string; every: number; run: Job }[] = [
  // Paling depan, karena yang ini terikat jam.
  { name: "pengingat di perangkat", every: 1, run: sendReminders },
  { name: "pengingat harian", every: 1, run: remind },
  { name: "kirim pemberitahuan", every: 1, run: sendOutbox },
  { name: "penghitung waktu", every: 5, run: stopForgottenTimers },
  { name: "tugas bulanan", every: 5, run: ({ db, now }) => createMissed(db, now) },
  { name: "tempat sampah", every: 60, run: ({ db, now }) => purgeTrash(db, now) },
  { name: "berkas yatim", every: 15, run: sweepFiles },
];

/** Jalan tiap menit di dalam server. Mengembalikan cara menghentikannya. */
export function startJobs(options: Omit<JobOptions, "now">): () => Promise<void> {
  let minute = 0;
  let running: Promise<void> = Promise.resolve();
  let busy = false;
  const tick = async () => {
    const due = JOBS.filter((job) => minute % job.every === 0);
    minute++;
    for (const job of due) {
      // Satu pekerjaan yang gagal tidak boleh menahan yang lain.
      await job.run({ ...options, now: new Date() }).catch((err: unknown) => console.error(`Gagal: ${job.name}`, safeError(err)));
    }
  };
  const timer = setInterval(() => {
    if (busy) return;
    busy = true;
    running = tick().finally(() => (busy = false));
  }, 60_000);
  return async () => {
    clearInterval(timer);
    await running;
  };
}
