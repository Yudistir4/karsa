import type { Board, Notification, Person, TaskDetail, TimeEntry, TimeReport } from "@karsa/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { stopForgottenTimers } from "./jobs/timers.ts";
import { subscribe, type LiveEvent } from "./lib/events.ts";
import { timeEntries } from "./schema.ts";
import { startTestApp, type Session, type TestApp } from "./testing.ts";

let test: TestApp;
let owner: Session;
let budi: Session;
let sari: Session;
let lead: Session;
let client: Session;
let people: Record<string, Person>;
let web: string;
let secret: string;
let taskA: string;
let taskB: string;
let hidden: string;

/** Semua jam di sini WIB; harinya Senin 21 Des 2026 kecuali disebut lain. */
const at = (time: string, date = "2026-12-21") => (test.clock = new Date(`${date}T${time}+07:00`));

beforeAll(async () => {
  test = await startTestApp();
  owner = test.owner;
  web = await test.newProject("Website Klien");
  secret = await test.newProject("Rahasia Internal");
  const { id: leadRole } = await owner.ok<{ id: string }>("POST", "/api/roles", { name: "Kepala tim", permissions: ["time.team"] });
  budi = await test.invite("Budi", { role: "member" });
  sari = await test.invite("Sari", { role: "member", allProjects: false, projectIds: [web] });
  lead = await test.invite("Lina", { role: leadRole, allProjects: false, projectIds: [web] });
  client = await test.invite("Klien", { role: "client", projectIds: [web] });
  people = await test.people();
  taskA = await test.newTask(owner, web, { title: "Desain beranda" });
  taskB = await test.newTask(owner, web, { title: "Halaman kontak" });
  hidden = await test.newTask(owner, secret, { title: "Gaji" });
}, 60_000);

afterAll(() => test.close());

beforeEach(async () => {
  await test.handle.db.delete(timeEntries);
  at("09:00:00");
});

const start = (who: Session, taskId: string) => who.ok<TimeEntry>("POST", "/api/timer", { taskId });
const stop = async (who: Session) => (await who.ok<{ stopped: TimeEntry | null }>("POST", "/api/timer/stop")).stopped;
const running = async (who: Session) => (await who.ok<{ running: TimeEntry | null }>("GET", "/api/timer")).running;
const entriesOf = (who: Session, taskId: string) => who.ok<TimeEntry[]>("GET", `/api/tasks/${taskId}/time`);
const log = (who: Session, body: object) => who.ok<TimeEntry>("POST", "/api/time", { taskId: taskA, date: "2026-12-21", minutes: 30, ...body });
const WEEK = "from=2026-12-15&to=2026-12-21";
const report = (who: Session, query = WEEK) => who.ok<TimeReport>("GET", `/api/time/report?${query}`);

describe("penghitung waktu", () => {
  it("menyimpan yang lama saat pindah tugas", async () => {
    expect(await running(budi)).toBeNull();
    expect(await start(budi, taskA)).toMatchObject({ taskId: taskA, taskCode: "WK-1", minutes: null, date: "2026-12-21" });
    at("09:42:20");
    const next = await start(budi, taskB);
    expect((await running(budi))?.id).toBe(next.id);
    expect((await entriesOf(budi, taskA)).map((e) => e.minutes)).toEqual([42]);
    expect((await owner.ok<TaskDetail>("GET", `/api/tasks/${taskA}`)).loggedMin).toBe(42);
    at("10:00:00");
    expect(await stop(budi)).toMatchObject({ taskId: taskB, minutes: 18 });
    expect(await stop(budi)).toBeNull();
    expect(await running(budi)).toBeNull();
  });

  it("memulai tugas yang sama tidak mengulang hitungannya", async () => {
    const first = await start(budi, taskA);
    at("09:30:00");
    expect(await start(budi, taskA)).toEqual(first);
  });

  it("tetap satu walau ditekan bersamaan dari dua perangkat", async () => {
    const results = await Promise.all([taskA, taskA, taskB, taskA].map((taskId) => budi.send("POST", "/api/timer", { taskId })));
    expect(results.map((r) => r.status)).toEqual([200, 200, 200, 200]);
    const rows = await test.handle.db.select().from(timeEntries);
    expect(rows.filter((r) => r.minutes === null)).toHaveLength(1);
    expect(rows).toHaveLength(1);
  });

  it("dihentikan dua kali bersamaan hanya tersimpan sekali", async () => {
    await start(budi, taskA);
    at("10:00:00");
    const stopped = await Promise.all([stop(budi), stop(budi)]);
    expect(stopped.map((s) => s?.minutes ?? 0).sort()).toEqual([0, 60]);
    expect((await report(budi)).totalMinutes).toBe(60);
  });

  it("membuang yang kurang dari semenit dan membulatkan sisanya", async () => {
    await start(budi, taskA);
    at("09:00:59");
    expect(await stop(budi)).toBeNull();
    expect(await entriesOf(budi, taskA)).toEqual([]);
    await start(budi, taskA);
    at("09:02:30");
    expect((await stop(budi))?.minutes).toBe(2);
  });

  it("masuk ke tanggal mulainya, walau selesai lewat tengah malam", async () => {
    at("23:30:00");
    await start(budi, taskA);
    at("00:30:00", "2026-12-22");
    expect(await stop(budi)).toMatchObject({ date: "2026-12-21", minutes: 60 });
  });

  it("ikut berhenti saat absen pulang", async () => {
    await budi.ok("POST", "/api/attendance/in", { mode: "wfh" });
    await start(budi, taskA);
    at("17:00:00");
    await budi.ok("POST", "/api/attendance/out", {});
    expect(await running(budi)).toBeNull();
    expect((await entriesOf(budi, taskA))[0]?.minutes).toBe(480);
  });

  it("hanya mengabari pemiliknya dan proyek yang jumlahnya berubah", async () => {
    const events: LiveEvent[] = [];
    const off = subscribe((e) => events.push(e));
    await start(budi, taskA);
    expect(events).toEqual([{ type: "timer", userId: people.Budi!.id }]);
    at("09:10:00");
    await stop(budi);
    off();
    expect(events.slice(1)).toEqual([
      { type: "timer", userId: people.Budi!.id },
      { type: "project", projectId: web },
    ]);
  });

  it("tetap bisa dihentikan kalau hari itu sudah penuh, tanpa melewati 24 jam", async () => {
    await start(budi, taskA);
    await log(budi, { minutes: 1430 });
    at("10:00:00");
    expect((await stop(budi))?.minutes).toBe(10);
    await start(budi, taskA);
    at("11:00:00");
    expect(await stop(budi)).toBeNull();
    expect((await report(budi)).totalMinutes).toBe(1440);
  });
});

describe("mencatat manual", () => {
  it("bisa dicatat, diubah, dan dihapus sendiri", async () => {
    const entry = await log(budi, { minutes: 90, note: "Rapat klien" });
    expect(entry).toMatchObject({ minutes: 90, note: "Rapat klien", startedAt: null, userId: people.Budi!.id, projectId: web });
    // Mengubah satu isian tidak boleh menghapus isian lain.
    expect(await budi.ok("PATCH", `/api/time/${entry.id}`, { minutes: 60 })).toMatchObject({ minutes: 60, note: "Rapat klien", date: "2026-12-21" });
    expect(await budi.ok("PATCH", `/api/time/${entry.id}`, { date: "2026-12-20", note: "" })).toMatchObject({ minutes: 60, note: "", date: "2026-12-20" });
    expect(await budi.ok("PATCH", `/api/time/${entry.id}`, {})).toMatchObject({ minutes: 60, date: "2026-12-20" });
    await budi.ok("DELETE", `/api/time/${entry.id}`);
    expect(await entriesOf(budi, taskA)).toEqual([]);
    expect((await budi.fails("DELETE", `/api/time/${entry.id}`))[0]).toBe(404);
  });

  it("yang terbaru ada di atas", async () => {
    await log(budi, { note: "lama", date: "2026-12-18" });
    at("09:01:00");
    await log(sari, { note: "pagi" });
    at("09:02:00");
    await log(budi, { note: "tadi" });
    expect((await entriesOf(owner, taskA)).map((e) => e.note)).toEqual(["tadi", "pagi", "lama"]);
  });

  it("menolak tanggal yang belum terjadi menurut zona waktu tim", async () => {
    at("23:59:00");
    expect(await budi.fails("POST", "/api/time", { taskId: taskA, date: "2026-12-22", minutes: 5 })).toEqual([400, "Tanggalnya belum terjadi"]);
    const entry = await log(budi, {});
    expect((await budi.fails("PATCH", `/api/time/${entry.id}`, { date: "2026-12-22" }))[0]).toBe(400);
    at("00:01:00", "2026-12-22");
    await log(budi, { date: "2026-12-22" });
  });

  it("sehari paling banyak 24 jam per orang, juga kalau dikirim bersamaan", async () => {
    const body = { taskId: taskA, date: "2026-12-21", minutes: 1000 };
    const results = await Promise.all([budi.send("POST", "/api/time", body), budi.send("POST", "/api/time", body)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 400]);
    expect((await budi.fails("POST", "/api/time", { ...body, taskId: taskB, minutes: 441 }))[1]).toContain("7 j 20 mnt");
    const entry = await log(budi, { minutes: 440 });
    expect((await budi.fails("PATCH", `/api/time/${entry.id}`, { minutes: 441 }))[0]).toBe(400);
    await budi.ok("PATCH", `/api/time/${entry.id}`, { minutes: 439 });
    // Hari lain dan orang lain tidak ikut terpakai.
    await log(budi, { date: "2026-12-20", minutes: 1440 });
    await log(sari, { minutes: 1440 });
  });

  it("penghitung yang masih jalan hanya bisa dihentikan atau dihapus", async () => {
    const entry = await start(budi, taskA);
    expect((await budi.fails("PATCH", `/api/time/${entry.id}`, { minutes: 5 }))[0]).toBe(409);
    await budi.ok("DELETE", `/api/time/${entry.id}`);
    expect(await running(budi)).toBeNull();
  });

  it("proyek yang diarsipkan tidak bisa diubah waktunya, tapi penghitungnya masih bisa dihentikan", async () => {
    const id = await test.newProject("Sudah Lama");
    const task = await test.newTask(owner, id, { title: "Beres" });
    const entry = await log(budi, { taskId: task });
    await start(budi, task);
    await owner.ok("PATCH", `/api/projects/${id}`, { archived: true });
    for (const [method, path, body] of [
      ["POST", "/api/timer", { taskId: task }],
      ["POST", "/api/time", { taskId: task, date: "2026-12-21", minutes: 5 }],
      ["PATCH", `/api/time/${entry.id}`, { minutes: 5 }],
      ["DELETE", `/api/time/${entry.id}`, undefined],
    ] as const)
      expect([method, path, (await budi.fails(method, path, body))[0]]).toEqual([method, path, 409]);
    at("09:30:00");
    expect((await stop(budi))?.minutes).toBe(30);
    expect((await report(budi)).totalMinutes).toBe(60);
  });
});

describe("hak akses", () => {
  it("anggota hanya mengatur miliknya sendiri, pengatur waktu tim bisa milik siapa pun di proyeknya", async () => {
    const entry = await log(budi, { note: "asli" });
    const secretEntry = await log(budi, { taskId: hidden });
    expect((await entriesOf(sari, taskA)).map((e) => e.id)).toEqual([entry.id]);
    expect((await sari.fails("PATCH", `/api/time/${entry.id}`, { minutes: 5 }))[0]).toBe(403);
    expect((await sari.fails("DELETE", `/api/time/${entry.id}`))[0]).toBe(403);
    expect(await lead.ok("PATCH", `/api/time/${entry.id}`, { minutes: 45 })).toMatchObject({ minutes: 45, note: "asli", userId: people.Budi!.id });
    // Catatan di proyek yang tidak boleh dilihat dijawab persis seperti catatan yang tidak ada.
    const missing = await lead.fails("DELETE", "/api/time/tidak-ada");
    expect(missing[0]).toBe(404);
    expect(await lead.fails("DELETE", `/api/time/${secretEntry.id}`)).toEqual(missing);
    expect(await lead.fails("PATCH", `/api/time/${secretEntry.id}`, { minutes: 5 })).toEqual(missing);
    await lead.ok("DELETE", `/api/time/${entry.id}`);
  });

  it("tugas di proyek yang tidak boleh dilihat sama dengan tidak ada", async () => {
    for (const taskId of [hidden, "tidak-ada"]) {
      expect(await sari.fails("POST", "/api/timer", { taskId })).toEqual([404, "Tugas tidak ditemukan"]);
      expect(await sari.fails("POST", "/api/time", { taskId, date: "2026-12-21", minutes: 5 })).toEqual([404, "Tugas tidak ditemukan"]);
      expect(await sari.fails("GET", `/api/tasks/${taskId}/time`)).toEqual([404, "Tugas tidak ditemukan"]);
    }
  });

  it("klien tidak pernah menerima data waktu", async () => {
    const entry = await log(budi, { note: "klien ini rewel" });
    for (const [method, path, body] of [
      ["GET", "/api/timer", undefined],
      ["POST", "/api/timer", { taskId: taskA }],
      ["POST", "/api/timer/stop", undefined],
      ["GET", `/api/tasks/${taskA}/time`, undefined],
      ["POST", "/api/time", { taskId: taskA, date: "2026-12-21", minutes: 5 }],
      ["PATCH", `/api/time/${entry.id}`, { minutes: 5 }],
      ["DELETE", `/api/time/${entry.id}`, undefined],
      ["GET", `/api/time/report?${WEEK}`, undefined],
      ["GET", `/api/time/report.csv?${WEEK}`, undefined],
    ] as const)
      expect([method, path, (await client.fails(method, path, body))[0]]).toEqual([method, path, 403]);
    expect((await client.ok<TaskDetail>("GET", `/api/tasks/${taskA}`)).loggedMin).toBe(0);
    expect((await client.ok<Board>("GET", `/api/projects/${web}`)).tasks.every((t) => t.loggedMin === 0)).toBe(true);
  });
});

describe("rekap waktu", () => {
  beforeEach(async () => {
    await log(budi, { minutes: 75 });
    await log(budi, { minutes: 90, taskId: hidden });
    await log(sari, { minutes: 30, taskId: taskB, date: "2026-12-15" });
    await log(sari, { minutes: 15, date: "2026-12-14" });
    await start(sari, taskA);
  });

  it("anggota hanya melihat waktunya sendiri", async () => {
    const mine = await report(sari);
    expect(mine).toMatchObject({ totalMinutes: 30, byPerson: [{ userId: people.Sari!.id, minutes: 30 }] });
    expect(mine.entries).toHaveLength(1);
    expect((await report(sari, `${WEEK}&userId=${people.Sari!.id}`)).totalMinutes).toBe(30);
    expect((await sari.fails("GET", `/api/time/report?${WEEK}&userId=${people.Budi!.id}`))[0]).toBe(403);
    expect((await sari.fails("GET", `/api/time/report.csv?${WEEK}&userId=${people.Budi!.id}`))[0]).toBe(403);
  });

  it("pemilik melihat semuanya, tanpa penghitung yang masih jalan", async () => {
    const all = await report(owner);
    expect(all.totalMinutes).toBe(195);
    expect(all.byPerson).toEqual([
      { userId: people.Budi!.id, minutes: 165 },
      { userId: people.Sari!.id, minutes: 30 },
    ]);
    expect(all.byProject.map((p) => [p.name, p.minutes])).toEqual([
      ["Website Klien", 105],
      ["Rahasia Internal", 90],
    ]);
    expect(all.entries.map((e) => e.date)).toEqual(["2026-12-21", "2026-12-21", "2026-12-15"]);
    expect((await report(owner, `${WEEK}&userId=${people.Budi!.id}&projectId=${web}`)).totalMinutes).toBe(75);
  });

  it("pengatur waktu tim hanya melihat proyeknya", async () => {
    const seen = await report(lead);
    expect(seen.totalMinutes).toBe(105);
    expect(seen.byProject.map((p) => p.projectId)).toEqual([web]);
    expect(JSON.stringify(seen)).not.toContain("Gaji");
    expect(await (await lead.send("GET", `/api/time/report.csv?${WEEK}`)).text()).not.toContain("Gaji");
    expect((await lead.fails("GET", `/api/time/report?${WEEK}&projectId=${secret}`))[0]).toBe(404);
  });

  it("menolak rentang yang terbalik atau lebih dari setahun", async () => {
    for (const range of ["from=2026-12-21&to=2026-12-20", "from=2025-12-20&to=2026-12-21", "from=kemarin&to=2026-12-21", ""])
      expect([range, (await owner.fails("GET", `/api/time/report?${range}`))[0]]).toEqual([range, 400]);
    await report(owner, "from=2025-12-21&to=2026-12-21");
  });

  it("jumlahnya tetap lengkap walau daftar catatannya dipotong", async () => {
    const rows = Array.from({ length: 2100 }, () => ({ taskId: taskA, userId: people.Budi!.id, date: "2026-12-16", minutes: 1 }));
    await test.handle.db.insert(timeEntries).values(rows);
    const all = await report(owner);
    expect(all.entries).toHaveLength(2000);
    expect(all.totalMinutes).toBe(2295);
    const csv = await (await owner.send("GET", `/api/time/report.csv?${WEEK}`)).text();
    expect(csv.trimEnd().split("\r\n")).toHaveLength(2104);
  });

  it("CSV rapi di Excel Indonesia dan aman dari rumus", async () => {
    await log(budi, { minutes: 95, date: "2026-12-19", note: '=HYPERLINK("x"); cek' });
    const res = await owner.send("GET", "/api/time/report.csv?from=2026-12-19&to=2026-12-19");
    expect(res.headers.get("content-type")).toContain("text/csv");
    expect(res.headers.get("content-disposition")).toContain("waktu-2026-12-19-2026-12-19.csv");
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(new TextDecoder().decode(bytes).split("\r\n")).toEqual([
      "Tanggal;Nama;Proyek;Kode;Tugas;Catatan;Menit;Jam",
      `2026-12-19;Budi;Website Klien;WK-1;Desain beranda;"'=HYPERLINK(""x""); cek";95;1,58`,
      "",
    ]);
  });
});

describe("penghitung yang lupa dimatikan", () => {
  const runJob = () => stopForgottenTimers({ ...test.options, now: test.clock });
  const inbox = async (who: Session) => (await who.ok<Notification[]>("GET", "/api/notifications")).filter((n) => n.text.includes("lupa dimatikan"));

  it("dicatat sampai jam pulang dan pemiliknya diberi tahu sekali", async () => {
    at("14:00:00");
    await start(budi, taskA);
    at("02:00:00", "2026-12-22");
    await runJob();
    expect(await running(budi)).not.toBeNull();
    at("02:01:00", "2026-12-22");
    await Promise.all([runJob(), runJob()]);
    expect(await running(budi)).toBeNull();
    expect((await entriesOf(budi, taskA))[0]).toMatchObject({ date: "2026-12-21", minutes: 180 });
    const notices = await inbox(budi);
    expect(notices.map((n) => n.text)).toEqual([
      "Penghitung waktu di WK-1 lupa dimatikan, jadi dicatat sampai jam 17.00. Perbaiki kalau tidak sesuai.",
    ]);
    expect(notices[0]).toMatchObject({ actorId: null, taskId: taskA, projectId: web, read: false });
  });

  it.each([
    ["sesudah jam pulang", "20:00:00", "21.00"],
    ["lewat tengah malam, jauh sebelum jam pulang", "00:10:00", "01.10"],
  ])("yang dimulai %s dicatat satu jam saja", async (_, time, until) => {
    at(time);
    await start(sari, taskA);
    test.clock = new Date(test.clock.getTime() + 12.5 * 3_600_000);
    await runJob();
    expect((await entriesOf(sari, taskA))[0]).toMatchObject({ date: "2026-12-21", minutes: 60 });
    expect((await inbox(sari)).some((n) => n.text.includes(`sampai jam ${until}.`))).toBe(true);
  });
});
