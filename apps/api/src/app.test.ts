import type {
  Attendance,
  AttendanceMonth,
  AttendanceToday,
  Board,
  Invite,
  Leave,
  Member,
  Notification,
  Person,
  Project,
  PublicTimeline,
  TaskDetail,
  TeamDay,
} from "@karsa/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PASSWORD, startTestApp, type Session, type TestApp } from "./testing.ts";

let test: TestApp;
let app: TestApp["app"];
let owner: Session;
const session = () => test.session();
const invite = (name: string, options: object) => test.invite(name, options);
const newTask = (who: Session, projectId: string, body: object) => test.newTask(who, projectId, body);

let projectA: string;
let projectB: string;
let budi: Session;
let sari: Session;
let client: Session;
let people: Record<string, Person>;

beforeAll(async () => {
  test = await startTestApp();
  ({ app, owner } = test);
  projectA = await test.newProject("Website Klien");
  projectB = await test.newProject("Rahasia Internal");
  budi = await invite("Budi", { role: "member" });
  sari = await invite("Sari", { role: "member", allProjects: false, projectIds: [projectA] });
  client = await invite("Klien", { role: "client", projectIds: [projectA] });
  people = await test.people();
}, 60_000);

afterAll(() => test.close());

const board = (who: Session, id: string) => who.ok<Board>("GET", `/api/projects/${id}`);

describe("masuk", () => {
  it("penyiapan hanya bisa sekali", async () => {
    const again = await session().fails("POST", "/api/auth/setup", { workspaceName: "X", name: "X", email: "x@contoh.test", password: PASSWORD });
    expect(again[0]).toBe(409);
  });

  it("menolak tanpa login dan dari situs lain", async () => {
    expect((await session().send("GET", "/api/projects")).status).toBe(401);
    expect((await owner.send("POST", "/api/labels", { name: "x" }, { origin: "https://jahat.test" })).status).toBe(403);
  });

  it("undangan hanya bisa dipakai sekali", async () => {
    const { url } = await owner.ok<{ url: string }>("POST", "/api/invites", { role: "member", email: "sekali@contoh.test" });
    const path = `/api/invite/${url.split("/").at(-1)}`;
    expect((await session().fails("POST", path, { name: "Lain", email: "lain@contoh.test", password: PASSWORD }))[0]).toBe(400);
    await session().ok("POST", path, { name: "Sekali", email: "sekali@contoh.test", password: PASSWORD });
    expect((await session().fails("GET", path))[0]).toBe(404);
    const member = (await owner.ok<Member[]>("GET", "/api/members")).find((m) => m.name === "Sekali")!;
    await owner.ok("PATCH", `/api/members/${member.id}`, { active: false });
  });

  it("link undangan baru mematikan yang lama, dengan akses yang sama", async () => {
    const made = await owner.ok<{ url: string }>("POST", "/api/invites", { role: "member", email: "ulang@contoh.test", projectIds: [projectA] });
    const { id } = (await owner.ok<Invite[]>("GET", "/api/invites")).find((i) => i.email === "ulang@contoh.test")!;
    expect((await budi.fails("POST", `/api/invites/${id}/renew`))[0]).toBe(403);
    const fresh = await owner.ok<{ url: string }>("POST", `/api/invites/${id}/renew`);
    const path = (url: string) => `/api/invite/${url.split("/").at(-1)}`;
    expect((await session().fails("GET", path(made.url)))[0]).toBe(404);
    expect(await session().ok("GET", path(fresh.url))).toMatchObject({ email: "ulang@contoh.test" });
    const left = (await owner.ok<Invite[]>("GET", "/api/invites")).filter((i) => i.email === "ulang@contoh.test");
    expect(left.map((i) => i.role)).toEqual(["member"]);
    await owner.ok("DELETE", `/api/invites/${left[0]!.id}`);
    expect((await owner.fails("POST", `/api/invites/${left[0]!.id}/renew`))[0]).toBe(404);
  });

  it("mengunci setelah 8 kali salah", async () => {
    const wrong = { email: "budi@contoh.test", password: "salah-salah" };
    for (let i = 0; i < 8; i++) expect((await session().fails("POST", "/api/auth/login", wrong))[0]).toBe(401);
    expect((await session().fails("POST", "/api/auth/login", { ...wrong, password: PASSWORD }))[0]).toBe(429);
  });
});

describe("tugas", () => {
  it("memberi kode berurutan, bahkan saat dibuat bersamaan", async () => {
    await Promise.all(["satu", "dua", "tiga"].map((title) => newTask(budi, projectB, { title })));
    const codes = (await board(owner, projectB)).tasks.map((t) => t.code).sort();
    expect(codes).toEqual(["RI-1", "RI-2", "RI-3"]);
  });

  it("bisa punya beberapa penanggung jawab dan memberi tahu mereka", async () => {
    const id = await newTask(owner, projectA, { title: "Desain beranda", assigneeIds: [people.Budi!.id, people.Sari!.id] });
    expect((await owner.ok<TaskDetail>("GET", `/api/tasks/${id}`)).assigneeIds).toHaveLength(2);
    const inbox = await budi.ok<Notification[]>("GET", "/api/notifications");
    expect(inbox.some((n) => n.taskId === id)).toBe(true);
    await owner.ok("PATCH", `/api/tasks/${id}`, { assignees: { add: [people.Andi!.id], remove: [people.Sari!.id] } });
    const { activities } = await owner.ok<TaskDetail>("GET", `/api/tasks/${id}`);
    expect(activities.map((a) => a.text)).toContain(`menugaskan ${people.Andi!.name} dan melepas Sari`);
  });

  it("menghitung tugas utama yang lewat tenggat per proyek", async () => {
    const { id } = await owner.ok<{ id: string }>("POST", "/api/projects", { name: "Hitung telat" });
    const { columns } = await board(owner, id);
    const past = { dueDate: "2020-01-06" };
    const late = await newTask(owner, id, { title: "Telat", ...past });
    await newTask(owner, id, { title: "Selesai", ...past, columnId: columns.find((c) => c.isDone)!.id });
    await newTask(owner, id, { title: "Subtugas", ...past, parentId: late });
    await newTask(owner, id, { title: "Nanti", dueDate: "2099-12-20" });
    expect((await board(owner, id)).project).toMatchObject({ total: 3, done: 1, late: 1 });
  });

  it("menolak orang yang tidak punya akses jadi penanggung jawab", async () => {
    const res = await owner.fails("POST", `/api/projects/${projectB}/tasks`, { title: "x", assigneeIds: [people.Sari!.id] });
    expect(res[0]).toBe(400);
    expect((await owner.fails("POST", `/api/projects/${projectA}/tasks`, { title: "x", assigneeIds: [people.Klien!.id] }))[0]).toBe(400);
  });

  it("menyimpan urutan dan status selesai saat digeser", async () => {
    const a = await newTask(owner, projectA, { title: "A" });
    const b = await newTask(owner, projectA, { title: "B" });
    const done = (await board(owner, projectA)).columns.find((c) => c.isDone)!;
    await owner.ok("POST", `/api/tasks/${a}/move`, { columnId: done.id });
    await owner.ok("POST", `/api/tasks/${b}/move`, { columnId: done.id, beforeId: a });
    const inDone = (await board(owner, projectA)).tasks.filter((t) => t.columnId === done.id);
    expect(inDone.map((t) => t.title)).toEqual(["B", "A"]);
    expect(inDone.every((t) => t.done)).toBe(true);
  });

  it("yang diselesaikan lewat menu masuk ke atas kolom selesai", async () => {
    const { id } = await owner.ok<{ id: string }>("POST", "/api/projects", { name: "Selesai dulu" });
    const { columns } = await board(owner, id);
    const [open, done] = [columns.find((c) => !c.isDone)!, columns.find((c) => c.isDone)!];
    const ids = [await newTask(owner, id, { title: "Lama" }), await newTask(owner, id, { title: "Baru" })];
    for (const task of ids) await owner.ok("PATCH", `/api/tasks/${task}`, { columnId: done.id });
    const titles = async () => (await board(owner, id)).tasks.map((t) => t.title);
    expect(await titles()).toEqual(["Baru", "Lama"]);
    await newTask(owner, id, { title: "Ada" });
    await owner.ok("PATCH", `/api/tasks/${ids[1]}`, { columnId: open.id });
    expect((await board(owner, id)).tasks.filter((t) => t.columnId === open.id).map((t) => t.title)).toEqual(["Ada", "Baru"]);
  });

  it("urutan tetap benar walau digeser berkali-kali di tempat yang sama", async () => {
    const { id } = await owner.ok<{ id: string }>("POST", "/api/projects", { name: "Geser" });
    const [a, b, c] = [await newTask(owner, id, { title: "A" }), await newTask(owner, id, { title: "B" }), await newTask(owner, id, { title: "C" })];
    const { columnId } = (await board(owner, id)).tasks[0]!;
    let [x, y] = [b, c];
    for (let i = 0; i < 60; i++) {
      await owner.ok("POST", `/api/tasks/${y}/move`, { columnId, beforeId: x });
      [x, y] = [y, x];
    }
    const order = (await board(owner, id)).tasks.map((t) => t.id);
    expect(order).toEqual([a, x, y]);
  });

  it("menolak tenggat sebelum tanggal mulai", async () => {
    const id = await newTask(owner, projectA, { title: "Jadwal", startDate: "2026-12-20" });
    expect((await owner.fails("PATCH", `/api/tasks/${id}`, { dueDate: "2026-12-19" }))[0]).toBe(400);
  });

  it("kolom yang masih berisi tidak bisa dihapus", async () => {
    const used = (await board(owner, projectA)).tasks[0]!.columnId;
    expect((await owner.fails("DELETE", `/api/columns/${used}`))[0]).toBe(409);
  });
});

describe("akses", () => {
  it("anggota terbatas hanya melihat proyeknya", async () => {
    expect((await sari.ok<Project[]>("GET", "/api/projects")).map((p) => p.id)).toEqual([projectA]);
    expect((await sari.fails("GET", `/api/projects/${projectB}`))[0]).toBe(404);
    const secret = (await board(owner, projectB)).tasks[0]!;
    expect((await sari.fails("GET", `/api/tasks/${secret.id}`))[0]).toBe(404);
    expect((await sari.ok<{ tasks: unknown[] }>("GET", "/api/search?q=satu")).tasks).toEqual([]);
  });

  it("klien hanya bisa membaca, dan tidak melihat obrolan internal", async () => {
    const id = await newTask(owner, projectA, { title: "Untuk klien" });
    await budi.ok("POST", `/api/tasks/${id}/comments`, { body: "klien ini rewel" });
    await budi.ok("POST", `/api/tasks/${id}/comments`, { body: "Sudah kami kirim", visibleToClient: true });
    const seen = await client.ok<TaskDetail>("GET", `/api/tasks/${id}`);
    expect(seen.comments.map((c) => c.body)).toEqual(["Sudah kami kirim"]);
    expect(seen.commentCount).toBe(1);
    expect(seen.activities).toEqual([]);
    expect((await client.ok<Notification[]>("GET", "/api/notifications")).length).toBe(0);

    await client.ok("POST", `/api/tasks/${id}/comments`, { body: "Terima kasih" });
    expect((await client.fails("PATCH", `/api/tasks/${id}`, { title: "ubah" }))[0]).toBe(403);
    expect((await client.fails("POST", `/api/tasks/${id}/move`, { columnId: null }))[0]).toBe(403);
    expect((await client.fails("POST", `/api/projects/${projectA}/tasks`, { title: "x" }))[0]).toBe(403);
    for (const path of ["/api/members", "/api/settings", "/api/attendance/today", "/api/leaves", "/api/my-tasks", "/api/holidays"])
      expect([path, (await client.fails("GET", path))[0]]).toEqual([path, 403]);
    expect((await client.fails("POST", "/api/tokens", { name: "x" }))[0]).toBe(403);
  });

  it("anggota biasa tidak bisa memakai menu admin", async () => {
    for (const path of ["/api/invites", "/api/attendance/team", "/api/attendance/recap?month=2026-12", `/api/attendance/month?month=2026-12&userId=${people.Sari!.id}`])
      expect([path, (await budi.fails("GET", path))[0]]).toEqual([path, 403]);
    expect((await budi.fails("PATCH", `/api/members/${people.Budi!.id}`, { role: "admin" }))[0]).toBe(403);
    expect((await budi.fails("PATCH", "/api/settings", { workStart: "10:00" }))[0]).toBe(403);
    expect((await budi.fails("PATCH", `/api/projects/${projectA}`, { isPublic: true }))[0]).toBe(403);
  });

  it("link klien hanya memuat jadwal dan mati saat dimatikan", async () => {
    await newTask(owner, projectA, { title: "Ide mentah", columnId: null });
    await owner.ok("PATCH", `/api/projects/${projectA}`, { isPublic: true });
    const { publicToken } = (await board(owner, projectA)).project;
    const res = await session().send("GET", `/api/public/${publicToken}`);
    const raw = await res.text();
    const data = JSON.parse(raw) as PublicTimeline;
    expect(data.tasks.some((t) => t.title === "Untuk klien")).toBe(true);
    for (const hidden of ["Ide mentah", "rewel", "Budi", "contoh.test"]) expect(raw).not.toContain(hidden);
    expect((await board(budi, projectA)).project.publicToken).toBeNull();

    await owner.ok("PATCH", `/api/projects/${projectA}`, { isPublic: false });
    expect((await session().fails("GET", `/api/public/${publicToken}`))[0]).toBe(404);
  });
});

describe("absensi", () => {
  it("mencatat masuk sekali saja, walau tombol ditekan dua kali bersamaan", async () => {
    const res = await Promise.all([budi.send("POST", "/api/attendance/in", {}), budi.send("POST", "/api/attendance/in", {})]);
    expect(res.map((r) => r.status).sort()).toEqual([200, 409]);
    const today = await budi.ok<AttendanceToday>("GET", "/api/attendance/today");
    expect(today).toMatchObject({ date: "2026-12-21", status: "hadir", record: { lateMinutes: 0 } });
  });

  it("menandai terlambat dan menghitung jam kerja", async () => {
    test.clock = new Date("2026-12-21T02:30:00Z");
    expect(await sari.ok<Attendance>("POST", "/api/attendance/in", { mode: "wfh" })).toMatchObject({ lateMinutes: 30, mode: "wfh" });
    test.clock = new Date("2026-12-21T10:30:00Z");
    expect(await sari.ok<Attendance>("POST", "/api/attendance/out", {})).toMatchObject({ workedMinutes: 480 });
    expect((await sari.fails("POST", "/api/attendance/out", {}))[0]).toBe(409);
    const team = await owner.ok<TeamDay>("GET", "/api/attendance/team");
    expect(Object.fromEntries(team.rows.map((r) => [r.person.name, r.status]))).toEqual({ Andi: "belum", Budi: "hadir", Sari: "terlambat" });
  });

  it("bisa pulang lewat tengah malam, tapi lupa absen kemarin tidak menghalangi hari ini", async () => {
    test.clock = new Date("2026-12-21T17:30:00Z"); // 00:30 WIB besoknya
    expect(await budi.ok<Attendance>("POST", "/api/attendance/out", {})).toMatchObject({ date: "2026-12-21" });
    test.clock = new Date("2026-12-22T01:50:00Z");
    await sari.ok("POST", "/api/attendance/in", {}); // lalu lupa absen pulang
    test.clock = new Date("2026-12-23T01:50:00Z");
    expect(await sari.ok<Attendance>("POST", "/api/attendance/in", {})).toMatchObject({ date: "2026-12-23" });
    const month = await sari.ok<AttendanceMonth>("GET", "/api/attendance/month?month=2026-12");
    expect(month.recap).toMatchObject({ hadir: 3, terlambat: 1, noCheckout: 1, alpa: 0 });
  });

  it("memeriksa jarak dari kantor hanya untuk mode kantor", async () => {
    await owner.ok("PATCH", "/api/settings", { officeLat: -6.2, officeLng: 106.8, officeRadiusM: 100 });
    expect((await budi.fails("POST", "/api/attendance/in", {}))[1]).toContain("Lokasi belum terbaca");
    // ±1,1 km, mengaku ketelitian GPS-nya 5 km
    const far = await budi.fails("POST", "/api/attendance/in", { lat: -6.21, lng: 106.8, accuracyM: 5000 });
    expect(far[1]).toContain("dari kantor");
    expect(await budi.ok<Attendance>("POST", "/api/attendance/in", { lat: -6.2004, lng: 106.8 })).toMatchObject({ distanceM: 44 });
    await owner.ok("PATCH", "/api/settings", { officeLat: null, officeLng: null });
  });

  it("tempat kerja tim yang seragam menentukan sendiri, apa pun yang dikirim", async () => {
    test.clock = new Date("2026-12-24T01:50:00Z");
    expect((await budi.fails("PATCH", "/api/settings", { workPlace: "wfh" }))[0]).toBe(403);
    // Titik kantor yang masih tersimpan tidak menghalangi tim yang sudah remote.
    await owner.ok("PATCH", "/api/settings", { workPlace: "wfh", officeLat: -6.2, officeLng: 106.8 });
    expect(await sari.ok<Attendance>("POST", "/api/attendance/in", { mode: "kantor" })).toMatchObject({ mode: "wfh" });
    await owner.ok("PATCH", "/api/settings", { workPlace: "kantor" });
    const far = await owner.fails("POST", "/api/attendance/in", { mode: "wfh", lat: -6.3, lng: 106.8 });
    expect(far[1]).toContain("Absen hanya bisa dilakukan di kantor");
    await owner.ok("PATCH", "/api/settings", { workPlace: "campuran", officeLat: null, officeLng: null });
  });

  it("izin perlu disetujui admin lalu masuk hitungan", async () => {
    const body = { leaveTypeId: "cuti", startDate: "2026-12-24", endDate: "2026-12-25", reason: "Pulang kampung" };
    const leave = await budi.ok<Leave>("POST", "/api/leaves", body);
    expect(leave.status).toBe("pending");
    expect((await budi.fails("POST", "/api/leaves", { ...body, leaveTypeId: "izin" }))[0]).toBe(409);
    expect((await budi.fails("POST", `/api/leaves/${leave.id}/decide`, { approve: true }))[0]).toBe(403);
    await owner.ok("POST", `/api/leaves/${leave.id}/decide`, { approve: true });
    expect((await owner.fails("POST", `/api/leaves/${leave.id}/decide`, { approve: false }))[0]).toBe(409);
    test.clock = new Date("2026-12-28T02:00:00Z");
    expect((await budi.ok<AttendanceMonth>("GET", "/api/attendance/month?month=2026-12")).recap).toMatchObject({ cuti: 2, alpa: 1 });
  });

  it("perbaikan admin tersimpan dengan alasan, dan ganti jam kerja tidak mengubah riwayat", async () => {
    const fix = { userId: people.Budi!.id, date: "2026-12-22", checkIn: "09:20", checkOut: "17:00", mode: "kantor", note: "HP mati" };
    expect((await budi.fails("PUT", "/api/attendance", fix))[0]).toBe(403);
    expect(await owner.ok<Attendance>("PUT", "/api/attendance", fix)).toMatchObject({ corrected: true, lateMinutes: 20, workedMinutes: 460 });
    await owner.ok("PATCH", "/api/settings", { workStart: "10:00", workEnd: "18:00" });
    const { recap } = await budi.ok<AttendanceMonth>("GET", "/api/attendance/month?month=2026-12");
    expect(recap).toMatchObject({ terlambat: 1, lateMinutes: 20 });
  });

  it("CSV aman dibuka di Excel", async () => {
    await budi.ok("PATCH", "/api/me", { name: '=HYPERLINK("x")' });
    const csv = await (await owner.send("GET", "/api/attendance/recap.csv?month=2026-12")).text();
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
    await budi.ok("PATCH", "/api/me", { name: "Budi" });
  });
});

describe("mencabut akses", () => {
  it("admin bisa membuatkan kata sandi baru, tapi tidak untuk pemilik", async () => {
    const admin = await invite("Adminreset", { role: "admin" });
    const lupa = await invite("Lupa", { role: "member" });
    const members = await admin.ok<Member[]>("GET", "/api/members");
    const idOf = (name: string) => members.find((m) => m.name === name)!.id;
    const ownerId = members.find((m) => m.role === "owner")!.id;
    expect((await admin.fails("POST", `/api/members/${ownerId}/reset-password`))[0]).toBe(403);
    expect((await lupa.fails("POST", `/api/members/${idOf("Adminreset")}/reset-password`))[0]).toBe(403);
    const { password } = await admin.ok<{ password: string }>("POST", `/api/members/${idOf("Lupa")}/reset-password`);
    expect((await lupa.fails("GET", "/api/projects"))[0]).toBe(401);
    const email = "lupa@contoh.test";
    expect((await session().fails("POST", "/api/auth/login", { email, password: PASSWORD }))[0]).toBe(401);
    await session().ok("POST", "/api/auth/login", { email, password });
  });
  it("melepas tugas dan mengeluarkan dari semua perangkat", async () => {
    const id = await newTask(owner, projectA, { title: "Dilepas", assigneeIds: [people.Sari!.id] });
    await owner.ok("PATCH", `/api/members/${people.Sari!.id}`, { active: false });
    expect((await owner.ok<TaskDetail>("GET", `/api/tasks/${id}`)).assigneeIds).toEqual([]);
    expect((await sari.send("GET", "/api/projects")).status).toBe(401);
  });
});

describe("MCP", () => {
  async function call(token: string, name: string, args: object = {}) {
    const res = await app.request("/mcp", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
    });
    if (!res.ok) return { status: res.status, text: "", isError: true };
    const { result, error } = (await res.json()) as { result?: { content: { text: string }[]; isError?: boolean }; error?: { message: string } };
    return { status: 200, text: result?.content[0]?.text ?? error?.message ?? "", isError: Boolean(result?.isError ?? error) };
  }

  it("mengikuti hak akses pemilik kunci", async () => {
    const { token } = await budi.ok<{ token: string }>("POST", "/api/tokens", { name: "Claude" });
    expect((await call("karsa_salah", "whoami")).status).toBe(401);
    expect(JSON.parse((await call(token, "whoami")).text)).toMatchObject({ name: "Budi", role: "member" });
    const made = await call(token, "create_task", { projectId: projectA, title: "Dari Claude", dueDate: "2026-12-30" });
    const { id } = JSON.parse(made.text) as { id: string };
    expect((await owner.ok<TaskDetail>("GET", `/api/tasks/${id}`)).title).toBe("Dari Claude");
    expect((await call(token, "attendance_team_recap", { month: "2026-12" })).isError).toBe(true);
    expect((await call(token, "attendance_month", { month: "2026-12", userId: people.Andi!.id })).isError).toBe(true);
  });
});
