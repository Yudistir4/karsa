import { and, eq, isNull, lt, or } from "drizzle-orm";
import { attachments } from "../schema.ts";
import { PERMIT_MS, thumbKey } from "../services/attachments.ts";
import type { JobOptions } from "./index.ts";

/** Hapus lampiran yang induknya sudah tidak ada dan unggahan yang tidak pernah selesai, setelah izin mengunggahnya pasti mati. */
export async function sweepFiles({ db, storages, now }: JobOptions): Promise<void> {
  const rows = await db
    .select()
    .from(attachments)
    .where(
      and(
        lt(attachments.createdAt, new Date(now.getTime() - PERMIT_MS)),
        or(isNull(attachments.readyAt), and(isNull(attachments.taskId), isNull(attachments.leaveId), isNull(attachments.trashId))),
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
