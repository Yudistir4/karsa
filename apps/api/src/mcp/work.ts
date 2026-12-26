import { timeReportQuery, yearQuery } from "@karsa/shared";
import { z } from "zod";
import { can } from "../context.ts";
import { parse } from "../lib/errors.ts";
import * as attendance from "../services/attendance.ts";
import * as leaves from "../services/leaves.ts";
import * as time from "../services/time.ts";
import { day, projectIdOf, projectRef, taskIdOf, taskRef, type Toolbox } from "./toolbox.ts";

const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).describe("YYYY-MM");
const entryId = z.string().describe("id dari task_time atau time_report");
const minutes = z.number().int();

/** Catatan waktu pemilik kunci, dan milik tim kalau perannya boleh. */
export function timeTools({ ctx, read, add, change }: Toolbox): void {
  read("running_timer", "Penghitung waktu pemilik kunci yang sedang jalan", {}, async () => ({ running: await time.runningTimer(ctx) }));
  add("start_timer", "Mulai penghitung waktu di sebuah tugas. Yang sedang jalan di tugas lain dihentikan dan dicatat.", { taskId: taskRef }, async ({ taskId }) =>
    time.startTimer(ctx, { taskId: await taskIdOf(ctx, taskId) }),
  );
  change("stop_timer", "Hentikan penghitung yang sedang jalan dan catat waktunya", {}, async () => ({ stopped: await time.stopTimer(ctx) }));
  add(
    "log_time",
    "Catat waktu kerja pemilik kunci di sebuah tugas",
    { taskId: taskRef, date: day, minutes, note: z.string().optional() },
    async ({ taskId, ...input }) => time.logTime(ctx, { ...input, taskId: await taskIdOf(ctx, taskId) }),
  );
  change(
    "update_time",
    "Betulkan catatan waktu. Hanya isian yang dikirim yang berubah.",
    { entryId, date: day.optional(), minutes: minutes.optional(), note: z.string().optional() },
    (input) => time.updateTime(ctx, input.entryId, input),
  );
  change("delete_time", "Hapus catatan waktu. Tidak bisa dikembalikan.", { entryId }, (input) => time.deleteTime(ctx, input.entryId));
  read("task_time", "Semua waktu yang tercatat di satu tugas", { taskId: taskRef }, async ({ taskId }) => time.taskTime(ctx, await taskIdOf(ctx, taskId)));
  read(
    "time_report",
    "Waktu tercatat di sebuah rentang, per orang dan per proyek. Tanpa akses tim hanya milik pemilik kunci.",
    { from: day, to: day, userId: z.string().optional(), projectId: projectRef.optional() },
    async ({ projectId, ...query }) =>
      time.report(ctx, parse(timeReportQuery, { ...query, projectId: projectId && (await projectIdOf(ctx, projectId)) })),
  );
}

/** Absen masuk, pulang, dan pembetulannya tidak ada di sini, begitu juga memutuskan izin: itu harus dilakukan orangnya. */
export function attendanceTools({ ctx, read, add, change }: Toolbox): void {
  read("who_is_away", "Siapa yang izin, sakit, atau cuti di sebuah rentang", { from: day, to: day }, (range) => leaves.listAway(ctx, range));
  read("list_holidays", "Hari libur yang tercatat", {}, () => leaves.listHolidays(ctx));
  if (can(ctx.user, "attendance.settings")) {
    add(
      "add_holiday",
      "Tambah hari libur untuk satu tim. Tanggal yang sudah ada diganti namanya.",
      { date: day, endDate: day.optional().describe("isi kalau lebih dari sehari"), name: z.string() },
      (input) => leaves.addHoliday(ctx, input),
    );
    change("delete_holiday", "Hapus satu hari libur", { date: day }, ({ date }) => leaves.deleteHoliday(ctx, date));
  }
  read(
    "list_leaves",
    "Pengajuan izin, sakit, dan cuti beserta keputusannya. Tanpa hak memutuskan hanya milik pemilik kunci.",
    { status: z.enum(["pending", "approved", "rejected"]).optional() },
    async ({ status }) => (await leaves.listLeaves(ctx)).filter((l) => !status || l.status === status),
  );
  if (ctx.user.tracked) {
    read("leave_balance", "Sisa jatah cuti dan izin pemilik kunci", { year: z.number().int() }, (query) => leaves.myBalances(ctx, parse(yearQuery, query).year));
    add(
      "request_leave",
      "Ajukan izin, sakit, atau cuti atas nama pemilik kunci. Tetap harus disetujui seperti biasa.",
      { leaveTypeId: z.string().describe("id dari leave_balance"), startDate: day, endDate: day, reason: z.string() },
      (input) => leaves.requestLeave(ctx, input),
    );
    change("cancel_leave", "Batalkan pengajuan milik pemilik kunci sendiri", { leaveId: z.string() }, ({ leaveId }) =>
      leaves.cancelLeave(ctx, leaveId, { ownOnly: true }),
    );
    read("attendance_today", "Status absen pemilik kunci hari ini", {}, async () => {
      const { settings: _, ...today } = await attendance.today(ctx);
      return today;
    });
  }
  read(
    "attendance_month",
    "Absensi pemilik kunci dalam sebulan. Admin boleh mengisi userId orang lain.",
    { month, userId: z.string().optional() },
    (input) => attendance.month(ctx, input.month, input.userId),
  );
  if (!can(ctx.user, "attendance.view")) return;
  read("attendance_team_day", "Siapa yang sudah masuk, terlambat, atau izin di satu hari", { date: day.optional() }, ({ date }) => attendance.teamDay(ctx, date));
  read("attendance_team_recap", "Rekap absensi semua orang dalam sebulan", { month }, (input) => attendance.teamRecap(ctx, input.month));
}
