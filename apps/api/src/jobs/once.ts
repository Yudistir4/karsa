import { eq } from "drizzle-orm";
import type { Db } from "../db.ts";
import { jobRuns } from "../schema.ts";

/** Sekali saja untuk setiap `key`, walau ada dua server. Kalau gagal, penandanya dilepas supaya dicoba lagi semenit kemudian. */
export async function once(db: Db, now: Date, key: string, work: () => Promise<void>): Promise<void> {
  const claimed = await db.insert(jobRuns).values({ key, ranAt: now }).onConflictDoNothing().returning({ key: jobRuns.key });
  if (!claimed.length) return;
  try {
    await work();
  } catch (err) {
    await db.delete(jobRuns).where(eq(jobRuns.key, key));
    throw err;
  }
}
