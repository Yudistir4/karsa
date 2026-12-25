import type { Attachment } from "@karsa/shared";
import { and, asc, eq, isNotNull } from "drizzle-orm";
import { isStaff, type Ctx } from "../context.ts";
import { attachments } from "../schema.ts";

export const toAttachment = (a: typeof attachments.$inferSelect): Attachment => ({
  id: a.id,
  name: a.name,
  mime: a.mime,
  size: a.size,
  userId: a.userId,
  visibleToClient: a.visibleToClient,
  hasThumb: a.hasThumb,
  width: a.width,
  height: a.height,
  createdAt: a.createdAt.toISOString(),
});

/** Akses ke tugasnya sudah harus diperiksa pemanggil. */
export async function listAttachments(ctx: Ctx, { taskId }: { taskId: string }): Promise<Attachment[]> {
  const rows = await ctx.db
    .select()
    .from(attachments)
    .where(
      and(
        eq(attachments.taskId, taskId),
        isNotNull(attachments.readyAt),
        isStaff(ctx.user) ? undefined : eq(attachments.visibleToClient, true),
      ),
    )
    .orderBy(asc(attachments.createdAt));
  return rows.map(toAttachment);
}

/** Bukti yang menempel di pengajuan izin, dikelompokkan per pengajuan. Akses ke pengajuannya sudah harus diperiksa pemanggil. */
export async function attachmentsByLeave(_ctx: Ctx, _leaveIds: string[]): Promise<Map<string, Attachment[]>> {
  return new Map();
}
