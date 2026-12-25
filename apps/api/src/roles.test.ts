import {
  PERMISSIONS,
  withNeededPermissions,
  type ApiToken,
  type AppState,
  type Board,
  type Invite,
  type Label,
  type Leave,
  type Member,
  type Notification,
  type Permission,
  type Person,
  type Project,
  type Role,
  type Settings,
  type TaskDetail,
  type TimeReport,
} from "@karsa/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "./app.ts";
import { openDb } from "./db.ts";
import { PASSWORD, startTestApp, type Session, type TestApp } from "./testing.ts";

let test: TestApp;
let owner: Session;
let projectA: string;
let projectB: string;
/** Anggota biasa yang jadi sasaran percobaan. */
let budi: Session;
let budiId: string;

const idOf = async (who: Session) => (await who.ok<AppState>("GET", "/api/state")).me!.id;
const roleOf = async (id: string) => (await owner.ok<Role[]>("GET", "/api/roles")).find((r) => r.id === id);
const memberOf = async (id: string, who = owner) => (await who.ok<Member[]>("GET", "/api/members")).find((m) => m.id === id)!;
const newRole = async (name: string, permissions: Permission[], external = false) =>
  (await owner.ok<{ id: string }>("POST", "/api/roles", { name, permissions, external })).id;
const status = async (res: Promise<[number, string]>) => (await res)[0];
const invitePath = ({ url }: { url: string }) => `/api/invite/${url.split("/").at(-1)}`;
const signUp = (name: string) => ({ name, email: `${name}@contoh.test`.toLowerCase(), password: PASSWORD });

/** Undangan yang dibuat orang tertentu, bukan pemilik. */
async function inviteBy(who: Session, input: object): Promise<string> {
  return invitePath(await who.ok<{ url: string }>("POST", "/api/invites", input));
}

beforeAll(async () => {
  test = await startTestApp();
  ({ owner } = test);
  projectA = await test.newProject("Website Klien");
  projectB = await test.newProject("Rahasia Internal");
  budi = await test.invite("Budi", { role: "member" });
  budiId = await idOf(budi);
}, 60_000);

afterAll(() => test.close());

describe("mengelola peran", () => {
  it("bisa dibuat, dibaca, diubah, dan dihapus", async () => {
    const id = await newRole("Keuangan", ["comments.write", "comments.write", "time.team"]);
    expect(await roleOf(id)).toEqual({
      id,
      name: "Keuangan",
      external: false,
      permissions: ["comments.write", "time.team"],
      system: false,
      memberCount: 0,
      assignable: true,
    });
    await owner.ok("PATCH", `/api/roles/${id}`, { name: "Kasir" });
    expect(await roleOf(id)).toMatchObject({ name: "Kasir", permissions: ["comments.write", "time.team"] });
    await owner.ok("PATCH", `/api/roles/${id}`, { permissions: [] });
    expect(await roleOf(id)).toMatchObject({ name: "Kasir", permissions: [] });
    await owner.ok("DELETE", `/api/roles/${id}`);
    expect(await roleOf(id)).toBeUndefined();
    expect(await status(owner.fails("PATCH", `/api/roles/${id}`, { name: "X" }))).toBe(404);
    expect(await status(owner.fails("DELETE", `/api/roles/${id}`))).toBe(404);
  });

  it("menolak nama kembar, juga yang dikirim bersamaan", async () => {
    const id = await newRole("Gudang", []);
    expect(await status(owner.fails("POST", "/api/roles", { name: " gudang " }))).toBe(409);
    expect(await status(owner.fails("POST", "/api/roles", { name: "ADMIN" }))).toBe(409);
    expect(await status(owner.fails("PATCH", `/api/roles/${id}`, { name: "Anggota" }))).toBe(409);
    await owner.ok("PATCH", `/api/roles/${id}`, { name: "GUDANG" });
    const both = await Promise.all([1, 2].map(() => owner.send("POST", "/api/roles", { name: "Kembar" })));
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
  });

  it("menolak nama kosong dan hak yang tidak dikenal", async () => {
    expect(await status(owner.fails("POST", "/api/roles", { name: "  " }))).toBe(400);
    expect(await status(owner.fails("POST", "/api/roles", { name: "Aneh", permissions: ["semua"] }))).toBe(400);
  });

  it("dua perubahan bersamaan pada hal yang berbeda sama-sama tersimpan", async () => {
    const id = await newRole("Berdua", []);
    await Promise.all([
      owner.ok("PATCH", `/api/roles/${id}`, { name: "Berdua lagi" }),
      owner.ok("PATCH", `/api/roles/${id}`, { permissions: ["time.team"] }),
    ]);
    expect(await roleOf(id)).toMatchObject({ name: "Berdua lagi", permissions: ["time.team"] });
  });

  it("menyalakan hak yang dibutuhkan hak lain", async () => {
    const id = await newRole("Perbaikan", ["attendance.edit", "tasks.delete"]);
    expect((await roleOf(id))!.permissions).toEqual(["tasks.edit", "tasks.delete", "attendance.view", "attendance.edit"]);
  });

  it("peran bawaan bisa diubah tapi tidak bisa dihapus, dan peran pemilik tidak bisa diapa-apakan", async () => {
    const { permissions } = (await roleOf("client"))!;
    await owner.ok("PATCH", "/api/roles/client", { name: "Pelanggan", permissions: [] });
    expect(await roleOf("client")).toMatchObject({ name: "Pelanggan", permissions: [], system: true });
    await owner.ok("PATCH", "/api/roles/client", { name: "Klien", permissions });
    for (const id of ["admin", "member", "client"]) expect(await status(owner.fails("DELETE", `/api/roles/${id}`))).toBe(409);
    expect(await status(owner.fails("PATCH", "/api/roles/owner", { permissions: [] }))).toBe(403);
    expect(await status(owner.fails("DELETE", "/api/roles/owner"))).toBe(403);
    expect((await roleOf("owner"))!.permissions).toEqual([...PERMISSIONS]);
  });

  it("tidak bisa dihapus selama masih dipakai, dan undangannya ikut hangus saat dihapus", async () => {
    const id = await newRole("Magang", []);
    const magang = await idOf(await test.invite("Magang", { role: id }));
    expect((await roleOf(id))!.memberCount).toBe(1);
    await owner.ok("PATCH", `/api/members/${magang}`, { active: false });
    expect(await owner.fails("DELETE", `/api/roles/${id}`)).toEqual([409, expect.stringContaining("Masih dipakai 1 orang")]);

    const link = await inviteBy(owner, { role: id });
    await owner.ok("PATCH", `/api/members/${magang}`, { role: "member" });
    await owner.ok("DELETE", `/api/roles/${id}`);
    expect(await status(test.session().fails("POST", link, signUp("Telat")))).toBe(404);
    expect(await status(owner.fails("POST", "/api/invites", { role: id }))).toBe(400);
  });

  it("peran orang luar hanya bisa diberi hak berkomentar", async () => {
    expect(await status(owner.fails("POST", "/api/roles", { name: "Mitra", external: true, permissions: ["tasks.edit"] }))).toBe(400);
    const id = await newRole("Mitra", ["comments.write"], true);
    expect(await status(owner.fails("PATCH", `/api/roles/${id}`, { permissions: ["attendance.view"] }))).toBe(400);
    // Jenisnya tidak bisa diganti setelah dibuat.
    await owner.ok("PATCH", `/api/roles/${id}`, { external: false, permissions: ["comments.write"] });
    expect(await roleOf(id)).toMatchObject({ external: true, permissions: ["comments.write"] });
    expect(await status(owner.fails("POST", "/api/invites", { role: id }))).toBe(400);
  });
});

describe("satu hak membuka tepat satu hal", () => {
  /** true kalau berhasil; penolakan harus berupa 403 atau 404, bukan kesalahan lain. */
  async function passes(res: Promise<Response>): Promise<boolean> {
    const { status } = await res;
    if (status === 200) return true;
    expect([403, 404]).toContain(status);
    return false;
  }
  let task: string;
  let count = 0;
  const unique = () => `Coba ${++count}`;

  const probes: Record<Permission, (who: Session) => Promise<boolean>> = {
    "projects.all": (who) => passes(who.send("GET", `/api/projects/${projectB}`)),
    "projects.create": (who) => passes(who.send("POST", "/api/projects", { name: unique() })),
    "projects.manage": (who) => passes(who.send("PATCH", `/api/projects/${projectA}`, { isPublic: true })),
    "tasks.edit": (who) => passes(who.send("PATCH", `/api/tasks/${task}`, { title: unique() })),
    "tasks.delete": async (who) => passes(who.send("DELETE", `/api/tasks/${await test.newTask(owner, projectA, { title: unique() })}`)),
    "comments.write": (who) => passes(who.send("POST", `/api/tasks/${task}/comments`, { body: "Halo" })),
    "comments.moderate": async (who) => {
      const { id } = await owner.ok<{ id: string }>("POST", `/api/tasks/${task}/comments`, { body: "Punya pemilik" });
      return passes(who.send("DELETE", `/api/comments/${id}`));
    },
    "time.team": async (who) =>
      (await who.ok<TimeReport>("GET", "/api/time/report?from=2026-12-01&to=2026-12-31")).entries.some((e) => e.userId === budiId),
    "attendance.view": (who) => passes(who.send("GET", "/api/attendance/team")),
    "attendance.edit": (who) =>
      passes(
        who.send("PUT", "/api/attendance", {
          userId: budiId,
          date: "2026-12-18",
          checkIn: "09:00",
          checkOut: "17:00",
          mode: "kantor",
          note: "Lupa absen",
        }),
      ),
    "leaves.decide": async (who) => (await who.ok<Leave[]>("GET", "/api/leaves")).some((l) => l.userId === budiId),
    "attendance.settings": (who) => passes(who.send("PATCH", "/api/settings", { workStart: "09:00" })),
    "members.manage": (who) => passes(who.send("GET", "/api/invites")),
    "roles.manage": (who) => passes(who.send("POST", "/api/roles", { name: unique() })),
    "workspace.manage": (who) => passes(who.send("PATCH", "/api/settings", { remindDue: true })),
  };

  beforeAll(async () => {
    task = await test.newTask(owner, projectA, { title: "Tugas bersama" });
    await budi.ok("POST", "/api/time", { taskId: task, date: "2026-12-18", minutes: 30 });
    await budi.ok("POST", "/api/leaves", { leaveTypeId: "izin", startDate: "2026-12-28", endDate: "2026-12-28", reason: "Keluarga" });
  });

  it.each(PERMISSIONS)("%s", async (permission) => {
    const role = await newRole(`Hanya ${permission}`, [permission]);
    const who = await test.invite(`hanya-${permission}`, { role, allProjects: false, projectIds: [projectA] });
    const opened: Permission[] = [];
    for (const p of PERMISSIONS) if (await probes[p](who)) opened.push(p);
    expect(opened).toEqual(withNeededPermissions([permission]));
  });

  it("tanpa hak apa pun tetap bisa melihat proyeknya dan absen sendiri, tapi tidak lebih", async () => {
    const who = await test.invite("Kosong", { role: await newRole("Kosong", []), allProjects: false, projectIds: [projectA] });
    for (const p of PERMISSIONS) expect([p, await probes[p](who)]).toEqual([p, false]);
    expect((await who.ok<Project[]>("GET", "/api/projects")).map((p) => p.id)).toEqual([projectA]);
    await who.ok("POST", "/api/attendance/in", { mode: "wfh" });
    // Tetap boleh menghapus komentarnya sendiri hanya kalau dulu boleh menulis; membuat label butuh hak tugas.
    expect(await status(who.fails("POST", "/api/labels", { name: "x" }))).toBe(403);
  });

  it("orang luar tidak mendapat apa pun selain komentar", async () => {
    const klien = await test.invite("Klien", { role: "client", projectIds: [projectA] });
    for (const p of ["projects.all", "projects.create", "projects.manage", "tasks.edit", "tasks.delete", "comments.moderate",
      "attendance.view", "attendance.edit", "attendance.settings", "members.manage", "roles.manage", "workspace.manage"] as const)
      expect([p, await probes[p](klien)]).toEqual([p, false]);
    expect(await probes["comments.write"](klien)).toBe(true);
    // Kiriman kosong dulu dijawab dengan seluruh pengaturan tim.
    for (const [method, path] of [["PATCH", "/api/settings"], ["GET", "/api/settings"], ["GET", "/api/roles"], ["GET", "/api/members"], ["GET", "/api/leaves"], ["GET", "/api/time/report?from=2026-12-01&to=2026-12-31"]] as const)
      expect([path, await status(klien.fails(method, path, method === "GET" ? undefined : {}))]).toEqual([path, 403]);

    const people = await klien.ok<Person[]>("GET", "/api/people");
    expect(people.find((p) => p.id === budiId)).toMatchObject({ name: "Budi", role: "", roleName: "" });
    const [seen, hidden] = [
      await owner.ok<Label>("POST", "/api/labels", { name: "Untuk klien" }),
      await owner.ok<Label>("POST", "/api/labels", { name: "Klien rewel" }),
    ];
    const labeled = await test.newTask(owner, projectA, { title: "Berlabel", labelIds: [seen.id] });
    await test.newTask(owner, projectB, { title: "Internal", labelIds: [hidden.id] });
    expect((await klien.ok<Label[]>("GET", "/api/labels")).map((l) => l.name)).toEqual(["Untuk klien"]);

    await owner.ok("POST", `/api/tasks/${labeled}/links`, { type: "blocks", taskId: task });
    expect((await owner.ok<Board>("GET", `/api/projects/${projectA}`)).links).toEqual([{ from: labeled, to: task }]);
    expect((await klien.ok<Board>("GET", `/api/projects/${projectA}`)).links).toEqual([]);
  });

  it("pengaturan jam kerja dan pengaturan tim terpisah, dan tidak tersimpan setengah-setengah", async () => {
    const jam = await test.invite("Jam", { role: (await owner.ok<Role[]>("GET", "/api/roles")).find((r) => r.name === "Hanya attendance.settings")!.id });
    const tim = await test.invite("Tim", { role: (await owner.ok<Role[]>("GET", "/api/roles")).find((r) => r.name === "Hanya workspace.manage")!.id });
    const before = await owner.ok<Settings>("GET", "/api/settings");
    const mixed = { workspaceName: "Dibajak", workStart: "05:00" };
    for (const who of [jam, tim]) expect(await status(who.fails("PATCH", "/api/settings", mixed))).toBe(403);
    expect(await status(jam.fails("PATCH", "/api/settings", { remindAttendance: false }))).toBe(403);
    expect(await status(tim.fails("PATCH", "/api/settings", { officeLat: -6.2, officeLng: 106.8 }))).toBe(403);
    expect(await owner.ok<Settings>("GET", "/api/settings")).toEqual(before);
    // Pengaturan label ada di halaman tim, jadi yang mengurusnya juga boleh menambah.
    const { id } = await tim.ok<Label>("POST", "/api/labels", { name: "Dari pengaturan" });
    await tim.ok("DELETE", `/api/labels/${id}`);
  });
});

describe("tidak ada yang bisa menaikkan aksesnya", () => {
  /** Boleh mengatur orang dan peran, tapi tidak punya hak absensi. */
  let leadRole: string;
  let lead: Session;
  let leadId: string;
  let peerId: string;
  let adminId: string;
  let ownerId: string;

  beforeAll(async () => {
    leadRole = await newRole("Kepala", ["projects.create", "tasks.edit", "comments.write", "members.manage", "roles.manage"]);
    lead = await test.invite("Kepala", { role: leadRole });
    leadId = await idOf(lead);
    peerId = await idOf(await test.invite("Setara", { role: leadRole }));
    adminId = await idOf(await test.invite("Adminku", { role: "admin" }));
    ownerId = await idOf(owner);
  });

  it("lewat peran baru atau peran yang diubah", async () => {
    const own = (await roleOf(leadRole))!.permissions;
    expect(await status(lead.fails("POST", "/api/roles", { name: "Curang", permissions: ["attendance.view"] }))).toBe(403);
    expect(await status(lead.fails("POST", "/api/roles", { name: "Curang", permissions: own }))).toBe(403);
    const { id } = await lead.ok<{ id: string }>("POST", "/api/roles", { name: "Bawahan", permissions: ["tasks.edit"] });
    expect(await status(lead.fails("PATCH", `/api/roles/${id}`, { permissions: ["tasks.edit", "time.team"] }))).toBe(403);
    // Setara juga tidak: itu sama saja memberi peran yang tidak boleh dia berikan.
    expect(await status(lead.fails("PATCH", `/api/roles/${id}`, { permissions: own }))).toBe(403);
    await lead.ok("PATCH", `/api/roles/${id}`, { permissions: ["tasks.edit", "comments.write"] });

    for (const other of [leadRole, "admin", "owner"]) {
      expect([other, await status(lead.fails("PATCH", `/api/roles/${other}`, { name: "Dibajak" }))]).toEqual([other, 403]);
      expect([other, await status(lead.fails("DELETE", `/api/roles/${other}`))]).toEqual([other, 403]);
    }
    expect((await roleOf(leadRole))!.permissions).toEqual(own);
    const seen = await lead.ok<Role[]>("GET", "/api/roles");
    expect(seen.find((r) => r.id === leadRole)!.assignable).toBe(false);
    expect(seen.find((r) => r.id === "admin")!.assignable).toBe(false);
    expect(seen.find((r) => r.id === id)!.assignable).toBe(true);
    await lead.ok("DELETE", `/api/roles/${id}`);
  });

  it("lewat undangan", async () => {
    for (const role of ["owner", "admin", leadRole])
      expect([role, await status(lead.fails("POST", "/api/invites", { role }))]).toEqual([role, 403]);
    expect(await status(lead.fails("POST", "/api/invites", { role: "tidak-ada" }))).toBe(400);
    expect(await status(budi.fails("POST", "/api/invites", { role: "client", projectIds: [projectA] }))).toBe(403);
    await lead.ok("POST", "/api/invites", { role: "member" });
  });

  it("lewat pengaturan anggota atau kata sandi baru", async () => {
    for (const role of ["owner", "admin", leadRole])
      expect([role, await status(lead.fails("PATCH", `/api/members/${budiId}`, { role }))]).toEqual([role, 403]);
    for (const id of [ownerId, adminId, peerId, leadId]) {
      expect(await status(lead.fails("PATCH", `/api/members/${id}`, { role: "member" }))).toBe(403);
      expect(await status(lead.fails("PATCH", `/api/members/${id}`, { active: false }))).toBe(403);
      expect(await status(lead.fails("PATCH", `/api/members/${id}`, { projectIds: [] }))).toBe(403);
      expect(await status(lead.fails("POST", `/api/members/${id}/reset-password`))).toBe(403);
      expect((await memberOf(id, lead)).manageable).toBe(false);
    }
    expect(await status(owner.fails("PATCH", `/api/members/${ownerId}`, { active: false }))).toBe(403);
    expect(await status(lead.fails("POST", "/api/members/tidak-ada/reset-password"))).toBe(404);
    expect((await memberOf(budiId, lead)).manageable).toBe(true);
  });

  it("turun jabatan mencabut kemampuannya saat itu juga", async () => {
    await owner.ok("PATCH", `/api/members/${peerId}`, { role: "member" });
    await lead.ok("PATCH", `/api/members/${peerId}`, { active: false });
    await owner.ok("PATCH", `/api/members/${peerId}`, { active: true, role: leadRole });
    expect(await status(lead.fails("PATCH", `/api/members/${peerId}`, { active: false }))).toBe(403);
  });

  it("kenaikan dari pemilik tidak tertimpa perubahan orang lain di saat yang sama", async () => {
    const id = await idOf(await test.invite("Balapan", { role: "member" }));
    await Promise.all([
      lead.send("PATCH", `/api/members/${id}`, { projectIds: [projectA], allProjects: false }),
      owner.ok("PATCH", `/api/members/${id}`, { role: "admin" }),
      lead.send("PATCH", `/api/members/${id}`, { tracked: false }),
    ]);
    expect(await memberOf(id)).toMatchObject({ role: "admin", tracked: false });
  });

  it("undangan tidak pernah memberi lebih dari yang masih bisa diberikan pembuatnya", async () => {
    const role = await newRole("Berubah", ["tasks.edit"]);
    const fromLead = await inviteBy(lead, { role, email: "lewat-kepala@contoh.test" });
    const fromOwner = await inviteBy(owner, { role, email: "lewat-pemilik@contoh.test" });
    const open = async () => (await lead.ok<Invite[]>("GET", "/api/invites")).filter((i) => i.role === role).map((i) => i.email);
    expect(await open()).toEqual(["lewat-kepala@contoh.test", "lewat-pemilik@contoh.test"]);

    await owner.ok("PATCH", `/api/roles/${role}`, { permissions: ["tasks.edit", "attendance.view"] });
    expect(await open()).toEqual(["lewat-pemilik@contoh.test"]);
    expect(await status(test.session().fails("GET", fromLead))).toBe(404);
    expect(await status(test.session().fails("POST", fromLead, signUp("lewat-kepala")))).toBe(404);
    await test.session().ok("POST", fromOwner, signUp("lewat-pemilik"));

    await owner.ok("PATCH", `/api/roles/${role}`, { permissions: ["tasks.edit"] });
    await test.session().ok("POST", fromLead, signUp("lewat-kepala"));
  });

  it("undangan ikut mati saat pembuatnya diturunkan atau dinonaktifkan", async () => {
    const maker = await test.invite("Pengundang", { role: leadRole });
    const id = await idOf(maker);
    const link = await inviteBy(maker, { role: "member" });
    await test.session().ok("GET", link);
    await owner.ok("PATCH", `/api/members/${id}`, { role: "member" });
    expect(await status(test.session().fails("POST", link, signUp("Terlambat")))).toBe(404);
    await owner.ok("PATCH", `/api/members/${id}`, { role: leadRole });
    await test.session().ok("GET", link);
    await owner.ok("PATCH", `/api/members/${id}`, { active: false });
    await owner.ok("PATCH", `/api/members/${id}`, { active: true });
    expect(await status(test.session().fails("GET", link))).toBe(404);
  });

  it("undangan untuk peran yang lebih tinggi tidak bisa dibatalkan bawahannya", async () => {
    await owner.ok("POST", "/api/invites", { role: "admin", email: "calon-admin@contoh.test" });
    const { id } = (await lead.ok<Invite[]>("GET", "/api/invites")).find((i) => i.email === "calon-admin@contoh.test")!;
    expect(await status(lead.fails("DELETE", `/api/invites/${id}`))).toBe(403);
    await owner.ok("DELETE", `/api/invites/${id}`);
    expect(await status(owner.fails("DELETE", `/api/invites/${id}`))).toBe(404);
  });

  it("pengelola yang proyeknya terbatas tidak bisa membuka proyek lain lewat orang lain", async () => {
    const limited = await test.invite("Terbatas", { role: leadRole, allProjects: false, projectIds: [projectA] });
    expect(await status(limited.fails("POST", "/api/invites", { role: "member" }))).toBe(403);
    const link = await inviteBy(limited, { role: "member", allProjects: false, projectIds: [projectA, projectB] });
    const newcomer = test.session();
    await newcomer.ok("POST", link, signUp("Titipan"));
    expect((await newcomer.ok<Project[]>("GET", "/api/projects")).map((p) => p.id)).toEqual([projectA]);

    const titipan = await idOf(newcomer);
    expect(await status(limited.fails("PATCH", `/api/members/${titipan}`, { allProjects: true }))).toBe(403);
    await limited.ok("PATCH", `/api/members/${titipan}`, { projectIds: [projectA, projectB] });
    expect((await memberOf(titipan)).projectIds).toEqual([projectA]);

    // Kata sandi baru untuk orang yang proyeknya lebih luas sama saja dengan membuka proyek itu.
    expect(await status(limited.fails("POST", `/api/members/${budiId}/reset-password`))).toBe(403);
    await owner.ok("PATCH", `/api/members/${titipan}`, { projectIds: [projectA, projectB] });
    expect(await status(limited.fails("POST", `/api/members/${titipan}/reset-password`))).toBe(403);
    expect(await memberOf(titipan, limited)).toMatchObject({ manageable: false, projectIds: [projectA] });
  });
});

describe("perubahan langsung terasa", () => {
  async function mcp(token: string, name: string, args: object = {}) {
    const res = await test.app.request("/mcp", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
    });
    if (!res.ok) return res.status;
    const { result, error } = (await res.json()) as { result?: { isError?: boolean }; error?: unknown };
    return error || result?.isError ? "ditolak" : "boleh";
  }

  it("untuk yang sedang masuk dan untuk kunci MCP-nya", async () => {
    const role = await newRole("Pemantau", ["attendance.view", "tasks.edit"]);
    const who = await test.invite("Pemantau", { role });
    const { token } = await who.ok<{ token: string }>("POST", "/api/tokens", { name: "Claude" });
    const addTask = () => mcp(token, "create_task", { projectId: projectA, title: "Dari MCP" });
    await who.ok("GET", "/api/attendance/team");
    expect([await mcp(token, "attendance_team_day"), await addTask()]).toEqual(["boleh", "boleh"]);

    await owner.ok("PATCH", `/api/roles/${role}`, { permissions: [] });
    expect((await who.ok<AppState>("GET", "/api/state")).me!.permissions).toEqual([]);
    expect(await status(who.fails("GET", "/api/attendance/team"))).toBe(403);
    expect(await status(who.fails("POST", `/api/projects/${projectA}/tasks`, { title: "x" }))).toBe(403);
    expect([await mcp(token, "attendance_team_day"), await addTask()]).toEqual(["ditolak", "ditolak"]);

    await owner.ok("PATCH", `/api/members/${await idOf(who)}`, { active: false });
    expect(await mcp(token, "whoami")).toBe(401);
  });

  it("kehilangan akses proyek melepas tugasnya", async () => {
    const role = await newRole("Semua proyek", ["projects.all", "tasks.edit"]);
    const who = await test.invite("Lepas", { role, allProjects: false, projectIds: [projectA] });
    const id = await idOf(who);
    const [inA, inB] = [
      await test.newTask(owner, projectA, { title: "Di A", assigneeIds: [id] }),
      await test.newTask(owner, projectB, { title: "Di B", assigneeIds: [id] }),
    ];
    const assignees = async (task: string) => (await owner.ok<TaskDetail>("GET", `/api/tasks/${task}`)).assigneeIds;
    await owner.ok("PATCH", `/api/roles/${role}`, { permissions: ["tasks.edit"] });
    expect([await assignees(inA), await assignees(inB)]).toEqual([[id], []]);
    expect(await status(who.fails("GET", `/api/tasks/${inB}`))).toBe(404);
    await owner.ok("PATCH", `/api/members/${id}`, { projectIds: [] });
    expect(await assignees(inA)).toEqual([]);
  });

  it("anggota yang dipindah jadi orang luar tidak membawa akses lamanya", async () => {
    const who = await test.invite("Pindah", { role: "member" });
    const id = await idOf(who);
    const task = await test.newTask(owner, projectA, { title: "Rapat internal", assigneeIds: [id] });
    const { token } = await who.ok<{ token: string }>("POST", "/api/tokens", { name: "Claude" });
    expect(await status(owner.fails("PATCH", `/api/members/${id}`, { role: "client" }))).toBe(400);
    expect(await status(owner.fails("PATCH", `/api/members/${id}`, { role: "client", projectIds: ["tidak-ada"] }))).toBe(400);
    expect((await memberOf(id)).role).toBe("member");

    await owner.ok("PATCH", `/api/members/${id}`, { role: "client", projectIds: [projectA] });
    expect(await memberOf(id)).toMatchObject({ external: true, tracked: false, allProjects: false, projectIds: [projectA] });
    expect((await owner.ok<TaskDetail>("GET", `/api/tasks/${task}`)).assigneeIds).toEqual([]);
    expect(await who.ok<Notification[]>("GET", "/api/notifications")).toEqual([]);
    expect(await who.ok<ApiToken[]>("GET", "/api/tokens")).toEqual([]);
    expect(await mcp(token, "whoami")).toBe(401);
    expect(await status(owner.fails("PATCH", `/api/members/${id}`, { projectIds: [] }))).toBe(400);

    await owner.ok("PATCH", `/api/members/${id}`, { role: "member" });
    expect(await memberOf(id)).toMatchObject({ external: false, tracked: true, allProjects: true });
  });

  it("kabar langsung mengikuti akses terbaru dan berhenti saat akunnya dinonaktifkan", async () => {
    const role = await newRole("Pendengar", ["projects.all"]);
    const who = await test.invite("Pendengar", { role, allProjects: false, projectIds: [projectA] });
    const id = await idOf(who);
    const reader = (await who.send("GET", "/api/events")).body!.getReader();
    const decoder = new TextDecoder();
    let heard = "";
    /** Baca sampai `text` muncul; mengembalikan semua yang terdengar sejak pemanggilan sebelumnya. */
    async function until(text: string): Promise<string> {
      while (!heard.includes(text)) {
        const { value, done } = await reader.read();
        if (done) throw new Error(`Sambungan ditutup sebelum ada ${text}`);
        heard += decoder.decode(value, { stream: true });
      }
      const all = heard;
      heard = "";
      return all;
    }
    await until("siap");
    await test.newTask(owner, projectB, { title: "Terdengar" });
    await until(projectB);

    await owner.ok("PATCH", `/api/roles/${role}`, { permissions: [] });
    await test.newTask(owner, projectB, { title: "Tidak terdengar" });
    await test.newTask(owner, projectA, { title: "Terdengar lagi" });
    expect(await until(projectA)).not.toContain(projectB);

    await owner.ok("PATCH", `/api/members/${id}`, { active: false });
    await until("workspace");
    let last = await reader.read();
    while (!last.done) last = await reader.read();
    expect(last.done).toBe(true);
  });
});

describe("kode penyiapan", () => {
  const CODE = "kode-panjang-dari-pemasang";
  const input = { workspaceName: "Tim Baru", ...signUp("Pemilik") };

  /** Aplikasi yang belum disiapkan; alamat peminta bisa diatur lewat header. */
  async function freshApp() {
    const handle = await openDb({});
    const app = createApp({
      ...test.options,
      db: handle.db,
      setupCode: CODE,
      clientIp: (c) => c.req.header("x-tes-ip") ?? "1.1.1.1",
    });
    const send = async (code: string | undefined, ip: string) => {
      const res = await app.request("/api/auth/setup", {
        method: "POST",
        headers: { "content-type": "application/json", "x-tes-ip": ip },
        body: JSON.stringify({ ...input, ...(code === undefined ? {} : { code }) }),
      });
      return res.status;
    };
    const state = async () => (await (await app.request("/api/state")).json()) as AppState;
    return { handle, send, state };
  }

  it("wajib benar, dan dibatasi per alamat supaya tidak bisa ditebak", async () => {
    const { handle, send, state } = await freshApp();
    expect(await state()).toMatchObject({ ready: false, needsSetupCode: true });
    expect(await send(undefined, "10.0.0.1")).toBe(403);
    // Dikirim bersamaan pun tidak ada yang lolos dari hitungan.
    const guesses = await Promise.all(Array.from({ length: 12 }, (_, i) => send(`tebakan-${i}`, "10.0.0.1")));
    expect(guesses.filter((s) => s === 403)).toHaveLength(7);
    expect(guesses.filter((s) => s === 429)).toHaveLength(5);
    expect(await send(CODE, "10.0.0.1")).toBe(429);
    expect(await state()).toMatchObject({ ready: false });

    expect(await send(CODE, "10.0.0.2")).toBe(200);
    expect(await state()).toMatchObject({ ready: true, needsSetupCode: false });
    expect(await send(CODE, "10.0.0.2")).toBe(409);
    await handle.close();
  });

  it("bisa dicoba lagi setelah 15 menit", async () => {
    const { handle, send } = await freshApp();
    const before = test.clock;
    for (let i = 0; i < 8; i++) expect(await send("salah", "10.0.0.3")).toBe(403);
    expect(await send(CODE, "10.0.0.3")).toBe(429);
    test.clock = new Date(before.getTime() + 16 * 60_000);
    expect(await send(CODE, "10.0.0.3")).toBe(200);
    test.clock = before;
    await handle.close();
  });

  it("percobaan masuk yang dikirim bersamaan juga dibatasi", async () => {
    const wrong = { email: "setara@contoh.test", password: "salah-salah" };
    const res = await Promise.all(Array.from({ length: 12 }, () => test.session().send("POST", "/api/auth/login", wrong)));
    expect(res.filter((r) => r.status === 401)).toHaveLength(8);
    expect(res.filter((r) => r.status === 429)).toHaveLength(4);
  });
});
