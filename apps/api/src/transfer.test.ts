import type { Activity, Board, Notification, SearchResult, TaskDetail, TaskTransferred, TimeEntry, WorkBlock } from "@karsa/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startTestApp, type Session, type TestApp } from "./testing.ts";

let test: TestApp;
let owner: Session;
let budi: Session;
let sari: Session;
let hendra: Session;
let ids: Record<string, string>;
let from: string;
let to: string;

beforeAll(async () => {
  test = await startTestApp();
  owner = test.owner;
  from = await test.newProject("Salah Tempat");
  to = await test.newProject("Tempat Benar");
  budi = await test.invite("Budi", { role: "member" });
  sari = await test.invite("Sari", { role: "member", allProjects: false, projectIds: [from] });
  hendra = await test.invite("Hendra", { role: "client", projectIds: [from] });
  ids = Object.fromEntries(Object.entries(await test.people()).map(([name, p]) => [name, p.id]));
}, 60_000);
afterAll(() => test.close());

const detail = (id: string, who = owner) => who.ok<TaskDetail>("GET", `/api/tasks/${id}`);
const board = (id: string, who = owner) => who.ok<Board>("GET", `/api/projects/${id}`);
const transfer = (id: string, body: object, who = owner) => who.ok<TaskTransferred>("POST", `/api/tasks/${id}/transfer`, body);
const comment = (id: string, body: string, visibleToClient = false, who = owner) => who.ok("POST", `/api/tasks/${id}/comments`, { body, visibleToClient });
const laneOf = async (project: string, name: string) => (await board(project)).columns.find((c) => c.name === name)!.id;
const seenBy = async (id: string, who: Session) => (await detail(id, who)).comments.map((c) => c.body);

describe("pindah proyek", () => {
  it("membawa semua isinya, lalu kembali persis seperti semula", async () => {
    const [above, below] = [await test.newTask(owner, from, { title: "Atas" }), await test.newTask(owner, from, { title: "Bawah" })];
    const other = await test.newTask(owner, from, { title: "Ditunggu" });
    const task = await test.newTask(owner, from, {
      title: "Salah proyek",
      dueDate: "2026-12-24",
      estimateMin: 60,
      assigneeIds: [ids.Budi, ids.Sari],
      repeat: { every: 1, unit: "week", weekdays: [4] },
    });
    await owner.ok("POST", `/api/tasks/${task}/move`, { columnId: (await detail(below)).columnId, beforeId: below });
    const child = await test.newTask(owner, from, { title: "Anak", parentId: task, assigneeIds: [ids.Sari], columnId: await laneOf(from, "Selesai") });
    await comment(task, "Catatan tim");
    await budi.ok("POST", "/api/time", { taskId: child, date: "2026-12-21", minutes: 45, note: "" });
    await owner.ok("POST", "/api/blocks", { taskId: task, date: "2026-12-22", start: "09:00", end: "10:00", userId: ids.Budi });
    await owner.ok("POST", `/api/tasks/${other}/links`, { type: "blocks", taskId: task });

    const read = async () => ({ task: await detail(task), child: await detail(child), order: (await board(from)).tasks.map((t) => t.id) });
    const before = await read();
    const code = before.task.code;
    const moved = await transfer(task, { projectId: to });
    expect(moved).toEqual({ id: task, projectId: to, code: "TB-1", released: [ids.Sari], hidden: 0 });

    const after = await detail(task);
    expect(after).toMatchObject({ code: "TB-1", projectId: to, columnId: await laneOf(to, "Belum mulai"), assigneeIds: [ids.Budi], dueDate: "2026-12-24", estimateMin: 60, blocked: true });
    expect(after.comments.map((c) => c.body)).toEqual(["Catatan tim"]);
    expect(after.repeat).toEqual(before.task.repeat);
    expect(after.subtasks).toMatchObject([{ id: child, code: "TB-2", done: true, columnId: await laneOf(to, "Selesai"), assigneeIds: [] }]);
    expect((await owner.ok<TimeEntry[]>("GET", `/api/tasks/${child}/time`)).map((e) => e.minutes)).toEqual([45]);
    expect(await owner.ok<WorkBlock[]>("GET", `/api/tasks/${task}/blocks`)).toHaveLength(1);
    expect((await board(from)).tasks.map((t) => t.id)).not.toContain(task);
    expect((await sari.fails("GET", `/api/tasks/${task}`))[0]).toBe(404);
    expect((await budi.ok<Notification[]>("GET", "/api/notifications")).find((n) => n.taskId === task)?.projectId).toBe(to);

    // Kode lamanya masih menemukannya.
    expect((await owner.ok<SearchResult>("GET", `/api/search?q=${code}`)).tasks).toMatchObject([{ id: task, code: "TB-1" }]);

    await transfer(task, { projectId: from, back: true });
    const again = await read();
    const plain = (t: TaskDetail) => ({ ...t, assigneeIds: t.assigneeIds.toSorted(), activities: t.activities.filter((a) => !a.text.startsWith("memindahkan tugas ini")) });
    expect({ ...again, task: plain(again.task), child: plain(again.child) }).toEqual({ ...before, task: plain(before.task), child: plain(before.child) });
    expect(again.order.indexOf(task)).toBe(before.order.indexOf(task));
    expect(above).not.toBe(task);
    // Nomor yang ditinggalkan tidak dipakai tugas lain, dan kembali lagi ke pemiliknya.
    const fresh = await test.newTask(owner, to, { title: "Baru" });
    expect((await detail(fresh)).code).toBe("TB-3");
    expect((await transfer(task, { projectId: to })).code).toBe("TB-1");
  });

  it("riwayatnya tidak membocorkan nama proyek asal", async () => {
    const task = await test.newTask(owner, from, { title: "Diam-diam" });
    const { code } = await detail(task);
    await transfer(task, { projectId: to });
    const log = await owner.ok<Activity[]>("GET", "/api/activities");
    const texts = log.filter((a) => a.text.includes("proyek lain")).map((a) => [a.projectId, a.text]);
    expect(texts).toContainEqual([to, "memindahkan tugas ini dari proyek lain"]);
    expect(texts).toContainEqual([from, `memindahkan tugas ${code} Diam-diam ke proyek lain`]);
  });

  it("backlog tetap di backlog, dan kolom tujuannya bisa dipilih", async () => {
    const idea = await test.newTask(owner, from, { title: "Ide", columnId: null });
    await transfer(idea, { projectId: to });
    expect((await detail(idea)).columnId).toBeNull();
    await transfer(idea, { projectId: from, columnId: await laneOf(from, "Diperiksa") });
    expect((await detail(idea)).columnId).toBe(await laneOf(from, "Diperiksa"));
    const started = await test.newTask(owner, from, { title: "Sudah jalan", columnId: await laneOf(from, "Dikerjakan") });
    await transfer(started, { projectId: to, columnId: null });
    expect((await detail(started)).columnId).toBeNull();
    expect((await owner.fails("POST", `/api/tasks/${started}/transfer`, { projectId: from, columnId: await laneOf(to, "Selesai") }))[0]).toBe(400);
  });

  it("subtugas yang dipindah sendirian berdiri sendiri, dan bisa pulang ke tugas utamanya", async () => {
    const parent = await test.newTask(owner, from, { title: "Induk" });
    const child = await test.newTask(owner, from, { title: "Anak", parentId: parent });
    await transfer(child, { projectId: to });
    expect((await detail(child)).parentId).toBeNull();
    await transfer(child, { projectId: from, back: true });
    expect((await detail(child)).parentId).toBe(parent);
  });

  it("dipindah lalu dihapus, keduanya bisa diurungkan", async () => {
    const task = await test.newTask(owner, from, { title: "Bolak-balik", assigneeIds: [ids.Sari] });
    const { code } = await detail(task);
    await transfer(task, { projectId: to });
    await owner.ok("DELETE", `/api/tasks/${task}`);
    await owner.ok("POST", `/api/tasks/${task}/restore`);
    await transfer(task, { projectId: from, back: true });
    expect(await detail(task)).toMatchObject({ code, assigneeIds: [ids.Sari] });
  });
});

describe("klien", () => {
  it("percakapan dengan satu klien tidak terbaca klien yang lain", async () => {
    const task = await test.newTask(owner, from, { title: "Obrolan" });
    await comment(task, "Untuk Hendra", true);
    await comment(task, "Dari Hendra", true, hendra);
    await comment(task, "Rahasia tim");
    expect(await seenBy(task, hendra)).toEqual(["Untuk Hendra", "Dari Hendra"]);

    const shared = await test.newProject("Klien Lain");
    const rina = await test.invite("Rina", { role: "client", projectIds: [shared] });
    expect((await transfer(task, { projectId: shared })).hidden).toBe(2);
    expect(await seenBy(task, rina)).toEqual([]);
    expect(await seenBy(task, owner)).toHaveLength(3);
    await transfer(task, { projectId: from, back: true });
    expect(await seenBy(task, hendra)).toEqual(["Untuk Hendra", "Dari Hendra"]);

    // Klien yang sama di kedua proyek tetap membaca percakapannya.
    const second = await test.newProject("Hendra Lagi");
    await owner.ok("PATCH", `/api/members/${ids.Hendra}`, { projectIds: [from, second] });
    expect((await transfer(task, { projectId: second })).hidden).toBe(0);
    expect(await seenBy(task, hendra)).toEqual(["Untuk Hendra", "Dari Hendra"]);
  });

  it("yang masih diundang juga dianggap klien", async () => {
    const task = await test.newTask(owner, from, { title: "Obrolan dua" });
    await comment(task, "Untuk Hendra", true);
    const next = await test.newProject("Menunggu Klien");
    await owner.ok("POST", "/api/invites", { role: "client", projectIds: [next] });
    expect((await transfer(task, { projectId: next })).hidden).toBe(1);
  });
});

describe("yang tidak boleh bocor", () => {
  it("percakapan klien ditutup juga kalau proyek tujuannya baru nanti punya klien", async () => {
    const task = await test.newTask(owner, from, { title: "Penawaran" });
    await comment(task, "Harga untuk Hendra", true);
    const empty = await test.newProject("Belum Ada Klien");
    expect((await transfer(task, { projectId: empty })).hidden).toBe(1);
    const tono = await test.invite("Tono", { role: "client", projectIds: [empty] });
    expect(await seenBy(task, tono)).toEqual([]);
    await transfer(task, { projectId: from, back: true });
    expect(await seenBy(task, hendra)).toEqual(["Harga untuk Hendra"]);
  });

  it("kode lama hanya menemukan tugas bagi yang bisa membuka proyek lamanya", async () => {
    const secret = await test.newProject("Klien Tertutup");
    const open = await test.newProject("Terbuka");
    const nina = await test.invite("Nina", { role: "member", allProjects: false, projectIds: [open] });
    const [wait, task] = [await test.newTask(owner, secret, { title: "Izin gedung" }), await test.newTask(owner, secret, { title: "Pindahan" })];
    await owner.ok("POST", `/api/tasks/${wait}/links`, { type: "blocks", taskId: task });
    const old = (await detail(task)).code;
    await transfer(task, { projectId: open });
    expect((await owner.ok<SearchResult>("GET", `/api/search?q=${old}`)).tasks).toMatchObject([{ id: task }]);
    for (const part of [old, old.slice(0, 2), old.slice(0, 3)])
      expect((await nina.ok<SearchResult>("GET", `/api/search?q=${part}`)).tasks.map((t) => t.id)).not.toContain(task);
    const key = old.split("-")[0]!;
    const history = (await detail(task, nina)).activities.map((a) => a.text).join("; ");
    expect(history).not.toContain(key);
    expect((await detail(task)).activities.map((a) => a.text).join("; ")).toContain(`${key}-`);
  });

  it("penghitung waktu tidak menyebut tugas yang sudah tidak bisa dibuka, tapi tetap bisa dihentikan", async () => {
    const task = await test.newTask(owner, from, { title: "Sedang dihitung" });
    await sari.ok("POST", "/api/timer", { taskId: task });
    await transfer(task, { projectId: to });
    await owner.ok("PATCH", `/api/tasks/${task}`, { title: "Judul rahasia" });
    const { running } = await sari.ok<{ running: TimeEntry }>("GET", "/api/timer");
    expect(running.startedAt).toBeTruthy();
    expect(JSON.stringify(running)).not.toMatch(/Judul rahasia|Tempat Benar|TB-/);
    expect(JSON.stringify(await sari.ok("POST", "/api/timer/stop"))).not.toMatch(/Judul rahasia|Tempat Benar|TB-/);
    expect((await sari.ok<{ running: TimeEntry | null }>("GET", "/api/timer")).running).toBeNull();
  });
});

describe("hak akses", () => {
  it("harus bisa mengubah kedua proyeknya", async () => {
    const task = await test.newTask(owner, from, { title: "Terkunci" });
    expect(await sari.fails("POST", `/api/tasks/${task}/transfer`, { projectId: to })).toEqual([404, "Proyek tidak ditemukan"]);
    expect((await hendra.fails("POST", `/api/tasks/${task}/transfer`, { projectId: to }))[0]).toBe(403);
    expect((await owner.fails("POST", `/api/tasks/${task}/transfer`, { projectId: from }))[0]).toBe(400);
    const old = await test.newProject("Sudah Lama");
    await owner.ok("PATCH", `/api/projects/${old}`, { archived: true });
    expect((await owner.fails("POST", `/api/tasks/${task}/transfer`, { projectId: old }))[0]).toBe(409);
  });

  it("yang dilepas tidak dipasang lagi kalau aksesnya sudah dicabut", async () => {
    const task = await test.newTask(owner, from, { title: "Tanpa Sari", assigneeIds: [ids.Sari] });
    await transfer(task, { projectId: to });
    await owner.ok("PATCH", `/api/members/${ids.Sari}`, { allProjects: false, projectIds: [] });
    await transfer(task, { projectId: from, back: true });
    expect((await detail(task)).assigneeIds).toEqual([]);
    await owner.ok("PATCH", `/api/members/${ids.Sari}`, { allProjects: false, projectIds: [from] });
  });
});

describe("bersamaan", () => {
  it("dipindah dua orang sekaligus, hanya satu yang jadi", async () => {
    const task = await test.newTask(owner, from, { title: "Rebutan" });
    const third = await test.newProject("Ketiga");
    const answers = await Promise.all([to, third].map((projectId) => owner.send("POST", `/api/tasks/${task}/transfer`, { projectId })));
    // Yang kalah cepat ditolak, atau memindahkannya sekali lagi dari tempat barunya. Tidak ada yang menggantung.
    expect(answers.map((r) => r.status).every((s) => s === 200 || s === 409)).toBe(true);
    expect([to, third]).toContain((await detail(task)).projectId);
  });

  it("subtugas yang sedang dibuat dan pemindahan berlawanan arah tidak tertinggal", async () => {
    const [a, b] = [await test.newTask(owner, from, { title: "Ke sana" }), await test.newTask(owner, to, { title: "Ke sini" })];
    const answers = await Promise.all([
      owner.send("POST", `/api/tasks/${a}/transfer`, { projectId: to }),
      owner.send("POST", `/api/tasks/${b}/transfer`, { projectId: from }),
      ...["satu", "dua", "tiga"].map((title) => budi.send("POST", `/api/projects/${from}/tasks`, { title, parentId: a })),
      owner.send("PATCH", `/api/tasks/${a}`, { priority: "high" }),
    ]);
    expect(answers.slice(0, 2).map((r) => r.status)).toEqual([200, 200]);
    expect(answers.every((r) => r.status < 500)).toBe(true);
    const { subtasks } = await detail(a);
    expect(subtasks.every((t) => t.projectId === to)).toBe(true);
    expect((await board(from)).tasks.filter((t) => t.parentId === a)).toEqual([]);
  });
});
