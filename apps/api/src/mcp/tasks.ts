import { PRIORITIES, REPEAT_UNITS, TASK_LINKS, TRASH_DAYS } from "@karsa/shared";
import { z } from "zod";
import { can, isStaff, requireEditableProject } from "../context.ts";
import { AppError } from "../lib/errors.ts";
import { DOWNLOAD_SECONDS, UPLOAD_SECONDS } from "../lib/storage.ts";
import * as files from "../services/attachments.ts";
import * as feed from "../services/feed.ts";
import * as relations from "../services/relations.ts";
import * as tasks from "../services/tasks.ts";
import { transferTask } from "../services/transfer.ts";
import * as trash from "../services/trash.ts";
import { day, explain, projectIdOf, projectRef, slim, taskIdOf, taskRef, type Toolbox } from "./toolbox.ts";

const MAX_LISTED = 200;
const MAX_HISTORY = 20;

const taskFields = {
  description: z.string().optional(),
  priority: z.enum(PRIORITIES).optional(),
  startDate: day.nullable().optional(),
  dueDate: day.nullable().optional(),
  assigneeIds: z.array(z.string()).optional().describe("id dari list_people; menggantikan daftar yang lama"),
  labelIds: z.array(z.string()).optional().describe("id dari list_labels; menggantikan daftar yang lama"),
  estimateMin: z.number().int().nullable().optional().describe("perkiraan lama pengerjaan, dalam menit"),
  repeat: z
    .strictObject({
      every: z.number().int(),
      unit: z.enum(REPEAT_UNITS),
      weekdays: z.array(z.number().int()).optional().describe("hanya untuk week; 0 = Minggu … 6 = Sabtu"),
      monthDays: z.array(z.number().int()).optional().describe("hanya untuk month; tanggal berapa saja, misalnya [1, 7]"),
      until: day.optional(),
    })
    .nullable()
    .optional()
    .describe("tugas berulang, butuh dueDate; tugas berikutnya dibuat saat yang ini selesai. Mengubah dueDate-nya saja hanya berlaku kali ini; untuk seterusnya, kirim juga repeat dengan hari atau tanggal yang baru"),
};
const columnId = z.string().nullable().optional();

export function taskTools({ ctx, appUrl, storages, read, add, change }: Toolbox): void {
  const urlOf = (projectId: string, id: string) => `${appUrl}/proyek/${projectId}?tugas=${id}`;

  read(
    "list_tasks",
    `Tugas dari semua proyek sekaligus, yang tenggatnya paling dekat di atas (paling banyak ${MAX_LISTED}). Untuk yang terlambat: done false dan dueTo kemarin.`,
    {
      done: z.boolean().optional().describe("false = hanya yang belum selesai"),
      dueFrom: day.optional(),
      dueTo: day.optional(),
      assigneeId: z.string().optional(),
      labelId: z.string().optional(),
      projectId: projectRef.optional(),
    },
    async ({ projectId, ...filter }) => {
      const found = await tasks.listTasks(ctx, { ...filter, projectId: projectId && (await projectIdOf(ctx, projectId)) });
      return { total: found.length, tasks: found.slice(0, MAX_LISTED).map(slim) };
    },
  );
  read(
    "get_task",
    `Isi lengkap satu tugas: deskripsi, subtugas, komentar, lampiran, tugas terkait, dan ${MAX_HISTORY} riwayat terakhir`,
    { taskId: taskRef },
    async ({ taskId }) => {
      const { subtasks, activities, ...task } = await tasks.getTask(ctx, await taskIdOf(ctx, taskId));
      const history = activities.slice(0, MAX_HISTORY).map(({ userId, text, createdAt }) => ({ userId, text, createdAt }));
      return { ...task, url: urlOf(task.projectId, task.id), subtasks: subtasks.map(slim), activities: history };
    },
  );
  read("search", "Cari proyek dan tugas dari judul, isi, atau kode seperti WK-1", { query: z.string() }, ({ query }) => tasks.search(ctx, query));

  if (can(ctx.user, "tasks.edit")) editTools();
  if (can(ctx.user, "comments.write")) {
    add(
      "add_comment",
      "Tulis komentar. Bawaannya hanya terbaca tim; visibleToClient true membuatnya terbaca klien.",
      { taskId: taskRef, body: z.string(), visibleToClient: z.boolean().optional() },
      async ({ taskId, ...input }) => tasks.addComment(ctx, await taskIdOf(ctx, taskId), input),
    );
    change("delete_comment", "Hapus komentar. Tidak bisa dikembalikan.", { commentId: z.string() }, ({ commentId }) =>
      tasks.deleteComment(ctx, commentId),
    );
  }
  fileTools();

  read(
    "list_notifications",
    "Kotak masuk pemilik kunci, yang terbaru di atas",
    { unreadOnly: z.boolean().optional() },
    async ({ unreadOnly }) => (await feed.listNotifications(ctx)).filter((n) => !unreadOnly || !n.read),
  );
  change(
    "mark_notifications_read",
    "Tandai kabar sudah dibaca. Tanpa notificationId, semuanya.",
    { notificationId: z.string().optional() },
    ({ notificationId }) => feed.markRead(ctx, notificationId),
  );

  // Klien hanya memantau proyeknya, jadi alat di bawah ini tidak ditawarkan ke mereka.
  if (!isStaff(ctx.user)) return;
  read("my_tasks", "Tugas yang ditugaskan ke pemilik kunci, di semua proyek", {}, async () => (await tasks.myTasks(ctx)).map(slim));
  read("recent_activity", "Apa saja yang baru berubah di semua proyek, yang terbaru di atas", {}, async () =>
    (await feed.recentActivities(ctx)).map(({ id: _, ...a }) => a),
  );

  function editTools(): void {
    add(
      "create_task",
      "Buat tugas. Tanpa columnId masuk kolom pertama; columnId null masuk backlog.",
      { projectId: projectRef, title: z.string(), columnId, parentId: taskRef.optional().describe("isi untuk membuat subtugas"), ...taskFields },
      async ({ projectId, parentId, ...input }) => {
        const project = await projectIdOf(ctx, projectId);
        const made = await tasks.createTask(ctx, project, { ...input, parentId: parentId && (await taskIdOf(ctx, parentId)) });
        return { ...made, url: urlOf(project, made.id) };
      },
    );
    add(
      "create_tasks",
      "Buat banyak tugas sekaligus di satu proyek, urut dari atas. Yang gagal disebut di failed dan yang lain tetap dibuat, jadi ulangi yang gagal saja.",
      {
        projectId: projectRef,
        tasks: z
          .array(z.strictObject({ title: z.string(), columnId, ...taskFields, subtasks: z.array(z.string()).max(50).optional().describe("judul subtugasnya") }))
          .min(1)
          .max(50),
      },
      async ({ projectId, tasks: wanted }) => {
        const project = (await requireEditableProject(ctx, await projectIdOf(ctx, projectId))).id;
        const created: { id: string; code: string; title: string }[] = [];
        const failed: { title: string; error: string }[] = [];
        const make = async (title: string, input: object) => {
          try {
            const made = await tasks.createTask(ctx, project, { ...input, title });
            created.push({ ...made, title });
            return made.id;
          } catch (err) {
            failed.push({ title, error: explain(err) });
            return null;
          }
        };
        for (const { title, subtasks = [], ...input } of wanted) {
          const parentId = await make(title, input);
          if (parentId) for (const subtask of subtasks) await make(subtask, { parentId, columnId: input.columnId });
        }
        return { created, failed };
      },
    );
    change(
      "update_task",
      "Ubah tugas. Hanya isian yang dikirim yang berubah. Ganti columnId untuk memindahkan; null = backlog.",
      { taskId: taskRef, title: z.string().optional(), columnId, ...taskFields },
      async ({ taskId, ...input }) => tasks.updateTask(ctx, await taskIdOf(ctx, taskId), input),
    );
    change(
      "move_task",
      "Atur urutan: taruh tugas tepat di atas beforeTaskId, atau paling bawah kalau kosong. Tanpa columnId tetap di kolomnya.",
      { taskId: taskRef, columnId, beforeTaskId: taskRef.optional() },
      async ({ taskId, columnId: target, beforeTaskId }) => {
        const { task } = await tasks.findTask(ctx, await taskIdOf(ctx, taskId));
        const to = target === undefined ? task.columnId : target;
        const before = beforeTaskId ? (await tasks.findTask(ctx, await taskIdOf(ctx, beforeTaskId))).task : null;
        if (before && (before.projectId !== task.projectId || before.columnId !== to))
          throw new AppError(400, "beforeTaskId tidak berada di kolom itu");
        return tasks.moveTask(ctx, task.id, { columnId: to, beforeId: before?.id ?? null });
      },
    );
    change(
      "transfer_task",
      "Pindahkan tugas ke proyek lain beserta subtugas dan semua isinya. Kodenya ikut berganti. Yang tidak bisa membuka proyek tujuan dilepas dari tugasnya.",
      {
        taskId: taskRef,
        projectId: projectRef,
        columnId: z.string().nullable().optional().describe("kolom di proyek tujuan; null = backlog; tanpa ini, kolom yang artinya sama"),
      },
      async ({ taskId, projectId, columnId: target }) =>
        transferTask(ctx, await taskIdOf(ctx, taskId), { projectId: await projectIdOf(ctx, projectId), columnId: target }),
    );
    change(
      "delete_task",
      `Hapus tugas beserta subtugas, komentar, lampiran, dan catatan waktunya. Selama ${TRASH_DAYS} hari masih bisa dikembalikan dengan restore_task. Kalau tugasnya sudah selesai, pindahkan saja ke kolom selesai.`,
      { taskId: taskRef },
      async ({ taskId }) => trash.deleteTask(ctx, await taskIdOf(ctx, taskId)),
    );
    read("list_deleted_tasks", "Tugas yang baru dihapus dari satu proyek dan masih bisa dikembalikan", { projectId: projectRef }, async ({ projectId }) =>
      trash.listTrash(ctx, await projectIdOf(ctx, projectId)),
    );
    add(
      "restore_task",
      "Kembalikan tugas yang dihapus, lengkap dengan isinya",
      { taskId: z.string().describe("id dari list_deleted_tasks, bukan kodenya") },
      ({ taskId }) => trash.restoreTask(ctx, taskId),
    );
    add(
      "link_tasks",
      "Kaitkan dua tugas, dibaca dari taskId. blocked_by: taskId menunggu otherTaskId selesai. blocks: sebaliknya.",
      { taskId: taskRef, type: z.enum(TASK_LINKS), otherTaskId: taskRef },
      async ({ taskId, type, otherTaskId }) =>
        relations.addLink(ctx, await taskIdOf(ctx, taskId), { type, taskId: await taskIdOf(ctx, otherTaskId) }),
    );
    change("unlink_tasks", "Lepas kaitan dua tugas", { linkId: z.string().describe("id dari links di get_task") }, ({ linkId }) =>
      relations.removeLink(ctx, linkId),
    );
  }

  function fileTools(): void {
    const attachmentId = z.string().describe("id dari attachments di get_task");
    /** Penyimpanan di server sendiri memberi alamat tanpa nama situs. */
    const absolute = (url: string) => new URL(url, appUrl).href;
    read(
      "attachment_link",
      `Alamat sementara untuk membaca isi lampiran, berlaku ${DOWNLOAD_SECONDS / 60} menit`,
      { attachmentId },
      async (input) => ({ url: absolute(await files.fileUrl(ctx, storages, input.attachmentId, false)) }),
    );
    if (!can(ctx.user, "comments.write")) return;
    add(
      "upload_attachment",
      `Langkah pertama melampirkan berkas. Kirim isinya dengan PUT ke url yang dijawab, memakai headers-nya, dalam ${UPLOAD_SECONDS / 60} menit, lalu panggil finish_upload.`,
      {
        taskId: taskRef,
        name: z.string().describe("nama berkas beserta akhirannya"),
        size: z.number().int().describe("ukuran persis, dalam byte"),
        mime: z.string().optional(),
        visibleToClient: z.boolean().optional().describe("bawaannya hanya terbaca tim"),
      },
      async ({ taskId, ...input }) => {
        const { id, file } = await files.uploadToTask(ctx, storages, await taskIdOf(ctx, taskId), input);
        return { attachmentId: id, method: "PUT", ...file, url: absolute(file.url) };
      },
    );
    add("finish_upload", "Langkah kedua: tandai berkasnya sudah terkirim", { attachmentId: z.string().describe("id dari upload_attachment") }, (input) =>
      files.finishUpload(ctx, storages, input.attachmentId),
    );
    change("delete_attachment", "Hapus lampiran beserta isinya. Tidak bisa dikembalikan.", { attachmentId }, (input) =>
      files.deleteAttachment(ctx, storages, input.attachmentId),
    );
  }
}
