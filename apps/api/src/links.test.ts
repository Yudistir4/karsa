import type { Board, Notification, TaskDetail, TaskLink } from "@karsa/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startTestApp, type Session, type TestApp } from "./testing.ts";

let test: TestApp;
let owner: Session;
/** Anggota yang boleh membuka semua proyek. */
let budi: Session;
/** Anggota yang hanya boleh membuka proyek Kopi. */
let sari: Session;
let client: Session;
let kopi: string;
let rahasia: string;
let budiId: string;
let sariId: string;

beforeAll(async () => {
  test = await startTestApp();
  owner = test.owner;
  kopi = await test.newProject("Kopi");
  rahasia = await test.newProject("Rahasia");
  budi = await test.invite("Budi", { role: "member" });
  sari = await test.invite("Sari", { role: "member", allProjects: false, projectIds: [kopi] });
  client = await test.invite("Klien", { role: "client", projectIds: [kopi] });
  const people = await test.people();
  budiId = people.Budi!.id;
  sariId = people.Sari!.id;
}, 60_000);

afterAll(() => test.close());

const board = (projectId: string, who = owner) => who.ok<Board>("GET", `/api/projects/${projectId}`);
const detail = (id: string, who = owner) => who.ok<TaskDetail>("GET", `/api/tasks/${id}`);
const link = (id: string, type: string, taskId: string, who = owner) =>
  who.ok<TaskLink>("POST", `/api/tasks/${id}/links`, { type, taskId });
const cannotLink = (id: string, type: string, taskId: string, who = owner) =>
  who.fails("POST", `/api/tasks/${id}/links`, { type, taskId });
const task = (title: string, body: object = {}, projectId = kopi) => test.newTask(owner, projectId, { title, ...body });
const several = (...titles: string[]) => Promise.all(titles.map((title) => task(title)));
async function moveTo(id: string, column: "selesai" | "mulai" | "backlog", who = owner) {
  const { projectId } = await detail(id);
  const { columns } = await board(projectId);
  const columnId = column === "backlog" ? null : columns.find((c) => c.isDone === (column === "selesai"))!.id;
  return who.ok("POST", `/api/tasks/${id}/move`, { columnId });
}
const inbox = async (who: Session, taskId: string) =>
  (await who.ok<Notification[]>("GET", "/api/notifications")).filter((n) => n.taskId === taskId && n.text.includes("bisa dikerjakan"));

describe("mengaitkan tugas", () => {
  it("terbaca dari kedua sisi, untuk semua jenis", async () => {
    const [a, b] = (await several("A", "B")) as [string, string];
    const pairs = { blocks: "blocked_by", relates: "relates", duplicates: "duplicated_by" };
    for (const [type, inverse] of Object.entries(pairs)) {
      const made = await link(a, type, b);
      expect(made).toMatchObject({ type, task: { id: b, projectId: kopi, title: "B", done: false } });
      expect((await detail(b)).links).toEqual([{ ...made, type: inverse, task: expect.objectContaining({ id: a, title: "A" }) }]);
      await owner.ok("DELETE", `/api/links/${made.id}`);
      expect([(await detail(a)).links, (await detail(b)).links]).toEqual([[], []]);

      const reversed = await link(a, inverse, b);
      expect(reversed.type).toBe(inverse);
      expect((await detail(b)).links.map((l) => l.type)).toEqual([type]);
      await owner.ok("DELETE", `/api/links/${reversed.id}`);
    }
  });

  it("menolak diri sendiri, jenis yang tidak dikenal, dan kaitan yang sama dari sisi mana pun", async () => {
    const [a, b] = (await several("A", "B")) as [string, string];
    expect((await cannotLink(a, "relates", a))[0]).toBe(400);
    expect((await cannotLink(a, "musuhan", b))[0]).toBe(400);
    for (const [type, inverse] of [["blocks", "blocked_by"], ["relates", "relates"], ["duplicates", "duplicated_by"]] as const) {
      await link(a, type, b);
      expect(await cannotLink(a, type, b)).toEqual([409, expect.stringContaining("sudah ada")]);
      expect(await cannotLink(b, inverse, a)).toEqual([409, expect.stringContaining("sudah ada")]);
    }
    expect((await cannotLink(b, "duplicates", a))[0]).toBe(409);
    expect((await detail(a)).links).toHaveLength(3);
  });

  it("menolak lingkaran saling menunggu, langsung maupun lewat tugas lain", async () => {
    const [a, b, c, d] = (await several("A", "B", "C", "D")) as [string, string, string, string];
    await link(a, "blocks", b);
    expect(await cannotLink(b, "blocks", a)).toEqual([409, expect.stringContaining("saling menunggu")]);
    await link(b, "blocks", c);
    await link(b, "blocks", d);
    expect((await cannotLink(c, "blocks", a))[0]).toBe(409);
    expect((await cannotLink(a, "blocked_by", d))[0]).toBe(409);
    // Dua jalan menuju tugas yang sama bukan lingkaran.
    await link(a, "blocks", d);
    await link(c, "blocks", d);
    expect((await board(kopi)).links.filter((l) => l.to === d)).toHaveLength(3);
  });

  it("dua orang yang mengaitkan berlawanan arah bersamaan: hanya satu yang jadi", async () => {
    const [a, b] = (await several("A", "B")) as [string, string];
    const res = await Promise.all([
      owner.send("POST", `/api/tasks/${a}/links`, { type: "blocks", taskId: b }),
      budi.send("POST", `/api/tasks/${b}/links`, { type: "blocks", taskId: a }),
    ]);
    expect(res.map((r) => r.status).sort()).toEqual([200, 409]);
    expect((await detail(a)).links).toHaveLength(1);
  });

  it("mencatat di riwayat kedua tugas", async () => {
    const [a, b] = (await several("A", "B")) as [string, string];
    const made = await link(a, "blocked_by", b);
    await owner.ok("DELETE", `/api/links/${made.id}`);
    const [one, two] = [await detail(a), await detail(b)];
    const texts = (t: TaskDetail) => t.activities.map((x) => x.text);
    expect(texts(one)).toEqual(expect.arrayContaining([`menandai tugas ini menunggu ${two.code}`, `melepas kaitan dengan ${two.code}`]));
    expect(texts(two)).toEqual(expect.arrayContaining([`menandai ${one.code} menunggu tugas ini`, `melepas kaitan dengan ${one.code}`]));
  });
});

describe("siapa yang boleh", () => {
  it("tugas di proyek yang tidak boleh dibuka dijawab seolah tidak ada", async () => {
    const [a, hidden] = [await task("Terlihat"), await task("Tersembunyi", {}, rahasia)];
    const [status, message] = await cannotLink(a, "relates", hidden, sari);
    expect([status, message]).toEqual(await cannotLink(a, "relates", "tidak-ada", sari));
    expect(status).toBe(404);

    const made = await link(a, "blocked_by", hidden);
    const seen = await detail(a, sari);
    expect(seen.links).toEqual([]);
    const { code } = await detail(hidden);
    expect(JSON.stringify(seen)).not.toContain(code);
    expect(JSON.stringify(seen)).not.toContain("Tersembunyi");
    expect(await sari.fails("DELETE", `/api/links/${made.id}`)).toEqual(await sari.fails("DELETE", "/api/links/tidak-ada"));
    expect((await detail(a)).links).toHaveLength(1);
  });

  it("klien tidak melihat kaitan dan tidak bisa mengubahnya", async () => {
    const [a, b] = (await several("A", "B")) as [string, string];
    const made = await link(a, "blocked_by", b);
    const seen = await detail(a, client);
    expect(seen).toMatchObject({ links: [], blocked: false, activities: [] });
    const seenBoard = await board(kopi, client);
    expect(seenBoard.links).toEqual([]);
    expect(seenBoard.tasks.some((t) => t.blocked)).toBe(false);
    expect((await cannotLink(a, "relates", b, client))[0]).toBe(403);
    expect((await client.fails("DELETE", `/api/links/${made.id}`))[0]).toBe(403);
  });

  it("peran tanpa hak mengubah tugas hanya bisa membaca", async () => {
    const role = await owner.ok<{ id: string }>("POST", "/api/roles", { name: "Pengamat", permissions: ["comments.write"] });
    const watcher = await test.invite("Pengamat", { role: role.id });
    const [a, b] = (await several("A", "B")) as [string, string];
    const made = await link(a, "blocks", b);
    expect((await detail(b, watcher)).links).toHaveLength(1);
    expect((await cannotLink(a, "relates", b, watcher))[0]).toBe(403);
    expect((await watcher.fails("DELETE", `/api/links/${made.id}`))[0]).toBe(403);
  });

  it("proyek yang diarsipkan tidak bisa diubah kaitannya", async () => {
    const old = await test.newProject("Lama");
    const [a, b] = [await task("A", {}, old), await task("B", {}, old)];
    const made = await link(a, "relates", b);
    await owner.ok("PATCH", `/api/projects/${old}`, { archived: true });
    expect((await cannotLink(a, "blocks", b))[0]).toBe(409);
    expect((await owner.fails("DELETE", `/api/links/${made.id}`))[0]).toBe(409);
  });
});

describe("menunggu", () => {
  it("tanda menunggu hilang setelah semua penghalangnya selesai, dan penghalang di backlog tetap dihitung", async () => {
    const [a, b, c] = (await several("A", "B", "C")) as [string, string, string];
    await link(c, "blocked_by", a);
    await link(c, "blocked_by", b);
    await moveTo(b, "backlog");
    const blocked = async () => (await board(kopi)).tasks.find((t) => t.id === c)!.blocked;
    expect(await blocked()).toBe(true);
    await moveTo(a, "selesai");
    expect(await blocked()).toBe(true);
    await moveTo(b, "selesai");
    expect(await blocked()).toBe(false);
    await moveTo(a, "mulai");
    expect(await blocked()).toBe(true);
    await moveTo(c, "selesai");
    expect(await blocked()).toBe(false);
  });

  it("memberi tahu penanggung jawabnya hanya saat penghalang terakhir selesai", async () => {
    const [a, b] = (await several("A", "B")) as [string, string];
    const c = await task("C", { assigneeIds: [budiId, sariId] });
    await link(a, "blocks", c);
    await link(b, "blocks", c);
    await moveTo(a, "selesai");
    expect(await inbox(budi, c)).toEqual([]);
    // Yang menyelesaikan tidak perlu diberi tahu perbuatannya sendiri.
    const { columns } = await board(kopi);
    await sari.ok("PATCH", `/api/tasks/${b}`, { columnId: columns.find((x) => x.isDone)!.id });
    const [last, waiting] = [await detail(b), await detail(c)];
    expect((await inbox(budi, c)).map((n) => n.text)).toEqual([`${last.code} sudah selesai, jadi ${waiting.code} bisa dikerjakan`]);
    expect(await inbox(sari, c)).toEqual([]);
  });

  it("dua penghalang yang selesai bersamaan memberi satu pemberitahuan", async () => {
    const [a, b] = (await several("A", "B")) as [string, string];
    const c = await task("C", { assigneeIds: [budiId] });
    await link(a, "blocks", c);
    await link(b, "blocks", c);
    await Promise.all([moveTo(a, "selesai"), moveTo(b, "selesai")]);
    expect(await inbox(budi, c)).toHaveLength(1);
  });

  it("tidak mengabari tugas yang sudah selesai, dan tidak membocorkan kode dari proyek lain", async () => {
    const hidden = await task("Tersembunyi", {}, rahasia);
    const waiting = await task("Menunggu", { assigneeIds: [budiId, sariId] });
    const finished = await task("Sudah beres", { assigneeIds: [budiId] });
    await link(hidden, "blocks", waiting);
    await link(hidden, "blocks", finished);
    await moveTo(finished, "selesai");
    await moveTo(hidden, "selesai");
    const [from, to] = [await detail(hidden), await detail(waiting)];
    expect((await inbox(budi, waiting)).map((n) => n.text)).toEqual([`${from.code} sudah selesai, jadi ${to.code} bisa dikerjakan`]);
    expect((await inbox(sari, waiting)).map((n) => n.text)).toEqual([`Tugas yang ditunggu sudah selesai, jadi ${to.code} bisa dikerjakan`]);
    expect(await inbox(budi, finished)).toEqual([]);
  });

  it("garis Gantt hanya memuat pasangan yang keduanya di proyek itu", async () => {
    const project = await test.newProject("Gantt");
    const [a, b, outside] = [await task("A", {}, project), await task("B", {}, project), await task("Luar")];
    await link(a, "blocks", b);
    await link(a, "blocks", outside);
    await link(a, "relates", b);
    expect((await board(project)).links).toEqual([{ from: a, to: b }]);
  });
});
