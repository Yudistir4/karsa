import { PRIORITIES, localDate } from "@karsa/shared";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { z } from "zod";
import { can, getSettings, type Ctx } from "./context.ts";
import { AppError } from "./lib/errors.ts";
import * as accounts from "./services/accounts.ts";
import * as attendance from "./services/attendance.ts";
import * as projects from "./services/projects.ts";
import * as tasks from "./services/tasks.ts";

/**
 * Pintu untuk asisten AI. Semua lewat layanan yang sama dengan halaman web, jadi batas aksesnya sama persis
 * dengan pemilik kunci. Absen masuk/pulang sengaja tidak disediakan: absen harus dilakukan orangnya sendiri.
 */
function buildServer(ctx: Ctx): McpServer {
  const server = new McpServer({ name: "karsa", version: "0.1.0" });

  const run = async (work: () => Promise<unknown>) => {
    try {
      return { content: [{ type: "text" as const, text: JSON.stringify((await work()) ?? { ok: true }, null, 1) }] };
    } catch (err) {
      if (!(err instanceof AppError)) console.error(err);
      const text = err instanceof AppError ? err.message : "Ada kesalahan di server";
      return { content: [{ type: "text" as const, text }], isError: true };
    }
  };
  const readOnly = { annotations: { readOnlyHint: true } };
  const id = z.string().describe("id, bukan kode seperti WK-1");
  const day = z.string().describe("YYYY-MM-DD");
  const taskFields = {
    description: z.string().optional(),
    priority: z.enum(PRIORITIES).optional(),
    startDate: day.nullable().optional(),
    dueDate: day.nullable().optional(),
    assigneeIds: z.array(z.string()).optional().describe("id dari list_people; menggantikan daftar yang lama"),
  };

  server.registerTool("whoami", { description: "Akun pemilik kunci ini dan tanggal hari ini", ...readOnly }, () =>
    run(async () => {
      const settings = await getSettings(ctx.db);
      const { id: userId, name, role, access } = ctx.user;
      return { id: userId, name, role, roleName: access.name, permissions: access.permissions, workspace: settings.workspaceName, today: localDate(ctx.now, settings.timezone) };
    }),
  );
  server.registerTool("list_people", { description: "Anggota tim beserta id-nya", ...readOnly }, () =>
    run(() => accounts.listPeople(ctx)),
  );
  server.registerTool("list_projects", { description: "Proyek yang bisa dibuka beserta kemajuannya", ...readOnly }, () =>
    run(async () => (await projects.listProjects(ctx)).map(({ publicToken: _, ...p }) => p)),
  );
  server.registerTool(
    "get_project",
    { description: "Kolom dan semua tugas di satu proyek", inputSchema: { projectId: id }, ...readOnly },
    ({ projectId }) =>
      run(async () => {
        const { project, ...rest } = await projects.getBoard(ctx, projectId);
        const { publicToken: _, ...safe } = project;
        return { project: safe, ...rest };
      }),
  );
  server.registerTool(
    "get_task",
    { description: "Isi lengkap satu tugas: deskripsi, subtugas, komentar, riwayat", inputSchema: { taskId: id }, ...readOnly },
    ({ taskId }) => run(() => tasks.getTask(ctx, taskId)),
  );
  server.registerTool("my_tasks", { description: "Tugas yang ditugaskan ke pemilik kunci", ...readOnly }, () =>
    run(() => tasks.myTasks(ctx)),
  );
  server.registerTool(
    "search",
    { description: "Cari proyek dan tugas dari judul, isi, atau kode seperti WK-1", inputSchema: { query: z.string() }, ...readOnly },
    ({ query }) => run(() => tasks.search(ctx, query)),
  );
  server.registerTool(
    "create_task",
    {
      description: "Buat tugas. Tanpa columnId masuk kolom pertama; columnId null masuk backlog.",
      inputSchema: {
        projectId: id,
        title: z.string(),
        columnId: z.string().nullable().optional(),
        parentId: z.string().optional().describe("isi untuk membuat subtugas"),
        ...taskFields,
      },
    },
    ({ projectId, ...input }) => run(() => tasks.createTask(ctx, projectId, input)),
  );
  server.registerTool(
    "update_task",
    {
      description: "Ubah tugas. Hanya isian yang dikirim yang berubah. Ganti columnId untuk memindahkan.",
      inputSchema: { taskId: id, title: z.string().optional(), columnId: z.string().nullable().optional(), ...taskFields },
    },
    ({ taskId, ...input }) => run(() => tasks.updateTask(ctx, taskId, input)),
  );
  server.registerTool(
    "add_comment",
    {
      description: "Tulis komentar. Bawaannya hanya terbaca tim; visibleToClient true membuatnya terbaca klien.",
      inputSchema: { taskId: id, body: z.string(), visibleToClient: z.boolean().optional() },
    },
    ({ taskId, ...input }) => run(() => tasks.addComment(ctx, taskId, input)),
  );
  server.registerTool(
    "attendance_month",
    {
      description: "Absensi pemilik kunci dalam sebulan. Admin boleh mengisi userId orang lain.",
      inputSchema: { month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).describe("YYYY-MM"), userId: z.string().optional() },
      ...readOnly,
    },
    ({ month, userId }) => run(() => attendance.month(ctx, month, userId)),
  );
  if (can(ctx.user, "attendance.view")) {
    server.registerTool(
      "attendance_team_day",
      { description: "Siapa yang sudah masuk, terlambat, atau izin di satu hari", inputSchema: { date: day.optional() }, ...readOnly },
      ({ date }) => run(() => attendance.teamDay(ctx, date)),
    );
    server.registerTool(
      "attendance_team_recap",
      {
        description: "Rekap absensi semua orang dalam sebulan",
        inputSchema: { month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).describe("YYYY-MM") },
        ...readOnly,
      },
      ({ month }) => run(() => attendance.teamRecap(ctx, month)),
    );
  }
  return server;
}

/** Tanpa sesi: tiap permintaan berdiri sendiri, jadi server boleh dinyalakan ulang kapan saja. */
export async function handleMcp(ctx: Ctx, request: Request): Promise<Response> {
  const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true });
  await buildServer(ctx).connect(transport);
  return transport.handleRequest(request);
}
