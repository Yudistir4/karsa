import { localTime, zonedToDate } from "@karsa/shared";
import { and, isNull, lt } from "drizzle-orm";
import { getSettings } from "../context.ts";
import { publish } from "../lib/events.ts";
import { timeEntries } from "../schema.ts";
import { notifySystem } from "../services/feed.ts";
import { finishTimer, inTurn, runningOf } from "../services/time.ts";
import type { JobOptions } from "./index.ts";

const MINUTE = 60_000;
const FORGOTTEN_MS = 12 * 60 * MINUTE;

/**
 * Tidak ada yang tahu kapan pekerjaannya benar-benar selesai. Tebakan terdekat: jam pulang di hari mulainya.
 * Kalau mulainya sesudah jam pulang, atau jauh sebelumnya (misalnya lewat tengah malam), catat satu jam saja.
 */
function guessEnd(startedAt: Date, date: string, workEnd: string, timezone: string): Date {
  const end = zonedToDate(date, workEnd, timezone);
  const length = end.getTime() - startedAt.getTime();
  return length >= MINUTE && length <= FORGOTTEN_MS ? end : new Date(startedAt.getTime() + 60 * MINUTE);
}

export async function stopForgottenTimers({ db, now }: JobOptions): Promise<void> {
  const forgotten = await db
    .select({ id: timeEntries.id, userId: timeEntries.userId })
    .from(timeEntries)
    .where(and(isNull(timeEntries.minutes), lt(timeEntries.startedAt, new Date(now.getTime() - FORGOTTEN_MS))));
  if (!forgotten.length) return;
  const { workEnd, timezone } = await getSettings(db);
  for (const { id, userId } of forgotten) {
    const closed = await inTurn(db, userId, async (tx) => {
      const running = await runningOf(tx, userId);
      // Bisa saja baru dihentikan orangnya, atau sudah diganti penghitung lain.
      if (running?.id !== id) return null;
      const until = guessEnd(new Date(running.startedAt!), running.date, workEnd, timezone);
      return { running, until, saved: await finishTimer(tx, running, until) };
    });
    if (!closed) continue;
    const { taskCode, taskId, projectId } = closed.running;
    const result = closed.saved
      ? `jadi dicatat sampai jam ${localTime(closed.until, timezone).replace(":", ".")}. Perbaiki kalau tidak sesuai.`
      : "dan tidak dicatat karena waktumu di hari itu sudah penuh 24 jam.";
    await notifySystem(db, now, [userId], { text: `Penghitung waktu di ${taskCode} lupa dimatikan, ${result}`, taskId, projectId });
    publish({ type: "timer", userId });
    if (closed.saved) publish({ type: "project", projectId });
  }
}
