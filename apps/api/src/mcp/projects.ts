import { COLUMN_ICONS, LABEL_COLORS, type Project } from "@karsa/shared";
import { z } from "zod";
import { can } from "../context.ts";
import * as projects from "../services/projects.ts";
import { projectIdOf, projectRef, slim, type Toolbox } from "./toolbox.ts";

const color = z.enum(LABEL_COLORS);
const columnFields = {
  icon: z.enum(COLUMN_ICONS).optional(),
  isDone: z.boolean().optional().describe("true = tugas di kolom ini dianggap selesai"),
};

export function projectTools({ ctx, appUrl, read, add, change }: Toolbox): void {
  /** Link klien bisa dibuka siapa saja yang memegangnya, jadi hanya keluar lewat share_project. */
  const shown = ({ publicToken: _, ...p }: Project) => ({ ...p, url: `${appUrl}/proyek/${p.id}` });

  read("list_projects", "Proyek yang bisa dibuka beserta kemajuannya, termasuk yang diarsipkan (archived)", {}, async () =>
    (await projects.listProjects(ctx)).map(shown),
  );
  read(
    "get_project",
    "Satu proyek: kolom, tugas, garis tunggu antar tugas, dan siapa yang bisa ditugaskan",
    { projectId: projectRef, done: z.boolean().optional().describe("false = hanya yang belum selesai, true = hanya yang selesai") },
    async ({ projectId, done }) => {
      const { project, tasks, calendar: _, ...rest } = await projects.getBoard(ctx, await projectIdOf(ctx, projectId));
      return { project: shown(project), ...rest, tasks: tasks.filter((t) => done === undefined || t.done === done).map(slim) };
    },
  );
  read("list_labels", "Label tugas beserta id-nya. Dipakai bersama oleh semua proyek.", {}, () => projects.listLabels(ctx));

  if (can(ctx.user, "projects.create"))
    add(
      "create_project",
      "Buat proyek baru. Tanpa columns, isinya empat kolom: Belum mulai, Dikerjakan, Diperiksa, Selesai.",
      {
        name: z.string(),
        key: z.string().optional().describe("2–6 huruf/angka, awalan kode tugasnya. Kosong = dibuatkan dari namanya. Tidak bisa diganti lagi."),
        description: z.string().optional(),
        color: color.optional(),
        columns: z
          .array(z.strictObject({ name: z.string(), ...columnFields }))
          .optional()
          .describe("urut dari kiri; beri isDone pada kolom selesai"),
      },
      async (input) => {
        const { id } = await projects.createProject(ctx, input);
        const { project, columns } = await projects.getBoard(ctx, id);
        return { project: shown(project), columns };
      },
    );
  // Pembuat proyek boleh mengurus proyeknya sendiri; milik orang lain ditolak oleh layanannya.
  if (can(ctx.user, "projects.create") || can(ctx.user, "projects.manage")) {
    change(
      "update_project",
      "Ubah nama, deskripsi, atau warna proyek, atau arsipkan. Proyek tidak bisa dihapus, hanya diarsipkan; archived false mengembalikannya.",
      {
        projectId: projectRef,
        name: z.string().optional(),
        description: z.string().optional().describe("terbaca di halaman link klien"),
        color: color.optional(),
        archived: z.boolean().optional(),
      },
      async ({ projectId, ...input }) => projects.updateProject(ctx, await projectIdOf(ctx, projectId), input),
    );
    add(
      "add_column",
      "Tambah kolom di papan. Tanpa index masuk paling kanan.",
      { projectId: projectRef, name: z.string(), ...columnFields, index: z.number().int().optional().describe("0 = paling kiri") },
      async ({ projectId, index, ...input }) => {
        const column = await projects.createColumn(ctx, await projectIdOf(ctx, projectId), input);
        if (index === undefined) return column;
        await projects.updateColumn(ctx, column.id, { index });
        return { ...column, position: index };
      },
    );
    change(
      "update_column",
      "Ubah atau geser kolom. Menyalakan isDone membuat semua tugas di dalamnya langsung dianggap selesai.",
      { columnId: z.string(), name: z.string().optional(), ...columnFields, index: z.number().int().optional().describe("urutan baru, 0 = paling kiri") },
      ({ columnId, ...input }) => projects.updateColumn(ctx, columnId, input),
    );
    change("delete_column", "Hapus kolom yang sudah kosong", { columnId: z.string() }, ({ columnId }) => projects.deleteColumn(ctx, columnId));
  }
  if (can(ctx.user, "projects.manage"))
    change(
      "share_project",
      "Nyalakan atau matikan link klien. Siapa pun yang memegang linknya bisa melihat nama proyek, deskripsi, judul tugas, dan tanggalnya tanpa masuk. Pakai hanya kalau diminta. Mematikannya membuat link lama tidak berlaku selamanya.",
      { projectId: projectRef, on: z.boolean() },
      async ({ projectId, on }) => {
        const id = await projectIdOf(ctx, projectId);
        await projects.updateProject(ctx, id, { isPublic: on });
        const { publicToken } = (await projects.getBoard(ctx, id)).project;
        return { publicUrl: publicToken && `${appUrl}/t/${publicToken}` };
      },
    );

  if (can(ctx.user, "tasks.edit") || can(ctx.user, "workspace.manage"))
    add("create_label", "Buat label baru. Lihat list_labels dulu supaya tidak kembar.", { name: z.string(), color: color.optional() }, (input) =>
      projects.createLabel(ctx, input),
    );
  if (can(ctx.user, "workspace.manage"))
    change("delete_label", "Hapus label. Labelnya ikut lepas dari semua tugas di semua proyek.", { labelId: z.string() }, ({ labelId }) =>
      projects.deleteLabel(ctx, labelId),
    );
}
