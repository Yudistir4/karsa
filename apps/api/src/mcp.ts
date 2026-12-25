import { PRIORITIES, REPEAT_UNITS, TASK_LINKS, localDate, timeReportQuery, yearQuery } from "@karsa/shared";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { z } from "zod";
import { can, getSettings, isStaff, type Ctx } from "./context.ts";
import { AppError, parse, safeError } from "./lib/errors.ts";
import * as accounts from "./services/accounts.ts";
import * as attendance from "./services/attendance.ts";
import * as leaves from "./services/leaves.ts";
import * as projects from "./services/projects.ts";
import * as relations from "./services/relations.ts";
import * as tasks from "./services/tasks.ts";
import * as time from "./services/time.ts";

/**
 * Pintu untuk asisten AI. Semua lewat layanan yang sama dengan halaman web, jadi batas aksesnya sama persis
 * dengan pemilik kunci. Absen masuk/pulang sengaja tidak disediakan: absen harus dilakukan orangnya sendiri.
 */
function buildServer(ctx: Ctx): McpServer {
  const server = new McpServer({ name: "karsa", version: "0.2.0" });

  const run = async (work: () => Promise<unknown>) => {
    try {
      return { content: [{ type: "text" as const, text: JSON.stringify((await work()) ?? { ok: true }, null, 1) }] };
    } catch (err) {
      if (!(err instanceof AppError)) console.error(safeError(err));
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
    estimateMin: z.number().int().nullable().optional().describe("perkiraan lama pengerjaan, dalam menit"),
    repeat: z
      .object({
        every: z.number().int(),
        unit: z.enum(REPEAT_UNITS),
        weekdays: z.array(z.number().int()).optional().describe("hanya untuk week; 0 = Minggu … 6 = Sabtu"),
        until: day.optional(),
      })
      .nullable()
      .optional()
      .describe("tugas berulang, butuh dueDate; tugas berikutnya dibuat saat yang ini selesai"),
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
    { description: "Isi lengkap satu tugas: deskripsi, subtugas, komentar, lampiran, tugas terkait, riwayat", inputSchema: { taskId: id }, ...readOnly },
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
  // Klien hanya memantau proyeknya, jadi alat di bawah ini tidak ditawarkan ke mereka.
  if (!isStaff(ctx.user)) return server;

  server.registerTool(
    "link_tasks",
    {
      description:
        "Kaitkan dua tugas, dibaca dari taskId. blocked_by: taskId menunggu otherTaskId selesai. blocks: sebaliknya. Hapus dengan unlink_tasks.",
      inputSchema: { taskId: id, type: z.enum(TASK_LINKS), otherTaskId: id },
    },
    ({ taskId, type, otherTaskId }) => run(() => relations.addLink(ctx, taskId, { type, taskId: otherTaskId })),
  );
  server.registerTool(
    "unlink_tasks",
    { description: "Lepas kaitan dua tugas", inputSchema: { linkId: z.string().describe("id dari links di get_task") } },
    ({ linkId }) => run(() => relations.removeLink(ctx, linkId)),
  );
  server.registerTool(
    "log_time",
    {
      description: "Catat waktu kerja pemilik kunci di sebuah tugas",
      inputSchema: { taskId: id, date: day, minutes: z.number().int(), note: z.string().optional() },
    },
    (input) => run(() => time.logTime(ctx, input)),
  );
  server.registerTool(
    "time_report",
    {
      description: "Waktu tercatat di sebuah rentang, per orang dan per proyek. Tanpa akses tim hanya milik pemilik kunci.",
      inputSchema: { from: day, to: day, userId: z.string().optional(), projectId: z.string().optional() },
      ...readOnly,
    },
    (query) => run(() => time.report(ctx, parse(timeReportQuery, query))),
  );
  server.registerTool(
    "who_is_away",
    { description: "Siapa yang izin, sakit, atau cuti di sebuah rentang", inputSchema: { from: day, to: day }, ...readOnly },
    (range) => run(() => leaves.listAway(ctx, range)),
  );
  server.registerTool("list_holidays", { description: "Hari libur yang tercatat", ...readOnly }, () =>
    run(() => leaves.listHolidays(ctx)),
  );
  if (ctx.user.tracked) {
    server.registerTool(
      "leave_balance",
      { description: "Sisa jatah cuti dan izin pemilik kunci", inputSchema: { year: z.number().int() }, ...readOnly },
      ({ year }) => run(() => leaves.myBalances(ctx, parse(yearQuery, { year }).year)),
    );
    server.registerTool(
      "request_leave",
      {
        description: "Ajukan izin, sakit, atau cuti atas nama pemilik kunci. Tetap harus disetujui seperti biasa.",
        inputSchema: { leaveTypeId: z.string().describe("id dari leave_balance"), startDate: day, endDate: day, reason: z.string() },
      },
      (input) => run(() => leaves.requestLeave(ctx, input)),
    );
  }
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
