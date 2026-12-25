/** Kasus-kasus yang ditemukan saat kodenya ditinjau: batas akses, perubahan bersamaan, dan hitungan absensi. */
import type { AppState, AttendanceMonth, Attendance, Board, Leave, Member, Person, TeamBalances, TeamDay, TeamRecap, TimeEntry, UploadTicket } from "@karsa/shared";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDb } from "./db.ts";
import { sweepFiles } from "./jobs/files.ts";
import { attachments, users } from "./schema.ts";
import { csvCell } from "./services/attendance.ts";
import { PASSWORD, startTestApp, type Session, type TestApp } from "./testing.ts";

let test: TestApp;
let owner: Session;
let admin: Session;
let budi: Session;
let sari: Session;
let client: Session;
let people: Record<string, Person>;
let project: string;
let cuti: string;

const at = (iso: string) => (test.clock = new Date(iso));
const board = (id = project) => owner.ok<Board>("GET", `/api/projects/${id}`);
const logIn = (who: Session, name: string, password = PASSWORD) =>
  who.send("POST", "/api/auth/login", { email: `${name}@contoh.test`, password });
const settle = async (requests: Promise<Response>[]) => (await Promise.all(requests)).map((r) => r.status);

beforeAll(async () => {
  test = await startTestApp({ clientIp: (c) => c.req.header("x-ip") ?? "10.0.0.1" });
  owner = test.owner;
  project = await test.newProject("Website Klien");
  admin = await test.invite("Admin", { role: "admin" });
  budi = await test.invite("Budi", { role: "member" });
  sari = await test.invite("Sari", { role: "member" });
  client = await test.invite("Klien", { role: "client", projectIds: [project] });
  people = await test.people();
  cuti = (await owner.ok<{ id: string; kind: string }[]>("GET", "/api/leave-types")).find((t) => t.kind === "cuti")!.id;
}, 60_000);
afterAll(() => test.close());

describe("masuk", () => {
  it("satu alamat tidak bisa mencoba banyak email, termasuk dengan berganti alamat di jaringan IPv6 yang sama", async () => {
    const guess = async (i: number, ip: string) =>
      (await test.session().send("POST", "/api/auth/login", { email: `orang${i}@contoh.test`, password: "x" }, { "x-ip": ip })).status;
    const seen: number[] = [];
    for (let i = 0; i < 41; i++) seen.push(await guess(i, `2001:db8:1:2::${i}`));
    expect(seen.filter((s) => s === 401)).toHaveLength(40);
    expect(seen.at(-1)).toBe(429);
    expect(await guess(99, "2001:db8:1:3::1")).toBe(401);
  }, 30_000);

  it("yang berhasil masuk tidak menghabiskan jatah alamat kantor", async () => {
    for (let i = 0; i < 42; i++) expect((await logIn(test.session(), "budi")).status).toBe(200);
  }, 30_000);

  it("satu undangan tidak bisa dipakai membanjiri pengolah kata sandi", async () => {
    const { url } = await owner.ok<{ url: string }>("POST", "/api/invites", { role: "member" });
    const accept = () =>
      test.session().send("POST", `/api/invite/${url.split("/").at(-1)}`, { name: "Budi", email: "budi@contoh.test", password: PASSWORD });
    const seen = await settle(Array.from({ length: 12 }, accept));
    expect(seen.filter((s) => s === 409)).toHaveLength(8);
    expect(seen.filter((s) => s === 429)).toHaveLength(4);
  });

  it("antrean kata sandi yang penuh hanya menolak, tidak mematikan server atau membekas", async () => {
    const lost: unknown[] = [];
    const note = (err: unknown) => void lost.push(err);
    process.on("unhandledRejection", note);
    const from = (i: number, email: string) =>
      test.session().send("POST", "/api/auth/login", { email, password: "salah-salah" }, { "x-ip": `10.9.0.${i}` });
    const seen = await settle(Array.from({ length: 40 }, (_, i) => from(i, i % 2 ? "budi@contoh.test" : "tidak-ada@contoh.test")));
    expect(new Set(seen)).toEqual(new Set([401, 503]));
    expect((await from(100, "tidak-ada@contoh.test")).status).toBe(401);
    process.off("unhandledRejection", note);
    expect(lost).toEqual([]);
  }, 30_000);

  it("yang belum masuk hanya boleh mengirim isian kecil", async () => {
    const big = { email: "budi@contoh.test", password: "x".repeat(20_000) };
    expect((await test.session().send("POST", "/api/auth/login", big)).status).toBe(413);
    // Isi besar ke alamat lain ditolak sebelum dibaca, juga yang ukurannya tidak disebut.
    let read = 0;
    for (const path of ["/api/projects", "/mcp"]) {
      const body = new ReadableStream<Uint8Array>({ pull: (c) => (read++ < 50 ? c.enqueue(new Uint8Array(10_000)) : c.close()) }, { highWaterMark: 0 });
      const request = { method: "POST", headers: { "transfer-encoding": "chunked" }, body, duplex: "half" as const };
      expect((await test.app.request(path, request)).status).toBe(401);
    }
    expect(read).toBe(0);
    expect((await budi.send("POST", "/api/projects", { name: "x", description: "x".repeat(600_000) })).status).toBe(413);
  });

  it("login dengan kata sandi lama yang bersamaan dengan penggantiannya tidak bertahan", async () => {
    const old = test.session();
    const [login] = await Promise.all([logIn(old, "sari"), owner.ok("POST", `/api/members/${people.Sari!.id}/reset-password`)]);
    const { me } = await old.ok<AppState>("GET", "/api/state");
    expect([login.status, me]).toEqual([login.status, null]);
    const { password } = await owner.ok<{ password: string }>("POST", `/api/members/${people.Sari!.id}/reset-password`);
    expect((await logIn(sari, "sari", password)).status).toBe(200);
    await sari.ok("PATCH", "/api/me", { currentPassword: password, newPassword: PASSWORD });
    expect((await sari.ok<AppState>("GET", "/api/state")).me?.name).toBe("Sari");
  });

  it("ganti kata sandi, sendiri atau lewat admin, mematikan kunci MCP", async () => {
    const works = async (token: string) => (await test.session().send("POST", "/mcp", {}, { authorization: `Bearer ${token}` })).status !== 401;
    const newToken = async () => (await budi.ok<{ token: string }>("POST", "/api/tokens", { name: "laptop" })).token;
    const first = await newToken();
    expect(await works(first)).toBe(true);
    await budi.ok("PATCH", "/api/me", { currentPassword: PASSWORD, newPassword: `${PASSWORD}-2` });
    expect(await works(first)).toBe(false);
    const second = await newToken();
    const { password } = await owner.ok<{ password: string }>("POST", `/api/members/${people.Budi!.id}/reset-password`);
    expect(await works(second)).toBe(false);
    await logIn(budi, "budi", password);
    await budi.ok("PATCH", "/api/me", { currentPassword: password, newPassword: PASSWORD });
  });

  it("menebak kata sandi sekarang juga dibatasi", async () => {
    const wrong = () => admin.fails("PATCH", "/api/me", { currentPassword: "salah", newPassword: "sandi-baru-1" });
    for (let i = 0; i < 8; i++) expect((await wrong())[0]).toBe(400);
    expect((await wrong())[0]).toBe(429);
  });

  it("di alamat https cookienya tidak bisa ditimpa situs tetangga", async () => {
    const secure = await startTestApp({ appUrl: "https://karsa.test" });
    try {
      const res = await secure.session().send("POST", "/api/auth/login", { email: "andi@contoh.test", password: PASSWORD });
      expect(res.headers.get("set-cookie")).toMatch(/^__Host-karsa_session=.*; Path=\/; .*Secure/);
      expect((await secure.owner.ok<AppState>("GET", "/api/state")).me?.name).toBe("Andi");
      const [pair] = res.headers.get("set-cookie")!.split(";");
      const planted = await secure.app.request("/api/state", { headers: { cookie: pair!.replace("__Host-", "") } });
      expect(((await planted.json()) as AppState).me).toBeNull();
    } finally {
      await secure.close();
    }
  });
});

describe("akses", () => {
  it("yang berhak memperbaiki absensi tidak bisa memperbaiki miliknya sendiri, kecuali pemilik", async () => {
    const input = (userId: string) => ({ userId, date: "2026-12-21", mode: "kantor", checkIn: "08:00", checkOut: null, note: "lupa" });
    expect((await admin.fails("PUT", "/api/attendance", input(people.Admin!.id)))[0]).toBe(403);
    await admin.ok("PUT", "/api/attendance", input(people.Budi!.id));
    await owner.ok("PUT", "/api/attendance", input(people.Andi!.id));
  });

  it("yang berhak memutuskan izin tetap mengikuti aturan pengaju untuk izinnya sendiri", async () => {
    const ask = (startDate: string) =>
      admin.ok<Leave>("POST", "/api/leaves", { leaveTypeId: cuti, startDate, endDate: startDate, reason: "Keluarga" });
    const started = await ask("2026-12-21");
    const rejected = await ask("2026-12-23");
    await owner.ok("POST", `/api/leaves/${started.id}/decide`, { approve: true });
    await owner.ok("POST", `/api/leaves/${rejected.id}/decide`, { approve: false });
    expect((await admin.fails("DELETE", `/api/leaves/${started.id}`))[0]).toBe(409);
    expect((await admin.fails("DELETE", `/api/leaves/${rejected.id}`))[0]).toBe(409);
    await owner.ok("DELETE", `/api/leaves/${started.id}`);
  });

  it("bukti izin tidak bisa ditarik setelah diputuskan", async () => {
    const leave = await budi.ok<Leave>("POST", "/api/leaves", { leaveTypeId: cuti, startDate: "2027-01-11", endDate: "2027-01-11", reason: "Periksa" });
    const db = test.handle.db;
    const [proof] = await db
      .insert(attachments)
      .values({ leaveId: leave.id, userId: people.Budi!.id, name: "surat.png", mime: "image/png", size: 10, storage: "disk", key: "2026-12/bukti", readyAt: test.clock })
      .returning();
    await owner.ok("POST", `/api/leaves/${leave.id}/decide`, { approve: true });
    expect((await budi.fails("DELETE", `/api/attachments/${proof!.id}`))[0]).toBe(409);
    await db.delete(attachments).where(eq(attachments.id, proof!.id));
  });

  it("proyek yang diarsipkan tidak kehilangan komentar", async () => {
    const id = await test.newProject("Arsip Lama");
    const task = await test.newTask(owner, id, { title: "Beres" });
    const { id: comment } = await owner.ok<{ id: string }>("POST", `/api/tasks/${task}/comments`, { body: "Disetujui" });
    await owner.ok("PATCH", `/api/projects/${id}`, { archived: true });
    expect((await owner.fails("DELETE", `/api/comments/${comment}`))[0]).toBe(409);
  });

  it("yang aksesnya terbatas tidak tahu klien proyek lain, dan kontak orang luar hanya untuk pengelola", async () => {
    const hidden = await test.newProject("Rahasia");
    await test.invite("KlienRahasia", { role: "client", projectIds: [hidden] });
    const rudi = await test.invite("Rudi", { role: "member", allProjects: false, projectIds: [project] });
    const members = await rudi.ok<Member[]>("GET", "/api/members");
    expect(members.map((m) => m.name)).not.toContain("KlienRahasia");
    const choices = (id: string) => board(id).then((b) => b.assignableIds.map((p) => Object.values(people).concat({ id: rudiId, name: "Rudi" } as Person).find((x) => x.id === p)?.name).toSorted());
    const rudiId = members.find((m) => m.name === "Rudi")!.id;
    expect(await choices(project)).toEqual(["Admin", "Andi", "Budi", "Rudi", "Sari"]);
    expect(await choices(hidden)).toEqual(["Admin", "Andi", "Budi", "Sari"]);
    expect((await client.ok<Board>("GET", `/api/projects/${project}`)).assignableIds).toEqual([]);
    expect(members.find((m) => m.name === "Klien")?.email).toBe("");
    expect(members.find((m) => m.name === "Budi")?.email).toBe("budi@contoh.test");
    expect((await rudi.ok<Person[]>("GET", "/api/people")).map((p) => p.name)).not.toContain("KlienRahasia");
    expect((await owner.ok<Member[]>("GET", "/api/members")).find((m) => m.name === "KlienRahasia")?.email).toBe("klienrahasia@contoh.test");
  });

  it("tugas dengan catatan waktu orang lain tidak bisa dihapus pembuatnya", async () => {
    const task = await test.newTask(budi, project, { title: "Riset" });
    const child = await test.newTask(budi, project, { title: "Baca", parentId: task });
    const entry = await sari.ok<TimeEntry>("POST", "/api/time", { taskId: child, date: "2026-12-21", minutes: 90 });
    expect((await budi.fails("DELETE", `/api/tasks/${task}`))[0]).toBe(409);
    await sari.ok("DELETE", `/api/time/${entry.id}`);
    await budi.ok("POST", "/api/time", { taskId: task, date: "2026-12-21", minutes: 30 });
    await budi.ok("DELETE", `/api/tasks/${task}`);
  });

  it("unggahan yang tidak pernah dikirim tidak mengunci penyimpanan tim", async () => {
    const task = await test.newTask(owner, project, { title: "Berkas" });
    const ask = (who: Session, size: number, extra: object = {}) =>
      who.send("POST", `/api/tasks/${task}/attachments`, { name: "a.bin", mime: "application/zip", size, ...extra });
    const before = test.clock;
    for (let i = 0; i < 10; i++) expect((await ask(client, 1000)).status).toBe(200);
    expect((await ask(client, 1)).status).toBe(429);
    expect((await ask(budi, 1000)).status).toBe(200);
    test.clock = new Date(before.getTime() + 61 * 60_000);
    await sweepFiles({ ...test.options, now: test.clock });
    expect((await ask(client, 1)).status).toBe(200);
    const ticket = await ask(owner, 1000, { thumbSize: 200_000 });
    expect(ticket.status).toBe(200);
    // Gambar kecil ikut memakan tempat, jadi ikut dihitung.
    const [row] = await test.handle.db.select().from(attachments).where(eq(attachments.id, ((await ticket.json()) as UploadTicket).id));
    expect(row!.thumbSize).toBe(200_000);
    test.clock = before;
    await test.handle.db.delete(attachments);
  });

  it("CSV juga aman di Excel berbahasa Inggris, yang memisah kolom di koma", () => {
    expect(csvCell("x,=HYPERLINK(A1),y")).toBe("x,'=HYPERLINK(A1),y");
    expect(csvCell("=1+1")).toBe("'=1+1");
    expect(csvCell("baris\n=HYPERLINK(A1),z")).toBe("\"baris\n'=HYPERLINK(A1),z\"");
    expect(csvCell('x,"=1+1')).toBe(`"x,""'=1+1"`);
    expect(csvCell("Rabu, 09:00, turun -10%")).toBe("Rabu, 09:00, turun -10%");
    expect(csvCell("Budi, S.Kom")).toBe("Budi, S.Kom");
    expect(csvCell(-5)).toBe("-5");
  });
});

describe("database di komputer sendiri", () => {
  it("folder yang sedang dipakai proses lain tidak dibuka, dan sisa proses yang mati diambil alih", async () => {
    const root = await mkdtemp(join(tmpdir(), "karsa-kunci-"));
    const dataDir = join(root, "pglite");
    await writeFile(`${dataDir}.kunci`, String(process.ppid));
    await expect(openDb({ dataDir })).rejects.toThrow("sedang dipakai");
    await writeFile(`${dataDir}.kunci`, "999999999");
    const handle = await openDb({ dataDir });
    await handle.close();
    await (await openDb({ dataDir })).close();
    await rm(root, { recursive: true, force: true });
  }, 60_000);
});

describe("perubahan bersamaan", () => {
  it("urutan kolom boleh diubah dua orang sekaligus, dan proyek tidak pernah kehabisan kolom", async () => {
    const id = await test.newProject("Kolom Ramai");
    const [a, b, c, d] = (await board(id)).columns;
    for (let i = 0; i < 6; i++)
      expect(
        await settle([
          owner.send("PATCH", `/api/columns/${a!.id}`, { index: i % 4 }),
          admin.send("PATCH", `/api/columns/${d!.id}`, { index: (i + 2) % 4 }),
        ]),
      ).toEqual([200, 200]);
    expect((await board(id)).columns.map((k) => k.position)).toEqual([0, 1, 2, 3]);
    await owner.ok("DELETE", `/api/columns/${a!.id}`);
    await owner.ok("DELETE", `/api/columns/${b!.id}`);
    expect((await settle([owner.send("DELETE", `/api/columns/${c!.id}`), admin.send("DELETE", `/api/columns/${d!.id}`)])).sort()).toEqual([200, 409]);
    expect((await board(id)).columns).toHaveLength(1);
  });

  it("dua orang yang menambah penanggung jawab atau label bersamaan tidak saling menghapus", async () => {
    const [satu, dua] = await Promise.all(
      ["Satu", "Dua"].map((name) => owner.ok<{ id: string }>("POST", "/api/labels", { name, color: "blue" })),
    );
    for (let i = 0; i < 5; i++) {
      const id = await test.newTask(owner, project, { title: "Rame", assigneeIds: [people.Sari!.id] });
      expect(
        await settle([
          owner.send("PATCH", `/api/tasks/${id}`, { assignees: { add: [people.Budi!.id] }, labels: { add: [satu!.id] } }),
          admin.send("PATCH", `/api/tasks/${id}`, { assignees: { add: [people.Admin!.id], remove: [people.Sari!.id] }, labels: { add: [dua!.id] } }),
        ]),
      ).toEqual([200, 200]);
      const card = (await board()).tasks.find((t) => t.id === id)!;
      expect(card.assigneeIds.toSorted()).toEqual([people.Budi!.id, people.Admin!.id].toSorted());
      expect(card.labelIds).toHaveLength(2);
    }
  });

  it("proyek bernama sama yang dibuat bersamaan mendapat kode berbeda", async () => {
    expect(await settle([1, 2, 3].map(() => owner.send("POST", "/api/projects", { name: "Kembar Tiga" })))).toEqual([200, 200, 200]);
  });

  it("melepas kaitan dan menghapus tugasnya bersamaan tidak menggagalkan salah satunya", async () => {
    for (let i = 0; i < 8; i++) {
      const [a, b] = [await test.newTask(owner, project, { title: "A" }), await test.newTask(owner, project, { title: "B" })];
      const link = await owner.ok<{ id: string }>("POST", `/api/tasks/${a}/links`, { type: "blocks", taskId: b });
      const [removed, unlinked] = await settle([owner.send("DELETE", `/api/tasks/${b}`), admin.send("DELETE", `/api/links/${link.id}`)]);
      expect(removed).toBe(200);
      expect([200, 404]).toContain(unlinked);
    }
  });

  it("mengomentari atau memberi subtugas pada tugas yang sedang dihapus tidak menjadi kesalahan server", async () => {
    for (let i = 0; i < 6; i++) {
      const task = await test.newTask(owner, project, { title: "Sebentar", assigneeIds: [people.Budi!.id] });
      const seen = await settle([
        owner.send("DELETE", `/api/tasks/${task}`),
        admin.send("POST", `/api/tasks/${task}/comments`, { body: "Halo" }),
        admin.send("POST", `/api/projects/${project}/tasks`, { title: "Anak", parentId: task }),
      ]);
      expect(seen.filter((s) => s >= 500)).toEqual([]);
    }
  });

  it("orang yang sedang dinonaktifkan tidak ikut terpasang di tugas", async () => {
    const task = await test.newTask(owner, project, { title: "Siapa" });
    const id = people.Sari!.id;
    for (let i = 0; i < 6; i++) {
      await owner.ok("PATCH", `/api/members/${id}`, { active: true });
      await settle([owner.send("PATCH", `/api/members/${id}`, { active: false }), admin.send("PATCH", `/api/tasks/${task}`, { assigneeIds: [id] })]);
      expect((await board()).tasks.find((t) => t.id === task)!.assigneeIds).toEqual([]);
    }
    await owner.ok("PATCH", `/api/members/${id}`, { active: true });
    await logIn(sari, "sari");
  });
});

describe("kolom yang dijadikan selesai", () => {
  it("melanjutkan tugas berulang di dalamnya dan mengabari yang menunggu", async () => {
    const id = await test.newProject("Rilis Mingguan");
    const column = (await board(id)).columns[2]!.id;
    const weekly = await test.newTask(owner, id, { title: "Laporan", columnId: column, dueDate: "2026-12-25", repeat: { every: 1, unit: "week" } });
    const waiting = await test.newTask(owner, id, { title: "Kirim", assigneeIds: [people.Budi!.id] });
    await owner.ok("POST", `/api/tasks/${weekly}/links`, { type: "blocks", taskId: waiting });
    await owner.ok("PATCH", `/api/columns/${column}`, { isDone: true });
    const tasks = (await board(id)).tasks;
    expect(tasks.filter((t) => t.title === "Laporan").map((t) => [t.done, t.repeats, t.dueDate])).toEqual(
      expect.arrayContaining([
        [true, false, "2026-12-25"],
        [false, true, "2027-01-01"],
      ]),
    );
    const inbox = await budi.ok<{ text: string }[]>("GET", "/api/notifications");
    expect(inbox.some((n) => n.text.includes("sudah selesai, jadi"))).toBe(true);
    // Menyimpan ulang kolom yang sudah selesai tidak mengulangnya.
    await owner.ok("PATCH", `/api/columns/${column}`, { isDone: true });
    expect((await board(id)).tasks).toHaveLength(tasks.length);
  });
});

describe("hitungan absensi", () => {
  const recapOf = async (month: string, name: string) =>
    (await owner.ok<TeamRecap>("GET", `/api/attendance/recap?month=${month}`)).rows.find((r) => r.person.name === name)?.recap;
  const settings = (input: object) => owner.ok("PATCH", "/api/settings", input);
  /** Setelah lompat berbulan-bulan sesinya sudah habis, jadi masuk lagi. */
  const jump = async (iso: string) => {
    at(iso);
    for (const [who, name] of [[owner, "andi"], [budi, "budi"], [sari, "sari"]] as const) await logIn(who, name);
  };

  it("mengganti hari kerja tidak mengubah bulan yang sudah lewat", async () => {
    // Semua orang dianggap sudah bergabung sejak awal November.
    await test.handle.db.update(users).set({ createdAt: new Date("2026-11-01T00:00:00Z") });
    at("2026-12-21T02:05:00Z");
    const before = await recapOf("2026-11", "Rudi");
    expect(before?.alpa).toBe(21);
    await settings({ workDays: [1, 2, 3, 4, 5, 6] });
    expect(await recapOf("2026-11", "Rudi")).toEqual(before);
    // Sabtu 26 Des ikut dihitung karena perubahannya sudah berlaku.
    at("2026-12-27T02:05:00Z");
    const month = await owner.ok<AttendanceMonth>("GET", `/api/attendance/month?month=2026-12&userId=${people.Budi!.id}`);
    const status = (date: string) => month.days.find((d) => d.date === date)!.status;
    expect([status("2026-12-19"), status("2026-12-26")]).toEqual(["libur", "alpa"]);
    await settings({ workDays: [1, 2, 3, 4, 5] });
    at("2026-12-21T02:05:00Z");
  });

  it("izin yang disetujui setelah orangnya absen menghapus keterlambatannya", async () => {
    await jump("2027-02-01T03:30:00Z"); // Senin 10:30 WIB
    const leave = await budi.ok<Leave>("POST", "/api/leaves", { leaveTypeId: cuti, startDate: "2027-02-01", endDate: "2027-02-01", reason: "Dokter" });
    expect((await budi.ok<Attendance>("POST", "/api/attendance/in", { mode: "wfh" })).lateMinutes).toBe(90);
    expect((await recapOf("2027-02", "Budi"))?.terlambat).toBe(1);
    await owner.ok("POST", `/api/leaves/${leave.id}/decide`, { approve: true });
    expect(await recapOf("2027-02", "Budi")).toMatchObject({ hadir: 1, terlambat: 0, lateMinutes: 0 });
    const { rows } = await owner.ok<TeamDay>("GET", "/api/attendance/team");
    expect(rows.find((r) => r.person.name === "Budi")).toMatchObject({ status: "hadir", record: { lateMinutes: 0 } });
  });

  it("mengisi jam pulang yang lupa tidak menghitung ulang keterlambatan dengan aturan baru", async () => {
    at("2027-02-02T02:40:00Z"); // 09:40
    await budi.ok("POST", "/api/attendance/in", { mode: "wfh" });
    at("2027-02-03T02:00:00Z");
    await settings({ workStart: "10:00" });
    const fix = (checkIn: string) =>
      owner.ok<Attendance>("PUT", "/api/attendance", { userId: people.Budi!.id, date: "2027-02-02", mode: "wfh", checkIn, checkOut: "17:00", note: "Lupa pulang" });
    expect((await fix("09:40")).lateMinutes).toBe(40);
    expect((await fix("10:30")).lateMinutes).toBe(30);
    await settings({ workStart: "09:00" });
  });

  it("orang yang sudah keluar tetap ada di rekap bulannya, dan masa nonaktifnya tidak dihitung tanpa kabar", async () => {
    const id = people.Sari!.id;
    await jump("2027-03-01T02:00:00Z");
    await sari.ok("POST", "/api/attendance/in", { mode: "kantor" });
    at("2027-03-10T10:00:00Z");
    await owner.ok("PATCH", `/api/members/${id}`, { active: false });
    await jump("2027-04-02T02:00:00Z");
    // 2 sampai 9 Maret: enam hari kerja. Mulai tanggal 10 sudah tidak dihitung.
    expect(await recapOf("2027-03", "Sari")).toMatchObject({ hadir: 1, alpa: 6 });
    expect((await owner.ok<TeamDay>("GET", "/api/attendance/team?date=2027-03-01")).rows.map((r) => r.person.name)).toContain("Sari");
    expect((await owner.ok<TeamDay>("GET", "/api/attendance/team")).rows.map((r) => r.person.name)).not.toContain("Sari");
    expect(await recapOf("2027-04", "Sari")).toBeUndefined();

    await jump("2027-05-10T02:00:00Z");
    await owner.ok("PATCH", `/api/members/${id}`, { active: true });
    at("2027-05-12T02:00:00Z");
    expect(await recapOf("2027-04", "Sari")).toMatchObject({ hadir: 0, alpa: 0 });
    expect((await recapOf("2027-05", "Sari"))?.alpa).toBe(2);
  });

  it("mematikan lalu menyalakan di hari yang sama tidak menghapus apa pun", async () => {
    const id = people.Rudi?.id ?? (await test.people()).Rudi!.id;
    const before = await recapOf("2027-05", "Rudi");
    await owner.ok("PATCH", `/api/members/${id}`, { tracked: false });
    await owner.ok("PATCH", `/api/members/${id}`, { tracked: true });
    expect(await recapOf("2027-05", "Rudi")).toEqual(before);
  });

  it("jatah izin orang yang sudah keluar masih terlihat di tahunnya, juga oleh yang hanya mengatur jatah", async () => {
    await owner.ok("PATCH", `/api/members/${people.Budi!.id}`, { active: false });
    const { id: role } = await owner.ok<{ id: string }>("POST", "/api/roles", { name: "Pengatur Jatah", permissions: ["attendance.settings"], external: false });
    const keeper = await test.invite("Tono", { role });
    const { rows } = await keeper.ok<TeamBalances>("GET", "/api/leave-balances/team?year=2027");
    expect(rows.find((r) => r.person.name === "Budi")?.person.active).toBe(false);
  });
});
