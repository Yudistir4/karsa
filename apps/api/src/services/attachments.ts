import { updateAttachmentInput, uploadInput, type Attachment, type StorageInfo, type UploadTicket } from "@karsa/shared";
import { and, asc, count, eq, gt, inArray, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
import { can, isStaff, loadUser, OWNER, requireEditableProject, requirePermission, type Ctx, type ProjectRow } from "../context.ts";
import type { Db } from "../db.ts";
import { AppError, forbidden, notFound, parse } from "../lib/errors.ts";
import { publish } from "../lib/events.ts";
import { newId } from "../lib/ids.ts";
import type { Storage, Storages } from "../lib/storage.ts";
import { attachments, leaves, settings } from "../schema.ts";
import { logActivity } from "./feed.ts";
import { findTask } from "./tasks.ts";

type AttachmentRow = typeof attachments.$inferSelect;

const THUMB_MIME = "image/webp";
const MAX_THUMB_BYTES = 300_000;
const DOWNLOAD_ONLY = "application/octet-stream";
/** Aplikasinya mengirim satu per satu dan membersihkan yang gagal, jadi pemakaian biasa tidak pernah sebanyak ini. */
const MAX_UNFINISHED = 10;
/** Sama, tetapi termasuk yang sudah dihapus dan izinnya masih bisa dipakai. Longgar, karena unggahan yang gagal di sinyal jelek juga dihapus. */
const MAX_PERMITS = 30;
/**
 * Izin mengunggah tidak bisa ditarik lagi. Umurnya 10 menit, dan kiriman yang lambat bisa selesai jauh setelahnya. Jadi lampiran yang
 * dihapus sebelum lewat sejam barisnya disimpan dulu: tetap dihitung, dan yang telanjur masuk ikut dibersihkan (jobs/files.ts).
 */
export const PERMIT_MS = 3_600_000;
const STORAGE_FULL = "Penyimpanan tim sudah penuh. Hapus lampiran lama atau minta admin menambah batasnya.";
/** Hanya jenis ini yang dibuka di browser. SVG, HTML, dan XML bisa memuat skrip, jadi selalu diunduh. */
const INLINE = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/avif",
  "application/pdf",
  "video/mp4",
  "video/webm",
  "video/ogg",
  "audio/mpeg",
  "audio/mp4",
  "audio/x-m4a",
  "audio/webm",
  "audio/ogg",
  "audio/wav",
  "audio/x-wav",
  "text/plain",
]);

/** Gambar kecil disimpan di sebelah berkas aslinya. */
export const thumbKey = (key: string) => `${key}.kecil`;

export const toAttachment = (a: AttachmentRow): Attachment => ({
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

/** Buang folder, huruf kendali, dan penanda arah teks yang bisa menyamarkan akhiran nama berkas. */
function cleanName(name: string): string {
  const base = name.split(/[\\/]/).at(-1)!.replace(/[\p{Cc}\p{Cs}\u202a-\u202e\u2066-\u2069]/gu, "").trim();
  return /^\.*$/.test(base) ? "berkas" : base;
}

function cleanMime(mime: string): string {
  const base = mime.split(";")[0]!.trim().toLowerCase();
  return /^[\w.+-]+\/[\w.+-]+$/.test(base) ? base : DOWNLOAD_ONLY;
}

function readableSize(bytes: number): string {
  const mb = bytes / 1024 ** 2;
  const format = (n: number) => n.toLocaleString("id-ID", { maximumFractionDigits: 1 });
  return mb >= 1024 ? `${format(mb / 1024)} GB` : `${format(mb)} MB`;
}

function storageOf(storages: Storages, row: AttachmentRow): Storage {
  const storage = storages.byKind[row.storage];
  if (!storage) throw new AppError(409, "Penyimpanan tempat berkas ini berada sedang tidak terpasang. Hubungi admin.");
  return storage;
}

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
export async function attachmentsByLeave(ctx: Ctx, leaveIds: string[]): Promise<Map<string, Attachment[]>> {
  const out = new Map<string, Attachment[]>();
  if (!leaveIds.length) return out;
  const rows = await ctx.db
    .select()
    .from(attachments)
    .where(and(inArray(attachments.leaveId, leaveIds), isNotNull(attachments.readyAt)))
    .orderBy(asc(attachments.createdAt));
  for (const row of rows) out.set(row.leaveId!, [...(out.get(row.leaveId!) ?? []), toAttachment(row)]);
  return out;
}

/** Pengajuan izin hanya terlihat oleh yang mengajukan dan yang memutuskan. */
async function findLeave(ctx: Ctx, leaveId: string) {
  const [leave] = await ctx.db.select().from(leaves).where(eq(leaves.id, leaveId));
  const visible = leave && isStaff(ctx.user) && (leave.userId === ctx.user.id || can(ctx.user, "leaves.decide"));
  if (!visible) throw notFound("Pengajuan");
  return leave;
}

/** Lampiran yang boleh dilihat peminta. `project` null = menempel di pengajuan izin. */
async function findAttachment(ctx: Ctx, id: string): Promise<{ row: AttachmentRow; project: ProjectRow | null }> {
  const [row] = await ctx.db.select().from(attachments).where(eq(attachments.id, id));
  // Unggahan yang belum selesai hanya urusan pengunggahnya.
  if (!row || (!row.readyAt && row.userId !== ctx.user.id) || (!isStaff(ctx.user) && !row.visibleToClient)) throw notFound("Lampiran");
  try {
    if (row.taskId) return { row, project: (await findTask(ctx, row.taskId)).project };
    if (row.leaveId) await findLeave(ctx, row.leaveId);
  } catch (err) {
    throw err instanceof AppError ? notFound("Lampiran") : err;
  }
  if (!row.leaveId) throw notFound("Lampiran");
  return { row, project: null };
}

const announce = (project: ProjectRow | null) =>
  publish(project ? { type: "project", projectId: project.id } : { type: "attendance" });

/** Unggahan yang belum selesai ikut dihitung, karena isinya bisa saja sudah sampai di penyimpanan. */
const usedBytes = async (db: Db): Promise<number> => {
  const [row] = await db
    .select({ n: sql<number>`coalesce(sum(${attachments.size} + ${attachments.thumbSize}), 0)::float8` })
    .from(attachments);
  return row!.n;
};

/** Antre di baris pengaturan, supaya beberapa unggahan bersamaan tidak lolos melewati batas total. */
const lockStorage = (tx: Db) => tx.select({ id: settings.id }).from(settings).where(eq(settings.id, 1)).for("update");

export async function uploadToTask(ctx: Ctx, storages: Storages, taskId: string, input: unknown): Promise<UploadTicket> {
  const { project } = await findTask(ctx, taskId);
  requirePermission(ctx, "comments.write");
  if (project.archived) throw new AppError(409, "Proyek ini sudah diarsipkan");
  return createUpload(ctx, storages, { taskId }, input);
}

export async function uploadToLeave(ctx: Ctx, storages: Storages, leaveId: string, input: unknown): Promise<UploadTicket> {
  const leave = await findLeave(ctx, leaveId);
  if (leave.status === "rejected" && !can(ctx.user, "leaves.decide")) throw new AppError(409, "Pengajuan ini sudah ditolak");
  return createUpload(ctx, storages, { leaveId }, input);
}

async function createUpload(
  ctx: Ctx,
  storages: Storages,
  target: { taskId: string } | { leaveId: string },
  input: unknown,
): Promise<UploadTicket> {
  const { thumbSize, width, height, ...data } = parse(uploadInput, input);
  if (data.size > storages.maxFileBytes) throw new AppError(413, `Berkas maksimal ${readableSize(storages.maxFileBytes)}`);
  const storage = storages.primary;
  const mime = cleanMime(data.mime);
  const row = await ctx.db.transaction(async (tx) => {
    await lockStorage(tx);
    const deleted = and(isNull(attachments.taskId), isNull(attachments.leaveId), isNull(attachments.trashId));
    const [open] = await tx
      .select({ permits: count(), unfinished: sql<number>`(count(*) filter (where not (${deleted})))::int` })
      .from(attachments)
      .where(and(eq(attachments.userId, ctx.user.id), or(isNull(attachments.readyAt), deleted)));
    if (open!.unfinished >= MAX_UNFINISHED || open!.permits >= MAX_PERMITS)
      throw new AppError(429, "Masih banyak unggahanmu yang belum selesai. Coba lagi satu jam lagi.");
    if ((await usedBytes(tx)) + data.size + (thumbSize ?? 0) > storages.limitBytes) throw new AppError(409, STORAGE_FULL);
    const [created] = await tx
      .insert(attachments)
      .values({
        ...target,
        userId: ctx.user.id,
        name: cleanName(data.name),
        mime,
        size: data.size,
        storage: storage.kind,
        key: `${ctx.now.toISOString().slice(0, 7)}/${newId()}`,
        hasThumb: thumbSize !== undefined,
        thumbSize: thumbSize ?? 0,
        width: width ?? null,
        height: height ?? null,
        // Berkas dari klien pasti terlihat klien; berkas tim internal kecuali sengaja dibuka.
        visibleToClient: "taskId" in target && (!isStaff(ctx.user) || data.visibleToClient),
        createdAt: ctx.now,
      })
      .returning();
    return created!;
  });
  return {
    id: row.id,
    // Yang tidak aman dibuka juga disimpan tanpa jenis aslinya, jadi tidak pernah tampil sebagai halaman.
    file: await storage.uploadUrl(row.key, { size: row.size, mime: INLINE.has(mime) ? mime : DOWNLOAD_ONLY }),
    thumb: thumbSize ? await storage.uploadUrl(thumbKey(row.key), { size: thumbSize, mime: THUMB_MIME }) : null,
  };
}

/** Dipanggil browser setelah isinya terkirim. Aman dipanggil ulang. */
export async function finishUpload(ctx: Ctx, storages: Storages, id: string): Promise<Attachment> {
  const { row, project } = await findAttachment(ctx, id);
  if (row.userId !== ctx.user.id) throw notFound("Lampiran");
  if (row.readyAt) return toAttachment(row);
  const storage = storageOf(storages, row);
  const [file, thumb] = await Promise.all([storage.head(row.key), row.hasThumb ? storage.head(thumbKey(row.key)) : null]);
  if (file?.size !== row.size) throw new AppError(409, "Berkasnya belum sampai dengan utuh. Coba unggah lagi.");
  const hasThumb = thumb !== null && thumb.size <= MAX_THUMB_BYTES;
  const thumbSize = hasThumb ? thumb.size : 0;
  const ready = await ctx.db.transaction(async (tx) => {
    const [changed] = await tx
      .update(attachments)
      .set({ readyAt: ctx.now, hasThumb, thumbSize })
      .where(and(eq(attachments.id, id), isNull(attachments.readyAt)))
      .returning();
    if (changed && project)
      await logActivity(tx, ctx, { projectId: project.id, taskId: changed.taskId, text: `melampirkan ${row.name}` });
    return changed;
  });
  // Kalah cepat dari panggilan lain yang sama: cukup kembalikan hasilnya.
  if (!ready) return toAttachment((await findAttachment(ctx, id)).row);
  announce(project);
  return toAttachment(ready);
}

export async function updateAttachment(ctx: Ctx, id: string, input: unknown): Promise<void> {
  const { row, project } = await findAttachment(ctx, id);
  if (!project) throw new AppError(400, "Bukti izin tidak bisa dibuka untuk klien");
  await requireEditableProject(ctx, project.id);
  const { visibleToClient } = parse(updateAttachmentInput, input);
  if (!visibleToClient && (await loadUser(ctx.db, row.userId))?.access.external)
    throw new AppError(409, "Berkas dari klien selalu terlihat klien");
  await ctx.db.update(attachments).set({ visibleToClient }).where(eq(attachments.id, id));
  announce(project);
}

/** Bukti izin tidak bisa ditarik oleh yang mengajukan setelah pengajuannya diputuskan berdasarkan bukti itu. */
async function requireRemovableProof(ctx: Ctx, row: AttachmentRow, leaveId: string): Promise<void> {
  const leave = await findLeave(ctx, leaveId);
  if (can(ctx.user, "leaves.decide") && (leave.userId !== ctx.user.id || ctx.user.role === OWNER)) return;
  if (row.userId !== ctx.user.id) throw forbidden("Hanya pengunggahnya yang bisa menghapus");
  if (row.readyAt && leave.status !== "pending")
    throw new AppError(409, "Pengajuannya sudah diputuskan, jadi buktinya tidak bisa dihapus lagi");
}

export async function deleteAttachment(ctx: Ctx, storages: Storages, id: string): Promise<void> {
  const { row, project } = await findAttachment(ctx, id);
  if (project?.archived && row.readyAt) throw new AppError(409, "Proyek ini sudah diarsipkan");
  if (row.leaveId) await requireRemovableProof(ctx, row, row.leaveId);
  else if (row.userId !== ctx.user.id && !can(ctx.user, "comments.moderate"))
    throw forbidden("Hanya pengunggahnya yang bisa menghapus");
  // Isinya dulu: kalau gagal, barisnya masih ada dan bisa dicoba lagi.
  await storageOf(storages, row).remove([row.key, thumbKey(row.key)]);
  if (row.createdAt.getTime() > ctx.now.getTime() - PERMIT_MS)
    await ctx.db.update(attachments).set({ taskId: null, leaveId: null }).where(eq(attachments.id, id));
  else await ctx.db.delete(attachments).where(eq(attachments.id, id));
  if (row.readyAt) announce(project);
}

/** Alamat sementara untuk membaca isinya. */
export async function fileUrl(ctx: Ctx, storages: Storages, id: string, download: boolean): Promise<string> {
  const { row } = await findAttachment(ctx, id);
  if (!row.readyAt) throw notFound("Lampiran");
  const safe = INLINE.has(row.mime);
  return storageOf(storages, row).downloadUrl(row.key, {
    name: row.name,
    mime: !safe ? DOWNLOAD_ONLY : row.mime === "text/plain" ? "text/plain; charset=utf-8" : row.mime,
    inline: safe && !download,
  });
}

export async function thumbUrl(ctx: Ctx, storages: Storages, id: string): Promise<string> {
  const { row } = await findAttachment(ctx, id);
  if (!row.readyAt || !row.hasThumb) throw notFound("Gambar");
  return storageOf(storages, row).downloadUrl(thumbKey(row.key), { name: `${row.name}.webp`, mime: THUMB_MIME, inline: true });
}

export async function storageInfo(ctx: Ctx, storages: Storages): Promise<StorageInfo> {
  requirePermission(ctx, "workspace.manage");
  return {
    driver: storages.primary.kind,
    usedBytes: await usedBytes(ctx.db),
    limitBytes: storages.limitBytes,
    maxFileBytes: storages.maxFileBytes,
  };
}
