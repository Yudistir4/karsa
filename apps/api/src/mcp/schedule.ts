import { z } from "zod";
import * as blocks from "../services/blocks.ts";
import { day, taskIdOf, taskRef, type Toolbox } from "./toolbox.ts";

const start = z.string().describe("HH:MM");
const end = z.string().describe("HH:MM, boleh 24:00");
const blockId = z.string().describe("id dari list_schedule");
const userId = z.string().optional().describe("bawaannya pemilik kunci");

/** Rencana per jam dan pemeriksaan bentroknya. */
export function scheduleTools({ ctx, read, add, change }: Toolbox): void {
  read(
    "list_schedule",
    "Rencana per jam: siapa mengerjakan tugas apa dari jam berapa sampai jam berapa. task null berarti jamnya terisi oleh proyek yang tidak bisa dibuka pemilik kunci.",
    { from: day, to: day, userId: z.string().optional() },
    async ({ userId: who, ...range }) => (await blocks.listBlocks(ctx, range)).filter((b) => !who || b.userId === who),
  );
  add(
    "plan_hours",
    "Sisihkan jam untuk mengerjakan sebuah tugas di satu hari. Tanggal mulai dan tenggat tugasnya tidak ikut berubah. Lihat list_schedule dulu supaya jamnya tidak bentrok. Pekerjaan yang belum selesai dilanjutkan dengan jam baru untuk tugas yang sama. Kalau tanggalnya melewati tenggat tugasnya (task.dueDate), beri tahu orangnya.",
    { taskId: taskRef, date: day, start, end, userId },
    async ({ taskId, ...input }) => blocks.createBlock(ctx, { ...input, taskId: await taskIdOf(ctx, taskId) }),
  );
  change(
    "update_hours",
    "Pindahkan atau ubah lamanya rencana jam. Hanya isian yang dikirim yang berubah. Yang belum sempat dikerjakan boleh dipindah. Yang sudah dijalani tapi belum selesai dibiarkan sebagai catatan, lanjutannya dibuat dengan plan_hours.",
    { blockId, date: day.optional(), start: start.optional(), end: end.optional(), userId: z.string().optional() },
    ({ blockId: id, ...input }) => blocks.updateBlock(ctx, id, input),
  );
  change("delete_hours", "Hapus satu rencana jam. Tugasnya tidak ikut terhapus.", { blockId }, (input) => blocks.deleteBlock(ctx, input.blockId));
  read(
    "find_clashes",
    "Jadwal yang bentrok mulai hari ini, dari semua proyek: orang yang punya dua sesi di jam yang sama (reason: jam) atau yang pekerjaannya lebih dari 8 jam sehari (reason: beban, jumlahnya di minutes; tugas tanpa jam dan perkiraan tidak dihitung), tugas yang jatuh saat orangnya cuti, dan tugas yang mulai sebelum yang ditunggunya selesai.",
    {},
    () => blocks.clashes(ctx),
  );
}
