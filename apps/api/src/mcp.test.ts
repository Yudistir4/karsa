import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Board, Leave, Project, TaskDetail } from "@karsa/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openStorages } from "./lib/storage.ts";
import { startTestApp, type Session, type TestApp } from "./testing.ts";

let test: TestApp;
let owner: Session;
const keys: Record<string, string> = {};
let projectId: string;
let folder: string;

beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), "karsa-mcp-"));
  const limits = { maxFileBytes: 1024 ** 2, storageLimitBytes: 1024 ** 2, appUrl: "http://karsa.test" };
  test = await startTestApp({ storages: openStorages({ filesDir: folder, r2: null, ...limits }) });
  owner = test.owner;
  projectId = await test.newProject("Website Klien");
  const people = {
    andi: owner,
    budi: await test.invite("Budi", { role: "member" }),
    sari: await test.invite("Sari", { role: "member", allProjects: false, projectIds: [] }),
  };
  for (const [name, who] of Object.entries(people))
    keys[name] = (await who.ok<{ token: string }>("POST", "/api/tokens", { name: "Claude" })).token;
}, 60_000);
afterAll(async () => {
  await test.close();
  await rm(folder, { recursive: true, force: true });
});

async function rpc<T>(who: string, method: string, params: object): Promise<{ result?: T; error?: { message: string } }> {
  const res = await test.app.request("/mcp", {
    method: "POST",
    headers: { authorization: `Bearer ${keys[who]}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  return (await res.json()) as { result?: T; error?: { message: string } };
}
type Answer = { content: { text: string }[]; isError?: boolean };
async function ok<T = unknown>(who: string, name: string, args: object = {}): Promise<T> {
  const { result, error } = await rpc<Answer>(who, "tools/call", { name, arguments: args });
  if (!result || result.isError) throw new Error(`${name}: ${error?.message ?? result?.content[0]?.text}`);
  return JSON.parse(result.content[0]!.text) as T;
}
/** Pesan dari panggilan yang seharusnya ditolak. */
async function fails(who: string, name: string, args: object = {}): Promise<string> {
  const { result, error } = await rpc<Answer>(who, "tools/call", { name, arguments: args });
  if (result && !result.isError) throw new Error(`${name} seharusnya ditolak`);
  return error?.message ?? result!.content[0]!.text;
}
interface Tool {
  name: string;
  description: string;
  inputSchema: { properties?: Record<string, unknown>; additionalProperties?: boolean };
  annotations: { readOnlyHint?: boolean; destructiveHint?: boolean };
}
const toolsOf = async (who: string) => (await rpc<{ tools: Tool[] }>(who, "tools/list", {})).result!.tools;
const namesOf = async (who: string) => (await toolsOf(who)).map((t) => t.name);

const board = (id: string) => owner.ok<Board>("GET", `/api/projects/${id}`);

describe("yang ditawarkan", () => {
  it("mengikuti peran pemilik kunci", async () => {
    const [andi, budi] = [await namesOf("andi"), await namesOf("budi")];
    expect(andi).toEqual(expect.arrayContaining(["create_project", "share_project", "delete_label", "add_holiday", "attendance_team_day"]));
    expect(budi).toEqual(expect.arrayContaining(["create_task", "create_project", "list_tasks", "add_comment", "log_time"]));
    for (const name of ["share_project", "delete_label", "add_holiday", "attendance_team_day"]) expect(budi).not.toContain(name);
  });

  it("tidak pernah memuat absen, keputusan izin, dan pengaturan orang", async () => {
    const all = (await namesOf("andi")).join(" ");
    expect(all).not.toMatch(/check|decide|approve|member|invite|role|token|password|setting/);
  });

  it("menandai alat yang mengubah atau menghapus, dan menolak isian yang tidak dikenal", async () => {
    const tools = await toolsOf("andi");
    for (const { name, annotations } of tools) {
      if (/^(delete|update|share|cancel)_/.test(name)) expect([name, annotations.destructiveHint]).toEqual([name, true]);
      if (/^(list|get)_/.test(name)) expect([name, annotations.readOnlyHint]).toEqual([name, true]);
    }
    expect(await fails("andi", "create_project", { nama: "Salah isian" })).toMatch(/nama/);
    expect((await owner.ok<Project[]>("GET", "/api/projects")).map((p) => p.name)).not.toContain("Salah isian");
  });
});

describe("proyek", () => {
  it("dibuat lengkap dengan kolomnya, lalu diisi banyak tugas sekaligus", async () => {
    const made = await ok<Pick<Board, "project" | "columns">>("andi", "create_project", {
      name: "Buka Cabang",
      key: "cab",
      color: "teal",
      columns: [{ name: "Ide" }, { name: "Jalan", icon: "progress" }, { name: "Beres", icon: "done", isDone: true }],
    });
    expect(made.project).toMatchObject({ key: "CAB", color: "teal", url: `http://karsa.test/proyek/${made.project.id}` });
    expect(made.columns.map((c) => [c.name, c.isDone])).toEqual([["Ide", false], ["Jalan", false], ["Beres", true]]);

    const label = await ok<{ id: string }>("andi", "create_label", { name: "Sewa", color: "orange" });
    const { created, failed } = await ok<{ created: { code: string }[]; failed: { title: string; error: string }[] }>("andi", "create_tasks", {
      projectId: "CAB",
      tasks: [
        { title: "Cari ruko", dueDate: "2026-12-30", labelIds: [label.id], subtasks: ["Tanya harga", "Cek listrik"] },
        { title: "Tanggal terbalik", startDate: "2026-12-30", dueDate: "2026-12-01" },
        { title: "Pesan mesin", columnId: made.columns[1]!.id, priority: "high" },
      ],
    });
    expect(created.map((t) => t.code)).toEqual(["CAB-1", "CAB-2", "CAB-3", "CAB-4"]);
    expect(failed).toEqual([{ title: "Tanggal terbalik", error: "Tenggat tidak boleh sebelum tanggal mulai" }]);
    const { tasks } = await board(made.project.id);
    expect(tasks.find((t) => t.code === "CAB-1")).toMatchObject({ labelIds: [label.id], subtaskTotal: 2 });
    expect(tasks.find((t) => t.code === "CAB-4")).toMatchObject({ title: "Pesan mesin", columnId: made.columns[1]!.id, priority: "high" });
  });

  it("tanpa columns memakai empat kolom bawaan", async () => {
    const { columns, project } = await ok<Pick<Board, "project" | "columns">>("budi", "create_project", { name: "Biasa" });
    expect(columns.map((c) => c.name)).toEqual(["Belum mulai", "Dikerjakan", "Diperiksa", "Selesai"]);
    await ok("budi", "update_project", { projectId: project.key, name: "Biasa saja", archived: true });
    expect((await board(project.id)).project).toMatchObject({ name: "Biasa saja", archived: true });
    expect(await fails("budi", "add_column", { projectId: project.key, name: "Telat" })).toBe("Proyek ini sudah diarsipkan");
  });

  it("tugas yang salah tempat dipindah ke proyek lain, dan kode lamanya tetap dikenali", async () => {
    const made = await ok<Pick<Board, "project" | "columns">>("budi", "create_project", { name: "Tujuan Pindah", key: "TUJ" });
    const { code } = await ok<{ code: string }>("budi", "create_task", { projectId: "WK", title: "Salah tempat" });
    const moved = await ok<{ code: string }>("budi", "transfer_task", { taskId: code, projectId: "TUJ" });
    expect(moved.code).toBe("TUJ-1");
    expect(await ok<TaskDetail>("budi", "get_task", { taskId: code })).toMatchObject({ code: "TUJ-1", projectId: made.project.id });
    expect(await fails("sari", "transfer_task", { taskId: "TUJ-1", projectId: "WK" })).toBeTruthy();
    await ok("budi", "delete_task", { taskId: "TUJ-1" });
  });

  it("milik orang lain hanya bisa diubah pengelola", async () => {
    expect(await fails("budi", "update_project", { projectId: "WK", name: "Dibajak" })).toMatch(/Hanya pembuat proyek/);
  });

  it("kolomnya bisa ditambah di tengah, digeser, dan dihapus kalau kosong", async () => {
    const added = await ok<{ id: string }>("andi", "add_column", { projectId: "WK", name: "Menunggu klien", icon: "pause", index: 1 });
    const names = async () => (await board(projectId)).columns.map((c) => c.name);
    expect((await names())[1]).toBe("Menunggu klien");
    await ok("andi", "update_column", { columnId: added.id, name: "Tunggu", index: 0 });
    expect((await names())[0]).toBe("Tunggu");
    const task = await ok<{ code: string }>("andi", "create_task", { projectId: "WK", title: "Mengisi kolom", columnId: added.id });
    expect(await fails("andi", "delete_column", { columnId: added.id })).toBe("Pindahkan dulu 1 tugas di kolom ini");
    await ok("andi", "delete_task", { taskId: task.code });
    await ok("andi", "delete_column", { columnId: added.id });
    expect(await names()).toHaveLength(4);
  });

  it("link klien hanya keluar saat dinyalakan lewat share_project", async () => {
    const { publicUrl } = await ok<{ publicUrl: string }>("andi", "share_project", { projectId: "WK", on: true });
    expect((await test.app.request(publicUrl.replace("http://karsa.test/t/", "/api/public/"))).status).toBe(200);
    const token = publicUrl.split("/").at(-1)!;
    const read = JSON.stringify([await ok("andi", "list_projects"), await ok("andi", "get_project", { projectId: "WK" })]);
    expect(read).not.toContain(token);
    expect(await ok("andi", "share_project", { projectId: "WK", on: false })).toEqual({ publicUrl: null });
    expect((await test.app.request(`/api/public/${token}`)).status).toBe(404);
  });
});

describe("tugas", () => {
  it("bisa disebut dengan kodenya, tapi tidak membocorkan proyek yang tidak boleh dibuka", async () => {
    const made = await ok<{ id: string; code: string; url: string }>("andi", "create_task", { projectId: "wk", title: "Lewat kode" });
    expect(made.url).toBe(`http://karsa.test/proyek/${projectId}?tugas=${made.id}`);
    expect(await ok("andi", "get_task", { taskId: made.code.toLowerCase() })).toMatchObject({ id: made.id, title: "Lewat kode" });
    expect(await fails("sari", "get_task", { taskId: made.code })).toBe(await fails("sari", "get_task", { taskId: "ZZ-99" }));
    expect(await fails("sari", "get_project", { projectId: "WK" })).toBe(await fails("sari", "get_project", { projectId: "ZZ" }));
    expect(await ok("sari", "list_tasks")).toEqual({ total: 0, tasks: [] });
  });

  it("diurutkan di atas tugas lain, dan patokan di kolom lain ditolak", async () => {
    const { project, columns } = await ok<Pick<Board, "project" | "columns">>("andi", "create_project", { name: "Urutan", key: "URT" });
    await ok("andi", "create_tasks", { projectId: "URT", tasks: [{ title: "A" }, { title: "B" }, { title: "C" }] });
    const order = async () => (await board(project.id)).tasks.filter((t) => t.columnId === columns[0]!.id).map((t) => t.title);
    await ok("andi", "move_task", { taskId: "URT-3", beforeTaskId: "URT-1" });
    expect(await order()).toEqual(["C", "A", "B"]);
    await ok("andi", "move_task", { taskId: "URT-3" });
    expect(await order()).toEqual(["A", "B", "C"]);
    expect(await fails("andi", "move_task", { taskId: "URT-1", columnId: columns[1]!.id, beforeTaskId: "URT-2" })).toBe("beforeTaskId tidak berada di kolom itu");
    expect(await order()).toEqual(["A", "B", "C"]);
  });

  it("dari semua proyek bisa disaring dan urut menurut tenggat", async () => {
    const { columns } = await ok<Pick<Board, "columns">>("andi", "create_project", { name: "Saringan", key: "SAR" });
    const budi = (await test.people()).Budi!.id;
    await ok("andi", "create_tasks", {
      projectId: "SAR",
      tasks: [
        { title: "Tanpa tenggat" },
        { title: "Belakangan", dueDate: "2027-02-20" },
        { title: "Duluan", dueDate: "2027-02-10", assigneeIds: [budi] },
        { title: "Sudah", dueDate: "2027-02-11", columnId: columns.at(-1)!.id },
      ],
    });
    const titles = async (args: object) => (await ok<{ tasks: { title: string }[] }>("andi", "list_tasks", args)).tasks.map((t) => t.title);
    expect(await titles({ projectId: "SAR" })).toEqual(["Duluan", "Sudah", "Belakangan", "Tanpa tenggat"]);
    expect(await titles({ done: false, dueFrom: "2027-02-01", dueTo: "2027-02-28" })).toEqual(["Duluan", "Belakangan"]);
    expect(await titles({ done: true, dueFrom: "2027-02-01" })).toEqual(["Sudah"]);
    expect(await titles({ assigneeId: budi })).toEqual(["Duluan"]);
    await ok("andi", "update_project", { projectId: "SAR", archived: true });
    expect(await titles({ dueFrom: "2027-02-01" })).toEqual([]);
    expect(await titles({ projectId: "SAR", dueFrom: "2027-02-01" })).toHaveLength(3);
  });

  it("anggota hanya bisa menghapus buatannya sendiri", async () => {
    const mine = await ok<{ code: string }>("budi", "create_task", { projectId: "WK", title: "Punya Budi" });
    const hers = await ok<{ code: string }>("andi", "create_task", { projectId: "WK", title: "Punya Andi" });
    expect(await fails("budi", "delete_task", { taskId: hers.code })).toMatch(/buatanmu sendiri/);
    await ok("budi", "delete_task", { taskId: mine.code });
    expect(await fails("budi", "get_task", { taskId: mine.code })).toBe("Tugas tidak ditemukan");
    const [deleted] = await ok<{ id: string; code: string }[]>("budi", "list_deleted_tasks", { projectId: "WK" });
    expect(deleted?.code).toBe(mine.code);
    await ok("budi", "restore_task", { taskId: deleted!.id });
    expect((await ok<{ title: string }>("budi", "get_task", { taskId: mine.code })).title).toBe("Punya Budi");
  });

  it("komentar bisa dihapus lagi, dan kabarnya bisa ditandai terbaca", async () => {
    const task = await ok<{ code: string }>("andi", "create_task", { projectId: "WK", title: "Ditanya" });
    const comment = await ok<{ id: string }>("budi", "add_comment", { taskId: task.code, body: "Kapan selesai?" });
    const unread = () => ok<{ text: string }[]>("andi", "list_notifications", { unreadOnly: true });
    expect((await unread()).map((n) => n.text)).toContain('berkomentar di "Ditanya"');
    await ok("andi", "mark_notifications_read");
    expect(await unread()).toEqual([]);
    await ok("budi", "delete_comment", { commentId: comment.id });
    expect((await ok<TaskDetail>("andi", "get_task", { taskId: task.code })).comments).toEqual([]);
  });
});

describe("waktu dan izin", () => {
  it("penghitung jalan, berhenti, lalu catatannya bisa dibetulkan dan dihapus", async () => {
    const { code } = await ok<{ code: string }>("budi", "create_task", { projectId: "WK", title: "Dihitung" });
    await ok("budi", "start_timer", { taskId: code });
    test.clock = new Date(test.clock.getTime() + 30 * 60_000);
    expect(await ok("budi", "running_timer")).toMatchObject({ running: { taskCode: code } });
    const { stopped } = await ok<{ stopped: { id: string; minutes: number } }>("budi", "stop_timer");
    expect(stopped.minutes).toBe(30);
    await ok("budi", "update_time", { entryId: stopped.id, minutes: 45 });
    expect(await ok("budi", "task_time", { taskId: code })).toMatchObject([{ minutes: 45 }]);
    await ok("budi", "delete_time", { entryId: stopped.id });
    expect(await ok("budi", "task_time", { taskId: code })).toEqual([]);
  });

  it("pengajuan sendiri bisa dibatalkan, milik orang lain tidak, walaupun berhak memutuskan", async () => {
    const [kind] = await ok<{ leaveTypeId: string }[]>("budi", "leave_balance", { year: 2026 });
    const asked = await ok<Leave>("budi", "request_leave", { leaveTypeId: kind!.leaveTypeId, startDate: "2026-12-28", endDate: "2026-12-29", reason: "Keluarga" });
    expect((await ok<Leave[]>("andi", "list_leaves", { status: "pending" })).map((l) => l.id)).toContain(asked.id);
    expect(await fails("andi", "cancel_leave", { leaveId: asked.id })).toBe("Pengajuan tidak ditemukan");
    await ok("budi", "cancel_leave", { leaveId: asked.id });
    expect(await ok("budi", "list_leaves")).toEqual([]);
  });

  it("jam pengerjaan disisihkan, dipindah, dan bentroknya ketahuan", async () => {
    const budi = (await test.people()).Budi!.id;
    await ok("andi", "create_project", { name: "Jam", key: "JAM" });
    await ok("andi", "create_tasks", {
      projectId: "JAM",
      tasks: ["Satu", "Dua"].map((title) => ({ title, startDate: "2027-04-05", dueDate: "2027-04-05", estimateMin: 300, assigneeIds: [budi] })),
    });
    const overlaps = async () => (await ok<{ overlaps: { tasks: { code: string }[] }[] }>("budi", "find_clashes")).overlaps.map((o) => o.tasks.map((t) => t.code));
    test.clock = new Date("2027-04-05T01:00:00Z");
    expect(await overlaps()).toEqual([["JAM-1", "JAM-2"]]);
    await ok("budi", "plan_hours", { taskId: "JAM-1", date: "2027-04-05", start: "09:00", end: "12:00" });
    const second = await ok<{ id: string }>("andi", "plan_hours", { taskId: "JAM-2", date: "2027-04-05", start: "11:00", end: "14:00", userId: budi });
    expect(await overlaps()).toHaveLength(1);
    await ok("budi", "update_hours", { blockId: second.id, start: "13:00", end: "16:00" });
    expect(await overlaps()).toEqual([]);
    expect(await ok("sari", "list_schedule", { from: "2027-04-05", to: "2027-04-05" })).toMatchObject([
      { start: "09:00", end: "12:00", task: null },
      { start: "13:00", end: "16:00", task: null },
    ]);
    await ok("budi", "delete_hours", { blockId: second.id });
    expect(await ok("budi", "list_schedule", { from: "2027-04-05", to: "2027-04-05", userId: budi })).toMatchObject([{ task: { code: "JAM-1" } }]);
  });

  it("hari libur bisa ditambah dan dihapus", async () => {
    await ok("andi", "add_holiday", { date: "2027-03-01", endDate: "2027-03-02", name: "Rapat kerja" });
    await ok("andi", "delete_holiday", { date: "2027-03-02" });
    expect(await ok("budi", "list_holidays")).toMatchObject([{ date: "2027-03-01", name: "Rapat kerja" }]);
  });
});

it("lampiran diunggah, dibaca, lalu dihapus", async () => {
  const { code } = await ok<{ code: string }>("andi", "create_task", { projectId: "WK", title: "Berlampiran" });
  const text = "isi catatan";
  const ticket = await ok<{ attachmentId: string; method: string; url: string; headers: Record<string, string> }>("andi", "upload_attachment", {
    taskId: code,
    name: "catatan.txt",
    size: text.length,
    mime: "text/plain",
  });
  const path = (url: string) => url.replace("http://karsa.test", "");
  expect((await test.app.request(path(ticket.url), { method: ticket.method, headers: ticket.headers, body: text })).ok).toBe(true);
  await ok("andi", "finish_upload", { attachmentId: ticket.attachmentId });
  const { url } = await ok<{ url: string }>("andi", "attachment_link", { attachmentId: ticket.attachmentId });
  expect(await (await test.app.request(path(url))).text()).toBe(text);
  expect(await fails("sari", "attachment_link", { attachmentId: ticket.attachmentId })).toBe("Lampiran tidak ditemukan");
  await ok("andi", "delete_attachment", { attachmentId: ticket.attachmentId });
  expect((await ok<TaskDetail>("andi", "get_task", { taskId: code })).attachments).toEqual([]);
});
