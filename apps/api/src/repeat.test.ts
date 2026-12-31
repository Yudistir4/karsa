import { followDue, type Board, type Label, type Notification, type TaskCard, type TaskDetail } from "@karsa/shared";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { tasks } from "./schema.ts";
import { createMissed } from "./services/repeat.ts";
import { startTestApp, type Session, type TestApp } from "./testing.ts";

interface Saved {
  ok: true;
  next?: { id: string; code: string; dueDate: string };
}

let test: TestApp;
let owner: Session;
let budi: Session;
let ids: Record<"Andi" | "Budi" | "Sari" | "Dewi", string>;
let projectId: string;
let first: string;
let done: string;

beforeAll(async () => {
  test = await startTestApp();
  owner = test.owner;
  budi = await test.invite("Budi", { role: "member" });
  await test.invite("Sari", { role: "member" });
  await test.invite("Dewi", { role: "member" });
  const people = await test.people();
  ids = { Andi: people.Andi!.id, Budi: people.Budi!.id, Sari: people.Sari!.id, Dewi: people.Dewi!.id };
}, 60_000);

afterAll(() => test.close());

let made = 0;
beforeEach(async () => {
  test.clock = new Date("2026-12-21T02:05:00Z");
  projectId = await test.newProject(`Rutin ${++made}`);
  const { columns } = await board();
  first = columns[0]!.id;
  done = columns.find((c) => c.isDone)!.id;
});

const board = () => owner.ok<Board>("GET", `/api/projects/${projectId}`);
const detail = (id: string, who = owner) => who.ok<TaskDetail>("GET", `/api/tasks/${id}`);
const task = (body: object) => test.newTask(owner, projectId, { title: "Laporan", ...body });
const finish = (id: string, who = owner) => who.ok<Saved>("POST", `/api/tasks/${id}/move`, { columnId: done });
const weekly = { every: 1, unit: "week" };

describe("aturan", () => {
  it("dirapikan: hari berurutan tanpa kembar, dan tanggal bulanan dari tenggatnya", async () => {
    const a = await task({ dueDate: "2026-12-31", repeat: { every: 2, unit: "week", weekdays: [5, 1, 5] } });
    expect(await detail(a)).toMatchObject({ repeats: true, repeat: { every: 2, unit: "week", weekdays: [1, 5] } });
    await owner.ok("PATCH", `/api/tasks/${a}`, { repeat: { every: 1, unit: "month", weekdays: [1], until: "2027-06-30" } });
    expect((await detail(a)).repeat).toEqual({ every: 1, unit: "month", monthDays: [31], until: "2027-06-30" });
    await owner.ok("PATCH", `/api/tasks/${a}`, { repeat: { ...weekly, weekdays: [] } });
    expect((await detail(a)).repeat).toEqual(weekly);
    await owner.ok("PATCH", `/api/tasks/${a}`, { repeat: null });
    expect(await detail(a)).toMatchObject({ repeats: false, repeat: null });
  });

  it("butuh tenggat, bukan subtugas, dan tidak berhenti sebelum tenggatnya", async () => {
    const path = `/api/projects/${projectId}/tasks`;
    expect(await owner.fails("POST", path, { title: "x", repeat: weekly })).toEqual([400, expect.stringContaining("tenggatnya dulu")]);
    const parent = await task({ dueDate: "2026-12-25" });
    const child = { title: "x", parentId: parent, dueDate: "2026-12-25" };
    expect(await owner.fails("POST", path, { ...child, repeat: weekly })).toEqual([400, expect.stringContaining("Subtugas")]);
    const childId = await task(child);
    expect((await owner.fails("PATCH", `/api/tasks/${childId}`, { repeat: weekly }))[0]).toBe(400);
    const early = { ...weekly, until: "2026-12-24" };
    expect((await owner.fails("PATCH", `/api/tasks/${parent}`, { repeat: early }))[0]).toBe(400);
    await owner.ok("PATCH", `/api/tasks/${parent}`, { repeat: { ...weekly, until: "2026-12-25" } });
    // Yang terakhir masih boleh diundur kali ini saja, tapi tidak bisa ditetapkan lewat dari batasnya.
    await owner.ok("PATCH", `/api/tasks/${parent}`, { dueDate: "2026-12-26" });
    expect((await owner.fails("PATCH", `/api/tasks/${parent}`, { repeat: { ...weekly, until: "2026-12-25", slot: "2026-12-26" } }))[0]).toBe(400);
  });

  it("menghapus tenggat ikut mematikan pengulangan, dan tertulis di riwayat", async () => {
    const id = await task({ dueDate: "2026-12-25", repeat: weekly });
    await owner.ok("PATCH", `/api/tasks/${id}`, { dueDate: null });
    const after = await detail(id);
    expect(after).toMatchObject({ dueDate: null, repeat: null });
    expect(after.activities.map((a) => a.text)).toContain("menghapus tenggat, jadi tugas ini tidak berulang lagi");
    expect(await finish(id)).toEqual({ ok: true });
  });

  it("menggeser tenggat hanya berlaku kali itu, kecuali diminta seterusnya", async () => {
    const id = await task({ dueDate: "2027-01-31", repeat: { every: 1, unit: "month" } });
    const feb = (await finish(id)).next!;
    expect(feb.dueDate).toBe("2027-02-28");
    await owner.ok("PATCH", `/api/tasks/${feb.id}`, { title: "Laporan bulanan" });
    await owner.ok("PATCH", `/api/tasks/${feb.id}`, { repeat: { every: 1, unit: "month", until: "2027-12-31" } });
    expect((await detail(feb.id)).repeat).toMatchObject({ monthDays: [31], until: "2027-12-31" });
    await owner.ok("PATCH", `/api/tasks/${feb.id}`, { dueDate: "2027-02-20" });
    const moved = await detail(feb.id);
    expect(moved.repeat).toEqual({ every: 1, unit: "month", monthDays: [31], until: "2027-12-31", slot: "2027-02-28" });
    // Digeser lagi: tanggal aslinya tetap yang pertama. Dikembalikan: tidak ada bekasnya.
    await owner.ok("PATCH", `/api/tasks/${feb.id}`, { dueDate: "2027-02-22" });
    expect((await detail(feb.id)).repeat).toEqual(moved.repeat);
    await owner.ok("PATCH", `/api/tasks/${feb.id}`, { dueDate: "2027-02-28" });
    expect((await detail(feb.id)).repeat).not.toHaveProperty("slot");
    // Seterusnya, lalu diurungkan jadi kali ini saja lagi.
    await owner.ok("PATCH", `/api/tasks/${feb.id}`, { dueDate: "2027-02-20" });
    await owner.ok("PATCH", `/api/tasks/${feb.id}`, { repeat: followDue(moved.repeat!, "2027-02-20") });
    expect((await detail(feb.id)).repeat).toEqual({ every: 1, unit: "month", monthDays: [20], until: "2027-12-31" });
    await owner.ok("PATCH", `/api/tasks/${feb.id}`, { repeat: moved.repeat });
    expect((await detail(feb.id)).repeat).toEqual(moved.repeat);
    expect((await finish(feb.id)).next!.dueDate).toBe("2027-03-31");
  });
});

describe("menyelesaikan tugas berulang", () => {
  it("membuat tepat satu tugas berikutnya dengan isi yang sama", async () => {
    const label = await owner.ok<Label>("POST", "/api/labels", { name: `Rutin ${made}` });
    const id = await task({
      title: "Laporan mingguan",
      description: "Isi angka penjualan",
      priority: "high",
      startDate: "2026-12-23",
      dueDate: "2026-12-25",
      assigneeIds: [ids.Budi, ids.Dewi],
      labelIds: [label.id],
      estimateMin: 90,
      repeat: weekly,
    });
    await task({ title: "Kumpulkan data", parentId: id, dueDate: "2026-12-24", assigneeIds: [ids.Sari] });
    const tidy = await task({ title: "Rapikan", parentId: id });
    await finish(tidy);
    await owner.ok("POST", `/api/tasks/${id}/comments`, { body: "Sudah dikirim" });
    const other = await task({ title: "Rapat" });
    await owner.ok("POST", `/api/tasks/${id}/links`, { type: "relates", taskId: other });
    await owner.ok("PATCH", `/api/members/${ids.Dewi}`, { active: false });

    const before = (await board()).tasks.length;
    const { next } = await finish(id);
    expect(next).toMatchObject({ dueDate: "2027-01-01" });
    expect((await board()).tasks).toHaveLength(before + 3);

    const old = await detail(id);
    const fresh = await detail(next!.id);
    expect(old).toMatchObject({ done: true, repeat: null, repeats: false });
    expect(fresh).toMatchObject({
      code: next!.code,
      title: "Laporan mingguan",
      description: "Isi angka penjualan",
      priority: "high",
      columnId: first,
      startDate: "2026-12-30",
      dueDate: "2027-01-01",
      assigneeIds: [ids.Budi],
      labelIds: [label.id],
      estimateMin: 90,
      repeat: weekly,
      done: false,
      comments: [],
      links: [],
      attachments: [],
    });
    const brief = (t: TaskCard) => [t.title, t.dueDate, t.assigneeIds, t.done];
    expect(fresh.subtasks.map(brief)).toEqual([
      ["Kumpulkan data", "2026-12-31", [ids.Sari], false],
      ["Rapikan", null, [], false],
    ]);
    const codes = (await board()).tasks.map((t) => t.code);
    expect(new Set(codes).size).toBe(codes.length);
    expect(fresh.activities.map((a) => a.text)).toEqual([`dibuat otomatis dari ${old.code}`]);

    const inbox = (await budi.ok<Notification[]>("GET", "/api/notifications")).filter((n) => n.taskId === next!.id);
    expect(inbox.map((n) => n.text)).toEqual(['Tugas berulang "Laporan mingguan" dibuat lagi, tenggatnya 1 Jan 2027']);
  });

  it("dua orang menyelesaikannya bersamaan tetap membuat satu", async () => {
    const id = await task({ dueDate: "2026-12-25", repeat: weekly });
    const results = await Promise.all([finish(id), finish(id, budi), owner.ok<Saved>("PATCH", `/api/tasks/${id}`, { columnId: done })]);
    expect(results.filter((r) => r.next)).toHaveLength(1);
    expect((await board()).tasks).toHaveLength(2);
  });

  it("digeser bolak-balik tidak membuat salinan lagi, dan menggeser di dalam kolom selesai tidak dihitung", async () => {
    const id = await task({ dueDate: "2026-12-25", repeat: weekly });
    expect((await finish(id)).next).toBeDefined();
    await owner.ok("POST", `/api/tasks/${id}/move`, { columnId: first });
    expect(await finish(id)).toEqual({ ok: true });
    expect((await board()).tasks).toHaveLength(2);

    const already = await task({ columnId: done, dueDate: "2026-12-25", repeat: weekly });
    expect(await finish(already)).toEqual({ ok: true });
    expect((await board()).tasks).toHaveLength(3);
  });

  it("lewat ubah tugas juga berlaku, memakai isi yang dikirim bersamanya", async () => {
    const id = await task({ dueDate: "2026-12-25" });
    const { next } = await owner.ok<Saved>("PATCH", `/api/tasks/${id}`, { title: "Baru", columnId: done, repeat: { every: 3, unit: "day" } });
    expect(await detail(next!.id)).toMatchObject({ title: "Baru", dueDate: "2026-12-28", repeat: { every: 3, unit: "day" } });
  });

  it("tanggal 31 kembali ke 31 setelah bulan yang pendek", async () => {
    let id = await task({ dueDate: "2026-12-31", repeat: { every: 1, unit: "month" } });
    const dates: string[] = [];
    for (let i = 0; i < 3; i++) {
      const { next } = await finish(id);
      dates.push(next!.dueDate);
      id = next!.id;
    }
    expect(dates).toEqual(["2027-01-31", "2027-02-28", "2027-03-31"]);
  });

  it("yang telat diselesaikan melompati jadwal yang terlewat, menurut tanggal di zona waktu tim", async () => {
    const id = await task({ startDate: "2026-12-10", dueDate: "2026-12-11", repeat: weekly });
    // 1 Jan 2027 pukul 00.30 WIB, walau di UTC masih 31 Des.
    test.clock = new Date("2026-12-31T17:30:00Z");
    const { next } = await finish(id);
    expect(next!.dueDate).toBe("2027-01-01");
    expect((await detail(next!.id)).startDate).toBe("2026-12-31");
  });

  it("gajian tanggal 1 dan 7: dibayar lebih cepat tidak membuatnya muncul dua kali", async () => {
    const id = await task({ dueDate: "2027-02-01", repeat: { every: 1, unit: "month", monthDays: [7, 1, 7] } });
    expect((await detail(id)).repeat).toEqual({ every: 1, unit: "month", monthDays: [1, 7] });
    await owner.ok("PATCH", `/api/tasks/${id}`, { dueDate: "2027-01-30" });
    const { next } = await finish(id);
    expect(next!.dueDate).toBe("2027-02-07");
    expect((await detail(next!.id)).repeat).toEqual({ every: 1, unit: "month", monthDays: [1, 7] });
    expect((await finish(next!.id)).next!.dueDate).toBe("2027-03-01");
  });

  it("yang bulanan muncul lagi walau belum dicentang, yang mingguan menunggu", async () => {
    const pay = await task({ title: "Gajian", dueDate: "2027-01-01", assigneeIds: [ids.Budi], repeat: { every: 1, unit: "month", monthDays: [1, 7] } });
    await task({ title: "Mingguan", dueDate: "2027-01-01", repeat: weekly });
    const dates = async () => (await board()).tasks.filter((t) => t.title === "Gajian").map((t) => t.dueDate);
    const pass = (at: string) => Promise.all([createMissed(test.handle.db, new Date(at)), createMissed(test.handle.db, new Date(at))]);
    await pass("2027-01-01T16:30:00Z");
    expect(await dates()).toEqual(["2027-01-01"]);
    // 2 Jan pukul 00.30 WIB.
    await pass("2027-01-01T17:30:00Z");
    expect(await dates()).toEqual(["2027-01-01", "2027-01-07"]);
    expect((await board()).tasks.filter((t) => t.title === "Mingguan")).toHaveLength(1);
    expect((await board()).tasks.find((t) => t.dueDate === "2027-01-07")).toMatchObject({ repeats: true, assigneeIds: [ids.Budi] });
    // Yang lama tinggal dicentang, tanpa membuat satu lagi.
    test.clock = new Date("2027-01-03T03:00:00Z");
    expect(await finish(pay)).toEqual({ ok: true });
    await pass("2027-01-08T03:00:00Z");
    expect(await dates()).toEqual(expect.arrayContaining(["2027-01-01", "2027-01-07", "2027-02-01"]));
    await owner.ok("PATCH", `/api/projects/${projectId}`, { archived: true });
    await pass("2027-03-08T03:00:00Z");
    expect(await dates()).toHaveLength(3);
  });

  it("aturan bulanan bentuk lama tetap dikenali", async () => {
    const id = await task({ dueDate: "2027-02-28" });
    await test.handle.db.update(tasks).set({ repeat: { every: 1, unit: "month", monthDay: 31 } }).where(eq(tasks.id, id));
    expect((await finish(id)).next!.dueDate).toBe("2027-03-31");
  });

  it("berhenti setelah batas akhirnya", async () => {
    const id = await task({ dueDate: "2026-12-25", repeat: { ...weekly, until: "2027-01-01" } });
    const { next } = await finish(id);
    expect(next!.dueDate).toBe("2027-01-01");
    expect(await finish(next!.id)).toEqual({ ok: true });
    expect(await detail(next!.id)).toMatchObject({ done: true, repeat: null });
    expect((await board()).tasks).toHaveLength(2);
  });

  it("di proyek yang diarsipkan tidak ada yang dibuat", async () => {
    const id = await task({ dueDate: "2026-12-25", repeat: weekly });
    await owner.ok("PATCH", `/api/projects/${projectId}`, { archived: true });
    expect((await owner.fails("POST", `/api/tasks/${id}/move`, { columnId: done }))[0]).toBe(409);
    expect((await board()).tasks).toHaveLength(1);
    expect((await detail(id)).repeat).toEqual(weekly);
  });
});
