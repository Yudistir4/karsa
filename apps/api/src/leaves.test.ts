import type {
  Attendance,
  AttendanceMonth,
  AwayDay,
  Holiday,
  Leave,
  LeaveBalance,
  LeaveKind,
  Notification,
  Person,
  TeamBalances,
} from "@karsa/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startTestApp, type Session, type TestApp } from "./testing.ts";

let test: TestApp;
let owner: Session;
let budi: Session;
let sari: Session;
/** Hanya boleh memutuskan izin, tidak boleh melihat absensi tim. */
let hrd: Session;
let client: Session;
let people: Record<string, Person>;

/** Senin 21 Des 2026, 09:05 WIB. */
const MONDAY = new Date("2026-12-21T02:05:00Z");

beforeAll(async () => {
  test = await startTestApp();
  ({ owner } = test);
  const role = await owner.ok<{ id: string }>("POST", "/api/roles", { name: "HRD", permissions: ["leaves.decide"] });
  budi = await test.invite("Budi", { role: "member" });
  sari = await test.invite("Sari", { role: "member" });
  hrd = await test.invite("Hana", { role: role.id });
  client = await test.invite("Klien", { role: "client", projectIds: [await test.newProject("Website")] });
  people = await test.people();
}, 60_000);

afterAll(() => test.close());

const ask = (who: Session, leaveTypeId: string, startDate: string, endDate = startDate) =>
  who.ok<Leave>("POST", "/api/leaves", { leaveTypeId, startDate, endDate, reason: "Keperluan keluarga" });
const askFails = (who: Session, leaveTypeId: string, startDate: string, endDate = startDate) =>
  who.fails("POST", "/api/leaves", { leaveTypeId, startDate, endDate, reason: "Keperluan keluarga" });
const decide = (who: Session, id: string, approve: boolean, note = "") =>
  who.ok("POST", `/api/leaves/${id}/decide`, { approve, note });
const balance = async (who: Session, type: string, year = 2026) =>
  (await who.ok<LeaveBalance[]>("GET", `/api/leave-balances?year=${year}`)).find((b) => b.leaveTypeId === type);
const inbox = async (who: Session) => (await who.ok<Notification[]>("GET", "/api/notifications")).map((n) => n.text);
const setQuota = (name: string, leaveTypeId: string, year: number, days: number | null) =>
  owner.ok("PUT", "/api/leave-quotas", { userId: people[name]!.id, leaveTypeId, year, days });
/** Orang baru, supaya jatah dan tanggalnya tidak bercampur dengan tes lain. */
async function newcomer(name: string) {
  const session = await test.invite(name, { role: "member" });
  people = await test.people();
  return session;
}

describe("jenis izin", () => {
  it("bisa ditambah sendiri, namanya tidak boleh kembar, dan hitungannya tidak bisa diganti", async () => {
    const made = await owner.ok<LeaveKind>("POST", "/api/leave-types", { name: "Cuti menikah", kind: "cuti", yearlyQuota: 3, needsProof: true });
    expect(made).toMatchObject({ name: "Cuti menikah", kind: "cuti", yearlyQuota: 3, needsProof: true, active: true });
    expect((await owner.fails("POST", "/api/leave-types", { name: "cuti MENIKAH", kind: "izin" }))[0]).toBe(409);
    expect((await owner.fails("PATCH", `/api/leave-types/${made.id}`, { name: "SAKIT" }))[0]).toBe(409);
    await owner.ok("PATCH", `/api/leave-types/${made.id}`, { name: "CUTI menikah", kind: "sakit", yearlyQuota: null });
    const names = await budi.ok<LeaveKind[]>("GET", "/api/leave-types");
    expect(names.find((t) => t.id === made.id)).toMatchObject({ name: "CUTI menikah", kind: "cuti", yearlyQuota: null });
    expect(names.map((t) => t.id)).toEqual(["cuti", "izin", "sakit", made.id]);
    await owner.ok("DELETE", `/api/leave-types/${made.id}`);
    expect((await owner.fails("DELETE", `/api/leave-types/${made.id}`))[0]).toBe(404);
  });

  it("nama yang sama dikirim bersamaan hanya jadi satu", async () => {
    const send = () => owner.send("POST", "/api/leave-types", { name: "Dinas", kind: "izin" });
    const res = await Promise.all([send(), send()]);
    expect(res.map((r) => r.status).sort()).toEqual([200, 409]);
  });

  it("yang sudah dipakai tidak bisa dihapus, hanya dimatikan, dan tetap terlihat di riwayat", async () => {
    const dodi = await newcomer("Dodi");
    const { id } = await owner.ok<LeaveKind>("POST", "/api/leave-types", { name: "Cuti melahirkan", kind: "cuti" });
    await setQuota("Dodi", id, 2026, 5);
    const leave = await ask(dodi, id, "2026-12-22");
    expect(leave).toMatchObject({ typeName: "Cuti melahirkan", type: "cuti", days: 1 });
    const [status, message] = await owner.fails("DELETE", `/api/leave-types/${id}`);
    expect([status, message]).toEqual([409, expect.stringContaining("Matikan")]);
    await owner.ok("PATCH", `/api/leave-types/${id}`, { active: false });
    expect((await askFails(dodi, id, "2026-12-23"))[0]).toBe(400);
    expect(await balance(dodi, id)).toMatchObject({ quota: 5, pending: 1 });
    expect(await balance(budi, id)).toBeUndefined();

    // Setelah tidak ada pengajuannya lagi, jenisnya boleh dihapus beserta jatah khususnya.
    await dodi.ok("DELETE", `/api/leaves/${leave.id}`);
    await owner.ok("DELETE", `/api/leave-types/${id}`);
  });

  it("selalu tersisa satu jenis yang aktif", async () => {
    const types = await owner.ok<LeaveKind[]>("GET", "/api/leave-types");
    const results = [];
    for (const t of types) results.push((await owner.send("PATCH", `/api/leave-types/${t.id}`, { active: false })).status);
    expect(results).toEqual([...types.slice(1).map(() => 200), 409]);
    expect((await owner.fails("DELETE", `/api/leave-types/${types.at(-1)!.id}`))[0]).toBe(409);
    for (const t of types) await owner.ok("PATCH", `/api/leave-types/${t.id}`, { active: true });
  });
});

describe("jatah", () => {
  it("hanya hari kerja yang dihitung, dan ikut berubah kalau ada hari libur baru", async () => {
    const eka = await newcomer("Eka");
    await owner.ok("POST", "/api/holidays", { date: "2026-12-25", name: "Natal" });
    // Kamis 24 s.d. Selasa 29: Jumat libur, Sabtu-Minggu bukan hari kerja.
    const leave = await ask(eka, "cuti", "2026-12-24", "2026-12-29");
    expect(leave.days).toBe(3);
    await decide(owner, leave.id, true);
    expect(await balance(eka, "cuti")).toEqual({ leaveTypeId: "cuti", name: "Cuti tahunan", year: 2026, quota: 12, used: 3, pending: 0 });
    await owner.ok("POST", "/api/holidays", { date: "2026-12-28", name: "Libur kantor" });
    expect((await eka.ok<Leave[]>("GET", "/api/leaves"))[0]!.days).toBe(2);
    expect(await balance(eka, "cuti")).toMatchObject({ used: 2 });
    await owner.ok("DELETE", "/api/holidays/2026-12-28");

    const [status, message] = await askFails(eka, "izin", "2027-01-02", "2027-01-03");
    expect([status, message]).toEqual([400, "Semua tanggal itu hari libur"]);
    expect(await balance(eka, "izin")).toMatchObject({ quota: null, used: 0 });
  });

  it("yang masih menunggu ikut memakan jatah, dan sisanya disebut saat ditolak", async () => {
    const fani = await newcomer("Fani");
    await setQuota("Fani", "cuti", 2027, 5);
    await ask(fani, "cuti", "2027-02-01", "2027-02-03");
    const [status, message] = await askFails(fani, "cuti", "2027-02-08", "2027-02-10");
    expect(status).toBe(409);
    expect(message).toContain("tinggal 2 hari");
    await ask(fani, "cuti", "2027-02-08", "2027-02-09");
    expect(await balance(fani, "cuti", 2027)).toMatchObject({ quota: 5, used: 0, pending: 5 });
    // Jenis tanpa jatah tidak dibatasi.
    await ask(fani, "sakit", "2027-03-01", "2027-03-31");
  });

  it("dua pengajuan yang dikirim bersamaan tidak bisa melewati jatah", async () => {
    const gita = await newcomer("Gita");
    await setQuota("Gita", "cuti", 2027, 14);
    const weeks = [
      ["2027-04-05", "2027-04-09"],
      ["2027-04-12", "2027-04-16"],
      ["2027-04-19", "2027-04-23"],
    ];
    const send = ([startDate, endDate]: string[]) =>
      gita.send("POST", "/api/leaves", { leaveTypeId: "cuti", startDate, endDate, reason: "Libur" });
    const res = await Promise.all(weeks.map(send));
    expect(res.map((r) => r.status).sort()).toEqual([200, 200, 409]);
    expect(await balance(gita, "cuti", 2027)).toMatchObject({ pending: 10 });

    // Jatahnya masih cukup untuk keduanya, tapi tanggalnya sama.
    const day = ["2027-05-03", "2027-05-03"];
    const same = await Promise.all([send(day), send(day)]);
    expect(same.map((r) => r.status).sort()).toEqual([200, 409]);
  });

  it("pengajuan yang melewati tahun baru memotong jatah masing-masing tahun", async () => {
    const hadi = await newcomer("Hadi");
    await setQuota("Hadi", "cuti", 2026, 2);
    await setQuota("Hadi", "cuti", 2027, 1);
    // Rabu 30 Des s.d. Senin 4 Jan: dua hari di 2026, dua hari di 2027.
    const [status, message] = await askFails(hadi, "cuti", "2026-12-30", "2027-01-04");
    expect(status).toBe(409);
    expect(message).toContain("2027 tinggal 1 hari");
    expect((await ask(hadi, "cuti", "2026-12-30", "2027-01-01")).days).toBe(3);
    expect(await balance(hadi, "cuti", 2026)).toMatchObject({ pending: 2 });
    expect(await balance(hadi, "cuti", 2027)).toMatchObject({ pending: 1 });
  });

  it("jatah khusus per orang menggantikan jatah umum sampai dikosongkan", async () => {
    await setQuota("Budi", "cuti", 2027, 20);
    expect(await balance(budi, "cuti", 2027)).toMatchObject({ quota: 20 });
    expect(await balance(budi, "cuti", 2026)).toMatchObject({ quota: 12 });
    expect(await balance(sari, "cuti", 2027)).toMatchObject({ quota: 12 });
    await setQuota("Budi", "cuti", 2027, 0);
    expect((await askFails(budi, "cuti", "2027-06-07"))[0]).toBe(409);
    await setQuota("Budi", "cuti", 2027, null);
    expect(await balance(budi, "cuti", 2027)).toMatchObject({ quota: 12 });
    const bad = { userId: people.Klien!.id, leaveTypeId: "cuti", year: 2027, days: 5 };
    expect((await owner.fails("PUT", "/api/leave-quotas", bad))[0]).toBe(404);
    expect((await owner.fails("PUT", "/api/leave-quotas", { ...bad, userId: people.Budi!.id, leaveTypeId: "tidak-ada" }))[0]).toBe(404);
  });

  it("dicek lagi saat disetujui, tanpa menghitung pengajuan itu dua kali", async () => {
    const indra = await newcomer("Indra");
    await setQuota("Indra", "cuti", 2027, 4);
    const [first, second] = [await ask(indra, "cuti", "2027-07-05", "2027-07-06"), await ask(indra, "cuti", "2027-07-12", "2027-07-13")];
    await setQuota("Indra", "cuti", 2027, 2);
    // Yang satu masih muat; yang lain baru tertahan setelah yang pertama disetujui.
    await decide(owner, first.id, true);
    const [status, message] = await owner.fails("POST", `/api/leaves/${second.id}/decide`, { approve: true });
    expect([status, message]).toEqual([409, expect.stringContaining("tinggal 0 hari")]);
    const still = (await indra.ok<Leave[]>("GET", "/api/leaves")).find((l) => l.id === second.id)!;
    expect(still).toMatchObject({ status: "pending", decidedBy: null });
    await decide(owner, second.id, false, "Jatahnya habis");
  });

  it("berlaku juga untuk pemilik walau pengajuannya langsung disetujui", async () => {
    await setQuota("Andi", "cuti", 2027, 1);
    expect(await ask(owner, "cuti", "2027-08-02")).toMatchObject({ status: "approved", decidedBy: people.Andi!.id });
    expect((await askFails(owner, "cuti", "2027-08-03"))[0]).toBe(409);
  });
});

describe("memutuskan dan membatalkan", () => {
  it("peran yang hanya punya hak memutuskan bisa bekerja, dan catatannya sampai ke pemohon", async () => {
    const leave = await ask(budi, "izin", "2027-01-11");
    expect(await inbox(hrd)).toContain("mengajukan izin 11 Jan 2027");
    expect((await hrd.ok<Leave[]>("GET", "/api/leaves")).some((l) => l.id === leave.id)).toBe(true);
    const team = await hrd.ok<TeamBalances>("GET", "/api/leave-balances/team?year=2027");
    expect(team.rows.find((r) => r.person.name === "Budi")!.balances.find((b) => b.leaveTypeId === "izin")).toMatchObject({ pending: 1 });
    expect(team.rows.some((r) => r.person.name === "Klien")).toBe(false);
    await decide(hrd, leave.id, false, "Ada rilis hari itu");
    expect(await inbox(budi)).toContain("menolak izin kamu 11 Jan 2027: Ada rilis hari itu");
    expect((await budi.ok<Leave[]>("GET", "/api/leaves"))[0]).toMatchObject({
      status: "rejected",
      decisionNote: "Ada rilis hari itu",
      decidedBy: people.Hana!.id,
    });
    expect((await hrd.fails("GET", "/api/attendance/team"))[0]).toBe(403);
    expect((await hrd.fails("PUT", "/api/leave-quotas", { userId: people.Budi!.id, leaveTypeId: "cuti", year: 2027, days: 99 }))[0]).toBe(403);
    expect((await hrd.fails("POST", "/api/leave-types", { name: "x", kind: "izin" }))[0]).toBe(403);
    // Pengajuannya sendiri tetap harus diputuskan orang lain.
    const own = await ask(hrd, "izin", "2027-01-12");
    expect((await hrd.fails("POST", `/api/leaves/${own.id}/decide`, { approve: true }))[0]).toBe(403);
  });

  it("dua keputusan bersamaan hanya satu yang jadi", async () => {
    const leave = await ask(budi, "izin", "2027-01-18");
    const res = await Promise.all([
      owner.send("POST", `/api/leaves/${leave.id}/decide`, { approve: true }),
      hrd.send("POST", `/api/leaves/${leave.id}/decide`, { approve: false }),
    ]);
    expect(res.map((r) => r.status).sort()).toEqual([200, 409]);
  });

  it("pemohon bisa membatalkan selama belum mulai, sesudah itu hanya yang memutuskan", async () => {
    const waiting = await ask(sari, "izin", "2026-12-22");
    expect((await budi.fails("DELETE", `/api/leaves/${waiting.id}`))[0]).toBe(404);
    await sari.ok("DELETE", `/api/leaves/${waiting.id}`);

    const future = await ask(sari, "cuti", "2026-12-23");
    await decide(owner, future.id, true);
    await sari.ok("DELETE", `/api/leaves/${future.id}`);
    expect(await inbox(hrd)).toContain("membatalkan cuti tahunan 23 Des 2026 yang sudah disetujui");
    expect(await balance(sari, "cuti")).toMatchObject({ used: 0, pending: 0 });

    const started = await ask(sari, "cuti", "2026-12-21", "2026-12-23");
    await decide(owner, started.id, true);
    expect((await sari.fails("DELETE", `/api/leaves/${started.id}`))[0]).toBe(409);
    await hrd.ok("DELETE", `/api/leaves/${started.id}`);
    expect(await inbox(sari)).toContain("membatalkan izinmu: cuti tahunan 21 Des 2026 s.d. 23 Des 2026");
    expect(await sari.ok<Leave[]>("GET", "/api/leaves")).toEqual([]);
    expect((await sari.fails("DELETE", `/api/leaves/${started.id}`))[0]).toBe(404);
  });

  it("tanggal mundur paling jauh 30 hari", async () => {
    expect((await askFails(sari, "sakit", "2026-11-20"))[0]).toBe(400);
    const leave = await ask(sari, "sakit", "2026-11-23");
    await sari.ok("DELETE", `/api/leaves/${leave.id}`);
  });
});

describe("kalender", () => {
  it("menjaga rahasia orang lain, tapi lengkap untuk yang mengurus", async () => {
    const joko = await newcomer("Joko");
    const sick = await ask(joko, "sakit", "2027-09-06", "2027-09-08");
    await decide(owner, sick.id, true);
    await ask(joko, "cuti", "2027-09-20");
    const range = "/api/away?from=2027-09-01&to=2027-09-30";
    const userId = people.Joko!.id;
    const pending = { userId, startDate: "2027-09-20", endDate: "2027-09-20", type: "cuti", pending: true };
    const approved = { userId, startDate: "2027-09-06", endDate: "2027-09-08", type: "sakit", pending: false };
    expect(await budi.ok<AwayDay[]>("GET", range)).toEqual([{ ...approved, type: "izin" }]);
    for (const who of [joko, hrd, owner]) expect(await who.ok<AwayDay[]>("GET", range)).toEqual([approved, pending]);
    expect(await budi.ok<AwayDay[]>("GET", "/api/away?from=2027-09-08&to=2027-09-08")).toHaveLength(1);
    expect(await budi.ok<AwayDay[]>("GET", "/api/away?from=2027-09-09&to=2027-09-19")).toEqual([]);

    // Yang sudah tidak ikut absensi tidak ditampilkan lagi.
    await owner.ok("PATCH", `/api/members/${userId}`, { tracked: false });
    expect(await owner.ok<AwayDay[]>("GET", range)).toEqual([]);
    expect((await joko.fails("GET", "/api/leave-balances?year=2027"))[0]).toBe(403);
  });

  it("rentangnya paling panjang 92 hari", async () => {
    await budi.ok("GET", "/api/away?from=2027-07-01&to=2027-09-30");
    expect((await budi.fails("GET", "/api/away?from=2027-07-01&to=2027-10-01"))[0]).toBe(400);
    expect((await budi.fails("GET", "/api/away?from=2027-07-02&to=2027-07-01"))[0]).toBe(400);
    expect((await budi.fails("GET", "/api/away"))[0]).toBe(400);
  });
});

describe("hari libur", () => {
  const list = async () => new Map((await budi.ok<Holiday[]>("GET", "/api/holidays")).map((h) => [h.date, h.name]));

  it("bisa ditambah serentang dan dihapus satu per satu", async () => {
    await owner.ok("POST", "/api/holidays", { date: "2028-03-01", name: "Lama" });
    await owner.ok("POST", "/api/holidays", { date: "2028-02-28", endDate: "2028-03-02", name: "Libur panjang" });
    const days = [...(await list())].filter(([date]) => date.startsWith("2028"));
    expect(days).toEqual(["2028-02-28", "2028-02-29", "2028-03-01", "2028-03-02"].map((d) => [d, "Libur panjang"]));
    await owner.ok("DELETE", "/api/holidays/2028-02-29");
    expect((await list()).has("2028-02-29")).toBe(false);
    expect((await owner.fails("DELETE", "/api/holidays/kemarin"))[0]).toBe(404);
    expect((await owner.fails("POST", "/api/holidays", { date: "2028-05-01", endDate: "2028-06-01", name: "Kepanjangan" }))[0]).toBe(400);
    await owner.ok("POST", "/api/holidays", { date: "2028-05-01", endDate: "2028-05-31", name: "Sebulan" });
  });

  it("libur nasional terisi sekali tanpa menimpa yang sudah ada", async () => {
    await owner.ok("POST", "/api/holidays", { date: "2027-08-17", name: "17 Agustusan di kantor" });
    const first = await owner.ok<{ added: number }>("POST", "/api/holidays/national", { year: 2027 });
    expect(first.added).toBe(17);
    expect(await owner.ok("POST", "/api/holidays/national", { year: 2027 })).toEqual({ added: 0 });
    let days = await list();
    expect(days.get("2027-08-17")).toBe("17 Agustusan di kantor");
    expect(days.has("2027-12-24")).toBe(false);
    expect(await owner.ok("POST", "/api/holidays/national", { year: 2027, joint: true })).toEqual({ added: 8 });
    days = await list();
    expect(days.get("2027-12-24")).toBe("Cuti bersama Natal");
    expect(await owner.fails("POST", "/api/holidays/national", { year: 2035 })).toEqual([404, "Daftar resmi tahun itu belum ada di aplikasi"]);
  });
});

describe("izin yang dicatatkan untuk orang lain", () => {
  const record = (name: string, startDate: string) => ({
    userId: people[name]!.id,
    leaveTypeId: "sakit",
    startDate,
    endDate: startDate,
    reason: "Mengabari lewat telepon",
  });

  it("langsung disetujui dan orangnya diberi tahu", async () => {
    const wati = await newcomer("Wati");
    const leave = await hrd.ok<Leave>("POST", "/api/leaves", record("Wati", "2026-12-28"));
    expect(leave).toMatchObject({ userId: people.Wati!.id, status: "approved", decidedBy: people.Hana!.id });
    expect((await wati.ok<Leave[]>("GET", "/api/leaves")).map((l) => l.id)).toEqual([leave.id]);
    expect((await inbox(wati))[0]).toContain("mencatat izin untukmu: sakit");
    expect((await hrd.fails("POST", "/api/leaves", record("Wati", "2026-12-28")))[0]).toBe(409);
  });

  it("hanya oleh yang berhak memutuskan, dan izinnya sendiri tetap menunggu orang lain", async () => {
    await newcomer("Yuni");
    expect((await budi.fails("POST", "/api/leaves", record("Yuni", "2026-12-29")))[0]).toBe(403);
    expect((await owner.fails("POST", "/api/leaves", record("Klien", "2026-12-29")))[0]).toBe(404);
    expect(await hrd.ok<Leave>("POST", "/api/leaves", record("Hana", "2026-12-29"))).toMatchObject({ status: "pending" });
  });
});

describe("absensi di hari izin", () => {
  it("yang tetap datang tercatat hadir dan tidak dihitung terlambat", async () => {
    const kiki = await newcomer("Kiki");
    const leave = await ask(kiki, "izin", "2026-12-21", "2026-12-22");
    await decide(owner, leave.id, true);
    test.clock = new Date("2026-12-21T06:00:00Z"); // 13:00 WIB
    expect(await kiki.ok<Attendance>("POST", "/api/attendance/in", { mode: "wfh" })).toMatchObject({ lateMinutes: 0 });
    const month = await kiki.ok<AttendanceMonth>("GET", "/api/attendance/month?month=2026-12");
    expect(month.recap).toMatchObject({ hadir: 1, terlambat: 0, izin: 1 });
    test.clock = MONDAY;
  });

  it("masuk di hari libur diterima dan tidak dihitung terlambat", async () => {
    const lina = await newcomer("Lina");
    test.clock = new Date("2026-12-25T06:00:00Z");
    expect(await lina.ok<Attendance>("POST", "/api/attendance/in", { mode: "luar" })).toMatchObject({ lateMinutes: 0 });
    test.clock = MONDAY;
  });
});

describe("akses", () => {
  it("anggota biasa tidak bisa mengatur, orang luar tidak bisa membuka apa pun", async () => {
    const quota = { userId: people.Budi!.id, leaveTypeId: "cuti", year: 2027, days: 99 };
    const changes: [string, string, object?][] = [
      ["GET", "/api/leave-balances/team?year=2027"],
      ["PUT", "/api/leave-quotas", quota],
      ["POST", "/api/leave-types", { name: "x", kind: "izin" }],
      ["PATCH", "/api/leave-types/cuti", { yearlyQuota: 99 }],
      ["DELETE", "/api/leave-types/cuti"],
      ["POST", "/api/holidays", { date: "2027-02-02", name: "Libur sendiri" }],
      ["POST", "/api/holidays/national", { year: 2027 }],
      ["DELETE", "/api/holidays/2026-12-25"],
    ];
    const reads: [string, string, object?][] = [
      ["GET", "/api/leave-types"],
      ["GET", "/api/leaves"],
      ["GET", "/api/leave-balances?year=2027"],
      ["GET", "/api/away?from=2027-01-01&to=2027-01-31"],
      ["GET", "/api/holidays"],
      ["POST", "/api/leaves", { leaveTypeId: "izin", startDate: "2027-02-02", endDate: "2027-02-02", reason: "x" }],
      ["DELETE", "/api/leaves/apa-saja"],
    ];
    for (const [method, path, body] of changes) expect([path, (await budi.fails(method, path, body))[0]]).toEqual([path, 403]);
    for (const [method, path, body] of [...changes, ...reads])
      expect([path, (await client.fails(method, path, body))[0]]).toEqual([path, 403]);
  });
});
