import type { Attachment, Board, Notification, TaskDetail, TimeEntry, TrashedTask, UploadTicket, WorkBlock } from "@karsa/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { sweepFiles } from "./jobs/files.ts";
import { subscribe, type LiveEvent } from "./lib/events.ts";
import { openStorages } from "./lib/storage.ts";
import { attachments, timeEntries } from "./schema.ts";
import { purgeTrash } from "./services/trash.ts";
import { startTestApp, type Session, type TestApp } from "./testing.ts";

let test: TestApp;
let dir: string;
let owner: Session;
let budi: Session;
let sari: Session;
let client: Session;
let ids: Record<string, string>;
let project: string;

const at = (time: string, date = "2026-12-21") => (test.clock = new Date(`${date}T${time}+07:00`));

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "karsa-sampah-"));
  const storages = openStorages({ filesDir: dir, r2: null, maxFileBytes: 1_000_000, storageLimitBytes: 10_000_000, appUrl: "https://karsa.test" });
  test = await startTestApp({ storages });
  owner = test.owner;
  budi = await test.invite("Budi", { role: "member" });
  project = await test.newProject("Website Klien");
  sari = await test.invite("Sari", { role: "member", allProjects: false, projectIds: [project] });
  client = await test.invite("Klien", { role: "client", projectIds: [project] });
  ids = Object.fromEntries(Object.entries(await test.people()).map(([name, p]) => [name, p.id]));
}, 60_000);
afterAll(async () => {
  await test.close();
  await rm(dir, { recursive: true, force: true });
});
beforeEach(async () => {
  at("09:00:00");
  await test.handle.db.delete(timeEntries);
});

const detail = (id: string, who = owner) => who.ok<TaskDetail>("GET", `/api/tasks/${id}`);
const board = () => owner.ok<Board>("GET", `/api/projects/${project}`);
const remove = (id: string, who = owner) => who.ok("DELETE", `/api/tasks/${id}`);
const restore = (id: string, who = owner) => who.ok<{ id: string; projectId: string }>("POST", `/api/tasks/${id}/restore`);
const trashed = (who = owner) => who.ok<TrashedTask[]>("GET", `/api/projects/${project}/trash`);
const link = (from: string, type: string, to: string) => owner.ok("POST", `/api/tasks/${from}/links`, { type, taskId: to });
async function upload(taskId: string, content: string): Promise<Attachment> {
  const { id, file } = await budi.ok<UploadTicket>("POST", `/api/tasks/${taskId}/attachments`, { name: "a.txt", mime: "text/plain", size: content.length });
  expect((await test.app.request(file.url, { method: "PUT", headers: file.headers, body: content })).status).toBe(200);
  return budi.ok<Attachment>("POST", `/api/attachments/${id}/done`);
}

describe("mengembalikan tugas", () => {
  it("lengkap seperti sebelum dihapus", async () => {
    const { id: label } = await owner.ok<{ id: string }>("POST", "/api/labels", { name: "Desain", color: "blue" });
    const other = await test.newTask(owner, project, { title: "Lainnya" });
    const task = await test.newTask(owner, project, {
      title: "Beranda \"baru\" é 🙂",
      description: "Baris satu\nBaris dua",
      priority: "high",
      startDate: "2026-12-22",
      dueDate: "2026-12-24",
      estimateMin: 90,
      assigneeIds: [ids.Budi, ids.Sari],
      labelIds: [label],
      repeat: { every: 1, unit: "week", weekdays: [4] },
    });
    const child = await test.newTask(budi, project, { title: "Subtugas", parentId: task, assigneeIds: [ids.Budi] });
    await budi.ok("POST", `/api/tasks/${task}/comments`, { body: "Sudah kulihat" });
    await budi.ok("POST", `/api/tasks/${child}/comments`, { body: "Yang ini belum" });
    await budi.ok("POST", "/api/time", { taskId: child, date: "2026-12-21", minutes: 45, note: "riset" });
    const block = await owner.ok<WorkBlock>("POST", "/api/blocks", { taskId: task, date: "2026-12-22", start: "09:00", end: "10:30", userId: ids.Budi });
    await link(other, "blocks", task);
    const file = await upload(task, "isi berkas");

    const read = async () => ({ task: await detail(task), child: await detail(child), order: (await board()).tasks.map((t) => t.id), inbox: await budi.ok<Notification[]>("GET", "/api/notifications") });
    const before = await read();
    await remove(task);
    for (const id of [task, child]) expect((await owner.fails("GET", `/api/tasks/${id}`))[0]).toBe(404);
    expect((await budi.fails("GET", `/api/attachments/${file.id}/file`))[0]).toBe(404);
    expect(await trashed()).toEqual([
      { id: task, code: before.task.code, title: before.task.title, subtasks: 1, deletedBy: ids.Andi, deletedAt: test.clock.toISOString() },
    ]);

    expect(await restore(task)).toEqual({ id: task, projectId: project });
    const after = await read();
    expect(after.task.activities.find((a) => a.text.startsWith("mengembalikan"))).toBeDefined();
    const plain = (t: TaskDetail) => ({ ...t, activities: t.activities.filter((a) => !a.text.startsWith("mengembalikan")) });
    expect({ ...after, task: plain(after.task) }).toEqual(before);
    expect(after.task.attachments).toEqual([file]);
    const opened = await budi.send("GET", `/api/attachments/${file.id}/file`);
    expect(await (await test.app.request(opened.headers.get("location")!)).text()).toBe("isi berkas");
    const blocks = await owner.ok<WorkBlock[]>("GET", `/api/tasks/${task}/blocks`);
    expect(blocks.map((b) => b.id)).toEqual([block.id]);

    expect(await trashed()).toEqual([]);
    expect(await owner.fails("POST", `/api/tasks/${task}/restore`)).toEqual([404, "Tugas itu sudah tidak ada di tempat sampah"]);
    // Nomor berikutnya tidak bertabrakan dengan tugas yang kembali.
    const next = await test.newTask(owner, project, { title: "Sesudahnya" });
    expect((await detail(next)).code).not.toBe(before.task.code);
    // Bisa dihapus lagi.
    await remove(task);
    await restore(task);
  });

  it("kembali sekali saja walau ditekan bersamaan", async () => {
    const task = await test.newTask(owner, project, { title: "Dobel" });
    await remove(task);
    const answers = await Promise.all([1, 2, 3].map(() => owner.send("POST", `/api/tasks/${task}/restore`)));
    expect(answers.map((r) => r.status).toSorted()).toEqual([200, 404, 404]);
  });

  it("menyesuaikan yang sudah tidak ada", async () => {
    const { id: label } = await owner.ok<{ id: string }>("POST", "/api/labels", { name: "Sementara", color: "red" });
    const { id: lane } = await owner.ok<{ id: string }>("POST", `/api/projects/${project}/columns`, { name: "Sementara" });
    const leaving = await test.invite("Tono", { role: "member" });
    const tono = (await test.people()).Tono!.id;
    const other = await test.newTask(owner, project, { title: "Terkait" });
    const parent = await test.newTask(owner, project, { title: "Induk" });
    const task = await test.newTask(leaving, project, { title: "Lama", columnId: lane, labelIds: [label], assigneeIds: [tono, ids.Budi] });
    const child = await test.newTask(owner, project, { title: "Anak", parentId: parent });
    await link(task, "relates", other);
    await remove(task);
    await remove(child);
    await remove(parent);
    await owner.ok("DELETE", `/api/labels/${label}`);
    await owner.ok("DELETE", `/api/columns/${lane}`);
    await remove(other);
    await owner.ok("PATCH", `/api/members/${tono}`, { active: false });

    await restore(task);
    const back = await detail(task);
    expect(back).toMatchObject({ labelIds: [], assigneeIds: [ids.Budi], links: [], columnId: (await board()).columns[0]!.id });
    await restore(child);
    expect((await detail(child)).parentId).toBeNull();
    await restore(parent);
    await restore(other);
  });

  it("tidak membuat dua tugas saling menunggu", async () => {
    const [first, middle, last] = await Promise.all(["Awal", "Tengah", "Akhir"].map((title) => test.newTask(owner, project, { title })));
    await link(first!, "blocks", middle!);
    await link(middle!, "blocks", last!);
    await remove(middle!);
    await link(last!, "blocks", first!);
    await restore(middle!);
    const { links } = await detail(middle!);
    // Satu arah saja yang kembali; keduanya sekaligus akan jadi lingkaran.
    expect(links).toHaveLength(1);
  });
});

describe("penghitung waktu", () => {
  const running = async (who: Session) => (await who.ok<{ running: TimeEntry | null }>("GET", "/api/timer")).running;
  const entries = (id: string) => owner.ok<TimeEntry[]>("GET", `/api/tasks/${id}/time`);

  it("jalan terus kalau langsung diurungkan, dan pemiliknya dikabari", async () => {
    const task = await test.newTask(owner, project, { title: "Diukur" });
    await budi.ok("POST", "/api/timer", { taskId: task });
    const seen: LiveEvent[] = [];
    const stop = subscribe((e) => seen.push(e));
    at("09:30:00");
    await remove(task);
    expect(await running(budi)).toBeNull();
    at("09:31:00");
    await restore(task);
    stop();
    expect(seen.filter((e) => e.type === "timer")).toEqual([{ type: "timer", userId: ids.Budi }, { type: "timer", userId: ids.Budi }]);
    at("10:00:00");
    expect((await budi.ok<{ stopped: TimeEntry }>("POST", "/api/timer/stop")).stopped.minutes).toBe(60);
  });

  it("berhenti di saat dihapus kalau baru dikembalikan belakangan, atau orangnya sudah mulai yang lain", async () => {
    const [late, busy, short] = await Promise.all(["Nanti", "Sibuk", "Sebentar"].map((title) => test.newTask(owner, project, { title })));
    await budi.ok("POST", "/api/timer", { taskId: late });
    at("09:30:00");
    await remove(late!);
    at("15:00:00");
    await restore(late!);
    expect((await entries(late!)).map((e) => e.minutes)).toEqual([30]);

    await budi.ok("POST", "/api/timer", { taskId: busy });
    at("15:20:00");
    await remove(busy!);
    await budi.ok("POST", "/api/timer", { taskId: short });
    await restore(busy!);
    expect((await entries(busy!)).map((e) => e.minutes)).toEqual([20]);
    expect((await running(budi))?.taskId).toBe(short);

    at("15:20:10");
    await remove(short!);
    at("18:00:00");
    await restore(short!);
    expect(await entries(short!)).toEqual([]);
  });
});

describe("hak akses", () => {
  it("anggota hanya melihat dan mengembalikan yang dihapusnya sendiri", async () => {
    await owner.ok("DELETE", `/api/projects/${project}/trash`);
    const mine = await test.newTask(budi, project, { title: "Punya Budi" });
    const hers = await test.newTask(owner, project, { title: "Punya Andi" });
    await remove(mine, budi);
    await remove(hers);
    expect((await trashed(budi)).map((t) => t.id)).toEqual([mine]);
    expect((await trashed()).map((t) => t.id).toSorted()).toEqual([mine, hers].toSorted());
    expect((await budi.fails("POST", `/api/tasks/${hers}/restore`))[0]).toBe(403);
    expect((await budi.fails("DELETE", `/api/projects/${project}/trash`))[0]).toBe(403);
    await restore(mine, budi);
    await restore(hers);
  });

  it("klien dan orang di luar proyek tidak tahu isinya", async () => {
    const secret = await test.newProject("Rahasia");
    const task = await test.newTask(owner, secret, { title: "Gaji" });
    await remove(task);
    for (const who of [sari, client]) {
      expect(await who.fails("POST", `/api/tasks/${task}/restore`)).toEqual([404, "Tugas itu sudah tidak ada di tempat sampah"]);
      expect([403, 404]).toContain((await who.fails("GET", `/api/projects/${secret}/trash`))[0]);
    }
    expect((await client.fails("GET", `/api/projects/${project}/trash`))[0]).toBe(403);
    await owner.ok("PATCH", `/api/projects/${secret}`, { archived: true });
    expect((await owner.fails("POST", `/api/tasks/${task}/restore`))[0]).toBe(409);
  });
});

describe("dibuang selamanya", () => {
  const sweep = () => sweepFiles({ ...test.options, now: test.clock });
  const rowOf = async (id: string) => (await test.handle.db.select().from(attachments).where(eq(attachments.id, id)))[0];

  it("berkasnya aman selama masih bisa dikembalikan, lalu ikut hilang setelah 30 hari", async () => {
    const [kept, old] = await Promise.all(["Baru", "Lama"].map((title) => test.newTask(owner, project, { title })));
    const [keptFile, oldFile] = [await upload(kept!, "baru"), await upload(old!, "lama")];
    const pathOf = async (id: string) => join(dir, (await rowOf(id))!.key);
    const [keptPath, oldPath] = [await pathOf(keptFile.id), await pathOf(oldFile.id)];
    await remove(old!);
    at("09:00:00", "2027-01-10");
    await remove(kept!);
    at("08:59:00", "2027-01-20");
    await purgeTrash(test.handle.db, test.clock);
    await sweep();
    expect([existsSync(keptPath), existsSync(oldPath)]).toEqual([true, true]);
    at("09:01:00", "2027-01-20");
    await purgeTrash(test.handle.db, test.clock);
    await sweep();
    expect([existsSync(keptPath), existsSync(oldPath)]).toEqual([true, false]);
    expect((await owner.fails("POST", `/api/tasks/${old}/restore`))[0]).toBe(404);
    await restore(kept!);
    expect((await detail(kept!)).attachments).toEqual([keptFile]);
  });

  it("bisa dikosongkan lebih awal", async () => {
    const task = await test.newTask(owner, project, { title: "Buang" });
    const file = await upload(task, "buang");
    await remove(task);
    await owner.ok("DELETE", `/api/projects/${project}/trash`);
    expect(await trashed()).toEqual([]);
    test.clock = new Date(test.clock.getTime() + 61 * 60_000);
    await sweep();
    expect(await rowOf(file.id)).toBeUndefined();
  });
});
