import { and, eq, isNull, lt, or } from "drizzle-orm";
import { attachments } from "../schema.ts";
import { thumbKey } from "../services/attachments.ts";
import type { JobOptions } from "./index.ts";

/** Alamat unggahnya sendiri hanya berlaku 10 menit. */
const UNFINISHED_HOURS = 1;

/** Hapus lampiran yang induknya sudah tidak ada, dan unggahan yang tidak pernah selesai. */
export async function sweepFiles({ db, storages, now }: JobOptions): Promise<void> {
  const rows = await db
    .select()
    .from(attachments)
    .where(
      or(
        and(isNull(attachments.taskId), isNull(attachments.leaveId)),
        and(isNull(attachments.readyAt), lt(attachments.createdAt, new Date(now.getTime() - UNFINISHED_HOURS * 3_600_000))),
      ),
    );
  let skipped = 0;
  for (const row of rows) {
    const storage = storages.byKind[row.storage];
    if (!storage) {
      skipped++;
      continue;
    }
    try {
      await storage.remove([row.key, thumbKey(row.key)]);
      await db.delete(attachments).where(eq(attachments.id, row.id));
    } catch (err) {
      console.error(`Berkas yatim ${row.id} belum bisa dihapus, dicoba lagi nanti`, err);
    }
  }
  if (skipped) console.warn(`${skipped} berkas yatim dilewati karena penyimpanannya (R2) sedang tidak diatur`);
}
