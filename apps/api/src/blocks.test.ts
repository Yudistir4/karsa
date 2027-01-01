import type { AllTasks, Board, Project, WorkBlock } from "@karsa/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startTestApp, type Session, type TestApp } from "./testing.ts";

let test: TestApp;
let owner: Session;
let budi: Session;
let sari: Session;
let klien: Session;
let web: string;
let rahasia: string;
let task: string;
let ids: Record<string, string>;
const DAY = "2026-12-22";

beforeAll(async () => {
  test = await startTestApp();
  owner = test.owner;
  [web, rahasia] = [await test.newProject("Website"), await test.newProject("Rahasia")];
  budi = await test.invite("Budi", { role: "member" });
  sari = await test.invite("Sari", { role: "member", allProjects: false, projectIds: [web] });
  klien = await test.invite("Klien", { role: "client", projectIds: [web] });
  ids = Object.fromEntries(Object.entries(await test.people()).map(([name, p]) => [name, p.id]));
  task = await test.newTask(owner, web, { title: "Halaman depan" });
}, 60_000);
afterAll(() => test.close());

const day = (who: Session, date = DAY) => who.ok<WorkBlock[]>("GET", `/api/blocks?from=${date}&to=${date}`);
const plan = (who: Session, body: object) => who.ok<WorkBlock>("POST", "/api/blocks", { taskId: task, date: DAY, start: "09:00", end: "10:30", ...body });

describe("jadwal per jam", () => {
  it("disimpan, diubah sebagian, dan urut menurut jam", async () => {
    const late = await plan(owner, { start: "13:00", end: "24:00" });
    const early = await plan(owner, {});
    expect(await day(owner)).toMatchObject([
      { id: early.id, start: "09:00", end: "10:30", userId: ids.Andi, task: { title: "Halaman depan", code: "WEB-1", projectName: "Website", done: false } },
      { id: late.id, start: "13:00", end: "24:00" },
    ]);
    expect(await owner.ok("PATCH", `/api/blocks/${late.id}`, { end: "15:00" })).toMatchObject({ start: "13:00", end: "15:00" });
    expect(await owner.fails("PATCH", `/api/blocks/${late.id}`, { end: "12:00" })).toEqual([400, "Jam selesai harus setelah jam mulai"]);
    expect(await owner.ok<WorkBlock[]>("GET", `/api/tasks/${task}/blocks`)).toHaveLength(2);
    for (const { id } of [late, early]) await owner.ok("DELETE", `/api/blocks/${id}`);
    expect(await day(owner)).toEqual([]);
  });

  it("menyebut tenggat tugasnya, yang tidak ikut berubah walau sesinya melewatinya", async () => {
    await owner.ok("PATCH", `/api/tasks/${task}`, { dueDate: DAY });
    const made = await plan(budi, { date: "2026-12-23" });
    expect(made.task).toMatchObject({ dueDate: DAY });
    await owner.ok("PATCH", `/api/tasks/${task}`, { dueDate: "2026-12-23" });
    expect((await day(owner, "2026-12-23"))[0]!.task).toMatchObject({ dueDate: "2026-12-23" });
    await owner.ok("PATCH", `/api/tasks/${task}`, { dueDate: null });
    await owner.ok("DELETE", `/api/blocks/${made.id}`);
  });

  it("tiap sesi menyebut sesi berikutnya untuk tugas dan orang yang sama", async () => {
    const first = await plan(owner, {});
    const later = await plan(owner, { date: "2026-12-23", start: "08:00", end: "09:00" });
    const same = await plan(owner, { start: "15:00", end: "16:00" });
    const other = await plan(budi, { start: "11:00", end: "12:00" });
    const next = async () => Object.fromEntries((await owner.ok<WorkBlock[]>("GET", `/api/tasks/${task}/blocks`)).map((b) => [b.id, b.next]));
    expect(await next()).toEqual({ [first.id]: { date: DAY, start: "15:00" }, [same.id]: { date: "2026-12-23", start: "08:00" }, [later.id]: undefined, [other.id]: undefined });
    for (const { id } of [same, first, later, other]) await owner.ok("DELETE", `/api/blocks/${id}`);
  });

  it("menolak jam yang tidak masuk akal", async () => {
    for (const bad of [{ start: "10:00", end: "10:00" }, { start: "24:00", end: "24:00" }, { start: "9:00" }, { end: "25:00" }, { date: "2026-02-30" }])
      expect([bad, (await owner.fails("POST", "/api/blocks", { taskId: task, date: DAY, start: "09:00", end: "10:00", ...bad }))[0]]).toEqual([bad, 400]);
    expect((await owner.fails("GET", "/api/blocks?from=2026-01-01&to=2026-12-31"))[0]).toBe(400);
  });

  it("jadwal orang lain hanya diatur yang boleh mengubah tugas, dan hanya untuk yang bisa membuka proyeknya", async () => {
    const role = await owner.ok<{ id: string }>("POST", "/api/roles", { name: "Pengamat", permissions: ["comments.write"] });
    const maya = await test.invite("Maya", { role: role.id });
    const own = await plan(maya, {});
    expect((await maya.fails("POST", "/api/blocks", { taskId: task, date: DAY, start: "09:00", end: "10:00", userId: ids.Budi }))[0]).toBe(403);
    const forBudi = await plan(budi, {});
    expect((await maya.fails("PATCH", `/api/blocks/${forBudi.id}`, { start: "08:00" }))[0]).toBe(403);
    expect((await maya.fails("DELETE", `/api/blocks/${forBudi.id}`))[0]).toBe(403);
    await owner.ok("DELETE", `/api/blocks/${own.id}`);
    await owner.ok("DELETE", `/api/blocks/${forBudi.id}`);
    const secret = await test.newTask(owner, rahasia, { title: "Akuisisi" });
    expect(await owner.fails("POST", "/api/blocks", { taskId: secret, date: DAY, start: "09:00", end: "10:00", userId: ids.Sari })).toEqual([400, "Sari tidak bisa membuka proyek ini"]);
    expect((await owner.fails("POST", "/api/blocks", { taskId: task, date: DAY, start: "09:00", end: "10:00", userId: ids.Klien }))[0]).toBe(400);
  });

  it("isi proyek yang tidak bisa dibuka tidak bocor, tapi jamnya tetap terlihat terisi", async () => {
    const secret = await test.newTask(owner, rahasia, { title: "Akuisisi besar" });
    const block = await plan(budi, { taskId: secret, start: "14:00", end: "15:00" });
    expect(await day(sari)).toEqual([{ id: block.id, userId: ids.Budi, date: DAY, start: "14:00", end: "15:00", task: null }]);
    expect((await sari.fails("PATCH", `/api/blocks/${block.id}`, { start: "13:00" }))[0]).toBe(404);
    expect((await sari.fails("DELETE", `/api/blocks/${block.id}`))[0]).toBe(404);
    expect((await sari.fails("GET", `/api/tasks/${secret}/blocks`))[0]).toBe(404);
    expect((await sari.fails("POST", "/api/blocks", { taskId: secret, date: DAY, start: "09:00", end: "10:00" }))[0]).toBe(404);
    await budi.ok("DELETE", `/api/blocks/${block.id}`);
  });

  it("jadwal sendiri tetap bisa dihapus setelah proyeknya ditutup untuknya", async () => {
    const mine = await plan(sari, {});
    await owner.ok("PATCH", `/api/members/${ids.Sari}`, { projectIds: [] });
    expect(await day(sari)).toMatchObject([{ id: mine.id, task: null }]);
    expect((await sari.fails("PATCH", `/api/blocks/${mine.id}`, { start: "08:00" }))[0]).toBe(404);
    await sari.ok("DELETE", `/api/blocks/${mine.id}`);
    await owner.ok("PATCH", `/api/members/${ids.Sari}`, { projectIds: [web] });
  });

  it("klien tidak bisa membuka atau mengisi jadwal tim", async () => {
    expect((await klien.fails("GET", `/api/blocks?from=${DAY}&to=${DAY}`))[0]).toBe(403);
    expect((await klien.fails("POST", "/api/blocks", { taskId: task, date: DAY, start: "09:00", end: "10:00" }))[0]).toBe(403);
    expect((await klien.fails("GET", `/api/tasks/${task}/blocks`))[0]).toBe(403);
    expect((await klien.fails("GET", "/api/tasks"))[0]).toBe(403);
  });

  it("ikut hilang bersama tugasnya, dan tidak tampil setelah proyeknya diarsipkan", async () => {
    const other = await test.newProject("Sebentar");
    const gone = await test.newTask(owner, web, { title: "Dihapus" });
    const kept = await test.newTask(owner, other, { title: "Diarsipkan" });
    await plan(owner, { taskId: gone });
    const block = await plan(owner, { taskId: kept });
    await owner.ok("DELETE", `/api/tasks/${gone}`);
    expect((await day(owner)).map((b) => b.id)).toEqual([block.id]);
    await owner.ok("PATCH", `/api/projects/${other}`, { archived: true });
    expect(await day(owner)).toEqual([]);
    expect((await owner.fails("PATCH", `/api/blocks/${block.id}`, { start: "08:00" }))[0]).toBe(409);
  });
});

describe("tugas dari semua proyek", () => {
  it("terpisah antara yang belum dan sudah selesai, dan mengikuti proyek yang bisa dibuka", async () => {
    const board = await owner.ok<{ columns: { id: string; isDone: boolean }[] }>("GET", `/api/projects/${rahasia}`);
    const [a, b] = [await test.newTask(owner, web, { title: "Tunggu aku" }), await test.newTask(owner, rahasia, { title: "Menunggu" })];
    const beres = await test.newTask(owner, rahasia, { title: "Beres", columnId: board.columns.find((c) => c.isDone)!.id });
    await owner.ok("POST", `/api/tasks/${a}/links`, { type: "blocks", taskId: b });
    const all = (who: Session, done = false) => who.ok<AllTasks>("GET", `/api/tasks?done=${done}`);
    const open = await all(owner);
    expect(open.links).toEqual([{ from: a, to: b }]);
    expect(open.tasks.find((t) => t.id === b)).toMatchObject({ projectName: "Rahasia", columnName: "Belum mulai", columnIcon: "todo" });
    expect(open.tasks.map((t) => t.id)).not.toContain(beres);
    expect((await all(owner, true)).tasks.map((t) => t.id)).toEqual([beres]);
    expect(open.columns.filter((c) => c.projectId === rahasia).map((c) => c.id)).toEqual(board.columns.map((c) => c.id));
    const seen = await all(sari);
    expect(new Set(seen.tasks.map((t) => t.projectName))).toEqual(new Set(["Website"]));
    expect(seen.links).toEqual([]);
    expect(new Set(seen.columns.map((c) => c.projectId))).toEqual(new Set([web]));
  });

  it("papannya memuat yang baru selesai, dan subtugas lama selama induknya masih tampil", async () => {
    const before = test.clock;
    const { columns } = await owner.ok<Board>("GET", `/api/projects/${web}`);
    const [todo, done] = [columns[0]!.id, columns.find((c) => c.isDone)!.id];
    const make = (title: string, more: object = {}) => test.newTask(owner, web, { title, ...more });
    const finish = (id: string) => owner.ok("PATCH", `/api/tasks/${id}`, { columnId: done });
    const induk = await make("Induk papan");
    const ids = { lama: await make("Lama selesai"), anak: await make("Anak lama", { parentId: induk }), baru: await make("Baru selesai"), balik: await make("Dibuka lagi") };
    for (const id of [ids.lama, ids.anak, ids.balik]) await finish(id);
    test.clock = new Date(before.getTime() + 20 * 86_400_000);
    await finish(ids.baru);
    await owner.ok("PATCH", `/api/tasks/${ids.balik}`, { columnId: todo });
    // Mengubah isinya tidak membuatnya baru selesai lagi.
    await owner.ok("PATCH", `/api/tasks/${ids.lama}`, { title: "Lama selesai, dirapikan" });
    const { tasks } = await owner.ok<AllTasks>("GET", "/api/tasks?done=recent");
    const find = (id: string) => tasks.find((t) => t.id === id);
    expect(find(ids.lama)).toBeUndefined();
    expect(find(ids.anak)).toMatchObject({ done: true, parentId: induk });
    expect(find(ids.anak)!.finishedOn! < find(ids.baru)!.finishedOn!).toBe(true);
    expect(find(ids.balik)).toMatchObject({ done: false });
    expect(find(ids.balik)).not.toHaveProperty("finishedOn");
    const finished = (await owner.ok<AllTasks>("GET", "/api/tasks?done=true")).tasks.map((t) => t.id);
    expect(finished.indexOf(ids.baru)).toBeLessThan(finished.indexOf(ids.lama));
    test.clock = before;
  });
});

it("proyek yang disematkan naik ke atas, hanya untuk orang itu", async () => {
  const names = async (who: Session) => (await who.ok<Project[]>("GET", "/api/projects")).filter((p) => !p.archived).map((p) => [p.name, p.pinned]);
  await budi.ok("PUT", `/api/projects/${rahasia}/pin`);
  await budi.ok("PUT", `/api/projects/${rahasia}/pin`);
  expect(await names(budi)).toEqual([["Rahasia", true], ["Website", false]]);
  expect(await names(owner)).toEqual([["Website", false], ["Rahasia", false]]);
  await budi.ok("DELETE", `/api/projects/${rahasia}/pin`);
  expect(await names(budi)).toEqual([["Website", false], ["Rahasia", false]]);
  expect((await sari.fails("PUT", `/api/projects/${rahasia}/pin`))[0]).toBe(404);
});
