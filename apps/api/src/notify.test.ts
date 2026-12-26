import type { Leave, Notification, NotifyPrefs, Person } from "@karsa/shared";
import { eq, sql } from "drizzle-orm";
import { createServer, type IncomingMessage } from "node:http";
import { createServer as createTcpServer, type AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { sendOutbox } from "./jobs/outbox.ts";
import { remind } from "./jobs/reminders.ts";
import { MaybeSentError } from "./lib/errors.ts";
import { openMailer, toHtml } from "./lib/mail.ts";
import { openWhatsApp } from "./lib/whatsapp.ts";
import { attendance, jobRuns, notifications, tasks, users } from "./schema.ts";
import { startTestApp, type Session, type TestApp } from "./testing.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

const mails: { to: string; subject: string; text: string }[] = [];
const chats: { phone: string; text: string }[] = [];
/** Alamat atau nomor yang sengaja dibuat gagal. */
const broken = new Set<string>();
const mailer = {
  send: async (m: (typeof mails)[number]) => {
    if (broken.has(m.to)) throw new Error("alamat ditolak");
    mails.push(m);
  },
};
const whatsapp = {
  send: async (m: (typeof chats)[number]) => {
    if (broken.has(m.phone)) throw new Error("nomor ditolak");
    chats.push(m);
  },
};

let test: TestApp;
let owner: Session;
let budi: Session;
let sari: Session;
let client: Session;
let otherClient: Session;
let people: Record<string, Person>;
let project: string;

const job = () => ({ ...test.options, now: test.clock });
const at = (iso: string) => (test.clock = new Date(iso));
const later = (ms: number) => (test.clock = new Date(test.clock.getTime() + ms));
const outbox = () => sendOutbox(job());
const prefs = (who: Session, input: object) => who.ok<NotifyPrefs>("PATCH", "/api/me/notify", input);
/** Pasang nomor lewat kode yang dikirim ke nomor itu. */
async function usePhone(who: Session, phone: string): Promise<NotifyPrefs> {
  await who.ok("POST", "/api/me/notify/phone", { phone });
  const { text } = chats.pop()!;
  return who.ok<NotifyPrefs>("POST", "/api/me/notify/phone/confirm", { code: text.match(/\d{6}/)![0] });
}
const inbox = (who: Session) => who.ok<Notification[]>("GET", "/api/notifications");
const reminders = async (who: Session) => (await inbox(who)).filter((n) => !n.actorId).map((n) => n.text);
const assign = (title: string, name = "Budi") => test.newTask(owner, project, { title, assigneeIds: [people[name]!.id] });

beforeAll(async () => {
  test = await startTestApp({ mailer, whatsapp });
  owner = test.owner;
  project = await test.newProject("Website Klien");
  budi = await test.invite("Budi", { role: "member" });
  sari = await test.invite("Sari", { role: "member" });
  client = await test.invite("Klien", { role: "client", projectIds: [project] });
  otherClient = await test.invite("Tamu", { role: "client", projectIds: [project] });
  people = await test.people();
}, 60_000);
afterAll(() => test.close());

beforeEach(async () => {
  // Senin 10:00 WIB, tanpa tugas dan kabar lama, dan semua saluran mati.
  at("2026-12-21T03:00:00Z");
  await test.handle.db.delete(tasks);
  await test.handle.db.delete(notifications);
  await test.handle.db.delete(jobRuns);
  await test.handle.db.update(users).set({ phone: null, notifyEmail: false, notifyWa: false });
  mails.length = 0;
  chats.length = 0;
  broken.clear();
});
afterEach(() => vi.restoreAllMocks());

describe("pilihan pemberitahuan", () => {
  it("nomor dirapikan, dan WhatsApp hanya bisa menyala kalau ada nomornya", async () => {
    expect(await budi.ok("GET", "/api/me/notify")).toEqual({
      phone: null,
      notifyEmail: false,
      notifyWa: false,
      emailReady: true,
      waReady: true,
    });
    expect((await budi.fails("PATCH", "/api/me/notify", { notifyWa: true }))[0]).toBe(400);
    expect((await budi.fails("PATCH", "/api/me/notify", { phone: "081234567890" }))[0]).toBe(400);
    expect((await budi.fails("POST", "/api/me/notify/phone", { phone: "abc" }))[0]).toBe(400);
    const phone = "6281234567890";
    expect(await usePhone(budi, "0812-3456-7890")).toMatchObject({ phone, notifyWa: false });
    expect(await prefs(budi, { notifyWa: true })).toMatchObject({ phone, notifyWa: true });
    expect(await prefs(budi, { notifyEmail: true })).toMatchObject({ phone, notifyWa: true, notifyEmail: true });
    expect((await budi.fails("PATCH", "/api/me/notify", { phone: null, notifyWa: true }))[0]).toBe(400);
    expect(await prefs(budi, { phone: null })).toMatchObject({ phone: null, notifyWa: false, notifyEmail: true });
  });

  it("menghapus nomor sambil menyalakan WhatsApp tidak berakhir menyala tanpa nomor", async () => {
    await usePhone(budi, "081234567891");
    await Promise.all([{ phone: null }, { notifyWa: true }].map((input) => budi.send("PATCH", "/api/me/notify", input)));
    expect(await budi.ok("GET", "/api/me/notify")).toMatchObject({ phone: null, notifyWa: false });
  });

  it("hanya mengubah milik sendiri, dan orang luar juga boleh", async () => {
    await usePhone(client, "+62 811 2222 333");
    const saved = await prefs(client, { notifyWa: true, notifyEmail: true });
    expect(saved).toMatchObject({ phone: "628112222333", notifyWa: true, notifyEmail: true });
    expect(await budi.ok("GET", "/api/me/notify")).toMatchObject({ phone: null, notifyEmail: false });
    expect((await test.session().fails("GET", "/api/me/notify"))[0]).toBe(401);
  });

  it("nomor baru tersimpan hanya dengan kode yang dikirim ke nomor itu", async () => {
    const confirm = (code: string) => sari.fails("POST", "/api/me/notify/phone/confirm", { code });
    expect((await confirm("123456"))[0]).toBe(410);
    await sari.ok("POST", "/api/me/notify/phone", { phone: "081399990000" });
    expect(chats).toHaveLength(1);
    expect(chats[0]).toMatchObject({ phone: "6281399990000" });
    expect(await sari.ok("GET", "/api/me/notify")).toMatchObject({ phone: null });
    const code = chats[0]!.text.match(/\d{6}/)![0];
    const wrong = code === "000000" ? "111111" : "000000";
    for (let i = 0; i < 5; i++) expect((await confirm(wrong))[0]).toBe(400);
    // Setelah lima kali salah, kode yang benar pun tidak berlaku.
    expect((await confirm(code))[0]).toBe(429);
    expect((await confirm(code))[0]).toBe(410);

    await sari.ok("POST", "/api/me/notify/phone", { phone: "081399990000" });
    const second = chats[1]!.text.match(/\d{6}/)![0];
    later(11 * MINUTE);
    expect((await confirm(second))[0]).toBe(410);
    expect(await sari.ok("GET", "/api/me/notify")).toMatchObject({ phone: null });
  });

  it("minta kode dibatasi per orang, dan pesannya tidak bisa diisi sendiri", async () => {
    at("2026-12-23T03:00:00Z");
    await owner.ok("PATCH", "/api/me", { name: "Buka https://jahat.example" });
    for (let i = 0; i < 3; i++) await owner.ok("POST", "/api/me/notify/phone", { phone: `08130000000${i}` });
    expect((await owner.fails("POST", "/api/me/notify/phone", { phone: "081300000009" }))[0]).toBe(429);
    expect(chats.map((c) => c.text).join()).not.toContain("jahat");
    await owner.ok("PATCH", "/api/me", { name: "Andi" });
  });

  it("percobaan hanya ke diri sendiri dan dibatasi 3 kali per 10 menit", async () => {
    expect((await budi.fails("POST", "/api/me/notify/test", { channel: "wa" }))[0]).toBe(409);
    expect((await budi.fails("POST", "/api/me/notify/test", { channel: "sms" }))[0]).toBe(400);
    await test.handle.db.update(users).set({ phone: "6281234567890" }).where(eq(users.id, people.Budi!.id));
    await budi.ok("POST", "/api/me/notify/test", { channel: "wa" });
    await budi.ok("POST", "/api/me/notify/test", { channel: "email" });
    expect(chats.map((c) => c.phone)).toEqual(["6281234567890"]);
    expect(mails.map((m) => m.to)).toEqual(["budi@contoh.test"]);

    broken.add("budi@contoh.test");
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await budi.fails("POST", "/api/me/notify/test", { channel: "email" }))[0]).toBe(502);
    expect((await budi.fails("POST", "/api/me/notify/test", { channel: "wa" }))[0]).toBe(429);
    await sari.ok("POST", "/api/me/notify/test", { channel: "email" });
    later(10 * MINUTE);
    await budi.ok("POST", "/api/me/notify/test", { channel: "wa" });
  });

  it("memberi tahu kalau salurannya belum dipasang di server", async () => {
    const bare = await startTestApp();
    try {
      expect(await bare.owner.ok("GET", "/api/me/notify")).toMatchObject({ emailReady: false, waReady: false });
      expect((await bare.owner.fails("PATCH", "/api/me/notify", { notifyEmail: true }))[0]).toBe(409);
      expect((await bare.owner.fails("POST", "/api/me/notify/phone", { phone: "081234567890" }))[0]).toBe(409);
      for (const channel of ["email", "wa"])
        expect((await bare.owner.fails("POST", "/api/me/notify/test", { channel }))[0]).toBe(409);
      await sendOutbox({ ...bare.options, now: bare.clock });
    } finally {
      await bare.close();
    }
  });
});

describe("kirim ke luar aplikasi", () => {
  const setPhone = () => test.handle.db.update(users).set({ phone: "6281234567890" }).where(eq(users.id, people.Budi!.id));

  it("yang mungkin sudah sampai tidak dikirim ulang, dan yang ditolak dicoba makin jarang", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await prefs(budi, { notifyEmail: true });
    let tries = 0;
    let failure: Error = new MaybeSentError("waktu habis");
    const failing = { ...job(), mailer: { send: async () => { tries++; throw failure; } } };
    const minutes = async (n: number) => {
      for (let i = 0; i < n; i++) await sendOutbox({ ...failing, now: later(MINUTE) });
    };
    await assign("Mungkin sampai");
    await minutes(60);
    expect(tries).toBe(1);

    failure = new Error("ditolak");
    tries = 0;
    await assign("Pasti ditolak");
    await minutes(62);
    // Menit ke 2, 3, 5, 9, 17, 33, dan seterusnya.
    expect(tries).toBe(6);
  });

  it("menunggu 2 menit, lalu menggabungkan semuanya jadi satu pesan", async () => {
    await setPhone();
    await prefs(budi, { notifyEmail: true, notifyWa: true });
    await assign("Desain beranda");
    await assign("Tulis\nisi <b>halaman</b>");
    later(MINUTE);
    await outbox();
    expect(mails).toEqual([]);

    later(MINUTE);
    await outbox();
    expect(mails).toHaveLength(1);
    expect(mails[0]).toMatchObject({ to: "budi@contoh.test", subject: "2 kabar baru di Tim Uji" });
    expect(mails[0]!.text).toMatch(/- Andi menugaskan kamu ke "Desain beranda" \(WK-\d+\)/);
    expect(mails[0]!.text).toMatch(/- Andi menugaskan kamu ke "Tulis isi <b>halaman<\/b>" \(WK-\d+\)/);
    expect(mails[0]!.text).toContain("http://karsa.test/kotak-masuk");
    expect(chats).toHaveLength(1);
    expect(chats[0]!.phone).toBe("6281234567890");

    later(MINUTE);
    await outbox();
    expect([mails.length, chats.length]).toEqual([1, 1]);
  });

  it("satu kabar langsung membuka tugasnya, dan judul barunya ikut disebut", async () => {
    await prefs(budi, { notifyEmail: true });
    const id = await assign("Judul lama");
    await owner.ok("PATCH", `/api/tasks/${id}`, { title: "Judul baru" });
    later(2 * MINUTE);
    await outbox();
    expect(mails[0]!.subject).toMatch(/^Andi menugaskan kamu ke "Judul lama" \(WK-\d+ Judul baru\)$/);
    expect(mails[0]!.text).toContain(`http://karsa.test/proyek/${project}?tugas=${id}`);
  });

  it("paling banyak 10 baris", async () => {
    await prefs(budi, { notifyEmail: true });
    for (let i = 1; i <= 13; i++) await assign(`Tugas ${i}`);
    later(2 * MINUTE);
    await outbox();
    const { subject, text } = mails[0]!;
    expect(subject).toBe("13 kabar baru di Tim Uji");
    expect(text.match(/^- /gm)).toHaveLength(10);
    expect(text).toContain("dan 3 lainnya");
  });

  it("yang sudah dibaca atau sudah lewat 24 jam tidak dikirim", async () => {
    await prefs(budi, { notifyEmail: true });
    await assign("Sudah dibaca");
    await budi.ok("POST", "/api/notifications/read", {});
    later(2 * MINUTE);
    await outbox();
    await assign("Kelamaan");
    later(24 * HOUR);
    await outbox();
    expect(mails).toEqual([]);
  });

  it("tidak dobel walau dijalankan dua kali bersamaan", async () => {
    await prefs(budi, { notifyEmail: true });
    await assign("Sekali saja");
    later(2 * MINUTE);
    await Promise.all([outbox(), outbox(), outbox()]);
    expect(mails).toHaveLength(1);
  });

  it("yang gagal dicoba lagi semenit kemudian, tanpa menahan orang lain", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await prefs(budi, { notifyEmail: true });
    await prefs(sari, { notifyEmail: true });
    broken.add("budi@contoh.test");
    await assign("Untuk Budi");
    await assign("Untuk Sari", "Sari");
    later(2 * MINUTE);
    await outbox();
    expect(mails.map((m) => m.to)).toEqual(["sari@contoh.test"]);
    expect(log).toHaveBeenCalledOnce();

    broken.clear();
    later(MINUTE);
    await outbox();
    expect(mails.map((m) => m.to)).toEqual(["sari@contoh.test", "budi@contoh.test"]);
  });

  it("yang terus gagal berhenti dicoba setelah 24 jam", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await prefs(budi, { notifyEmail: true });
    broken.add("budi@contoh.test");
    await assign("Alamat rusak");
    later(23 * HOUR);
    await outbox();
    broken.clear();
    later(HOUR);
    await outbox();
    expect(mails).toEqual([]);
  });

  it("kabar dari sebelum dinyalakan tidak ikut dikirim", async () => {
    await assign("Sebelum");
    later(5 * MINUTE);
    await prefs(budi, { notifyEmail: true });
    await outbox();
    expect(mails).toEqual([]);

    // Menyimpan pilihan lain, atau menyalakan yang sudah menyala, tidak membuang antrean.
    await assign("Sesudah");
    await setPhone();
    await prefs(budi, { notifyEmail: true });
    later(2 * MINUTE);
    await outbox();
    expect(mails).toHaveLength(1);
    expect(mails[0]!.text).not.toContain("Sebelum");

    await prefs(budi, { notifyEmail: false });
    await assign("Selagi mati");
    later(5 * MINUTE);
    await outbox();
    await prefs(budi, { notifyEmail: true });
    await outbox();
    expect(mails).toHaveLength(1);
  });

  it("WhatsApp diam dari 21.00 sampai 07.00, email tetap jalan", async () => {
    await setPhone();
    await prefs(budi, { notifyEmail: true, notifyWa: true });
    at("2026-12-21T13:56:00Z"); // 20:56 WIB
    await assign("Sebelum malam");
    at("2026-12-21T13:59:00Z");
    await outbox();
    expect([mails.length, chats.length]).toEqual([1, 1]);

    await assign("Malam pertama");
    at("2026-12-21T14:02:00Z"); // 21:02
    await outbox();
    await assign("Malam kedua");
    at("2026-12-21T23:59:00Z"); // 06:59
    await outbox();
    expect([mails.length, chats.length]).toEqual([3, 1]);

    at("2026-12-22T00:00:00Z"); // 07:00
    await outbox();
    expect(chats).toHaveLength(2);
    expect(chats[1]!.text).toContain("Malam pertama");
    expect(chats[1]!.text).toContain("Malam kedua");
  });

  it("orang nonaktif tidak dikirimi", async () => {
    await prefs(sari, { notifyEmail: true });
    await assign("Terlambat tahu", "Sari");
    const setActive = (active: boolean) => test.handle.db.update(users).set({ active }).where(eq(users.id, people.Sari!.id));
    await setActive(false);
    later(2 * MINUTE);
    await outbox();
    await setActive(true);
    expect(mails).toEqual([]);
  });

  it("pertanyaan klien sampai ke pengurus proyek walau tugasnya belum dipegang siapa pun", async () => {
    const id = await test.newTask(budi, project, { title: "Belum ada yang pegang" });
    await client.ok("POST", `/api/tasks/${id}/comments`, { body: "Kapan mulai?" });
    const newest = async (who: Session) => (await who.ok<Notification[]>("GET", "/api/notifications")).find((n) => n.taskId === id)?.text;
    expect(await newest(owner)).toContain("berkomentar");
    expect(await newest(budi)).toContain("berkomentar");
    expect(await newest(otherClient)).toBeUndefined();
  });

  it("orang luar hanya menerima yang memang ada di kotak masuknya", async () => {
    await prefs(client, { notifyEmail: true });
    const id = await test.newTask(owner, project, { title: "Untuk klien" });
    await client.ok("POST", `/api/tasks/${id}/comments`, { body: "Halo" });
    await budi.ok("POST", `/api/tasks/${id}/comments`, { body: "klien ini rewel" });
    await owner.ok("PATCH", `/api/tasks/${id}`, { title: "Judul rahasia baru" });
    later(2 * MINUTE);
    await outbox();
    expect(mails).toEqual([]);

    await owner.ok("PATCH", `/api/tasks/${id}`, { title: "Untuk klien" });
    await otherClient.ok("POST", `/api/tasks/${id}/comments`, { body: "Saya juga" });
    await owner.ok("PATCH", `/api/tasks/${id}`, { title: "Judul rahasia baru" });
    later(2 * MINUTE);
    await outbox();
    expect(mails).toHaveLength(1);
    expect(mails[0]!.subject).toBe('Seseorang berkomentar di "Untuk klien"');
    expect(mails[0]!.text).not.toMatch(/Tamu|rahasia|WK-/);
  });
});

describe("pengingat harian", () => {
  let done: string;
  beforeAll(async () => {
    const board = await owner.ok<{ columns: { id: string; isDone: boolean }[] }>("GET", `/api/projects/${project}`);
    done = board.columns.find((c) => c.isDone)!.id;
  });

  it("merangkum tugas jatuh tempo sekali sehari, dan ikut keluar lewat email", async () => {
    await prefs(budi, { notifyEmail: true });
    const due = (dueDate: string, extra: object = {}) =>
      test.newTask(owner, project, { title: "x", dueDate, assigneeIds: [people.Budi!.id], ...extra });
    const archived = await test.newProject("Proyek Arsip");
    await due("2026-12-22");
    await due("2026-12-22", { columnId: null });
    await due("2026-12-22", { columnId: done });
    await due("2026-12-23");
    await due("2026-12-18");
    await test.newTask(owner, archived, { title: "x", dueDate: "2026-12-22", assigneeIds: [people.Budi!.id] });
    await owner.ok("PATCH", `/api/projects/${archived}`, { archived: true });
    await budi.ok("POST", "/api/notifications/read", {});

    at("2026-12-22T00:59:00Z"); // 07:59 WIB
    await remind(job());
    expect(await reminders(budi)).toEqual([]);
    at("2026-12-22T01:00:00Z");
    await Promise.all([remind(job()), remind(job())]);
    later(MINUTE);
    await remind(job());
    expect(await reminders(budi)).toEqual(["2 tugasmu jatuh tempo hari ini dan 1 sudah lewat"]);
    expect(await reminders(sari)).toEqual([]);
    expect((await inbox(budi))[0]).toMatchObject({ actorId: null, link: "/tugas-saya", read: false });

    later(MINUTE);
    await outbox();
    expect(mails.map((m) => m.subject)).toEqual(["2 tugasmu jatuh tempo hari ini dan 1 sudah lewat"]);
    expect(mails[0]!.text).toContain("http://karsa.test/tugas-saya");

    at("2026-12-23T01:00:00Z");
    await remind(job());
    expect((await reminders(budi))[0]).toBe("1 tugasmu jatuh tempo hari ini dan 3 sudah lewat");
  });

  it("mengingatkan yang belum absen, 15 menit setelah batas terlambat", async () => {
    const { db } = test.handle;
    await budi.ok("POST", "/api/attendance/in", {});
    await db.update(users).set({ tracked: false }).where(eq(users.id, people.Andi!.id));
    at("2026-12-21T02:24:00Z"); // 09:24 WIB
    await remind(job());
    expect(await reminders(sari)).toEqual([]);
    at("2026-12-21T02:25:00Z");
    await Promise.all([remind(job()), remind(job())]);
    expect(await reminders(sari)).toEqual(["Kamu belum absen hari ini"]);
    for (const who of [owner, budi, client]) expect(await reminders(who)).toEqual([]);
    await db.update(users).set({ tracked: true }).where(eq(users.id, people.Andi!.id));
    await db.delete(attendance);
  });

  it("yang izinnya disetujui tidak diingatkan, yang belum diputuskan tetap", async () => {
    const leave = { leaveTypeId: "izin", startDate: "2026-12-28", endDate: "2026-12-29", reason: "Urusan keluarga" };
    const { id } = await budi.ok<Leave>("POST", "/api/leaves", leave);
    await sari.ok("POST", "/api/leaves", leave);
    await owner.ok("POST", `/api/leaves/${id}/decide`, { approve: true });
    at("2026-12-29T02:30:00Z");
    await remind(job());
    expect(await reminders(budi)).toEqual([]);
    expect(await reminders(sari)).toEqual(["Kamu belum absen hari ini"]);
  });

  it("diam di akhir pekan, hari libur, dan kalau dimatikan", async () => {
    const quiet = async (iso: string) => {
      at(iso);
      await remind(job());
      expect([iso, await reminders(sari), await reminders(budi)]).toEqual([iso, [], []]);
    };
    await quiet("2026-12-26T02:30:00Z"); // Sabtu
    await owner.ok("POST", "/api/holidays", { date: "2027-01-01", name: "Tahun Baru" });
    await quiet("2027-01-01T02:30:00Z");

    await owner.ok("PATCH", "/api/settings", { remindDue: false, remindAttendance: false });
    await quiet("2027-01-04T02:30:00Z");
    // Dinyalakan di hari yang sama, selama belum lewat 3 jam, masih dikirim.
    await owner.ok("PATCH", "/api/settings", { remindDue: true, remindAttendance: true });
    await remind(job());
    expect(await reminders(sari)).toEqual(["Kamu belum absen hari ini"]);
  });

  it("menyusul kalau server mati kurang dari 3 jam, lewat dari itu dilewati", async () => {
    at("2026-12-23T04:01:00Z"); // 11:01, pengingat tenggat sudah lewat, absen belum
    await remind(job());
    expect(await reminders(budi)).toEqual(["Kamu belum absen hari ini"]);
    at("2026-12-24T05:26:00Z"); // 12:26
    await remind(job());
    expect(await reminders(budi)).toHaveLength(1);
  });

  it("pengingat yang gagal disimpan dicoba lagi semenit kemudian", async () => {
    await test.newTask(owner, project, { title: "x", dueDate: "2026-12-22", assigneeIds: [people.Budi!.id] });
    at("2026-12-22T00:30:00Z");
    await remind(job());
    at("2026-12-22T01:00:00Z");
    await test.handle.db.execute(sql`alter table notifications rename to sembunyi`);
    await expect(remind(job())).rejects.toThrow();
    await test.handle.db.execute(sql`alter table sembunyi rename to notifications`);
    later(MINUTE);
    await remind(job());
    expect(await reminders(budi)).toEqual(["1 tugasmu jatuh tempo hari ini"]);
  });

  it("membuang kabar yang lebih tua dari 180 hari", async () => {
    const daysAgo = (days: number) => new Date(test.clock.getTime() - days * 24 * HOUR);
    await test.handle.db.insert(notifications).values([
      { userId: people.Budi!.id, text: "Lama", createdAt: daysAgo(181) },
      { userId: people.Budi!.id, text: "Baru", createdAt: daysAgo(179) },
    ]);
    await owner.ok("PATCH", "/api/settings", { remindAttendance: false });
    await remind(job());
    await owner.ok("PATCH", "/api/settings", { remindAttendance: true });
    expect(await reminders(budi)).toEqual(["Baru"]);
  });
});

describe("pengirim", () => {
  const listening = async (server: { listen(port: number, host: string, done: () => void): unknown; address(): unknown }) => {
    await new Promise<void>((done) => void server.listen(0, "127.0.0.1", done));
    return (server.address() as AddressInfo).port;
  };

  it("WhatsApp dikirim dalam bentuk yang diminta WAHA, dan kesalahannya tidak memuat kunci", async () => {
    const seen: { path: string | undefined; key: unknown; body: unknown }[] = [];
    let status = 201;
    const server = createServer(async (req: IncomingMessage, res) => {
      let raw = "";
      for await (const chunk of req) raw += String(chunk);
      seen.push({ path: req.url, key: req.headers["x-api-key"], body: JSON.parse(raw) });
      res.writeHead(status, { location: "/pindah" }).end("{}");
    });
    const port = await listening(server);
    const wa = openWhatsApp({ url: `http://127.0.0.1:${port}/`, key: "kunci-palsu", session: "default" });
    await wa.send({ phone: "6281234567890", text: "Halo" });
    expect(seen).toEqual([
      { path: "/api/sendText", key: "kunci-palsu", body: { session: "default", chatId: "6281234567890@c.us", text: "Halo" } },
    ]);
    for (status of [401, 302])
      await expect(wa.send({ phone: "62811", text: "x" })).rejects.toThrow(`Server WhatsApp menolak (${status})`);
    expect(seen).toHaveLength(3);
    await new Promise((done) => server.close(done));
    await expect(wa.send({ phone: "62811", text: "x" })).rejects.toThrow(/^Server WhatsApp tidak menjawab \(ECONN/);
    const leaky = openWhatsApp({ url: "http://127.0.0.1:1", key: "kunci\npalsu", session: "x" });
    await expect(leaky.send({ phone: "62811", text: "x" })).rejects.not.toThrow(/kunci/);
  });

  it("email berisi teks biasa dan HTML yang aman", async () => {
    expect(toHtml('- <img src=x onerror="a()"> & http://jahat.test\nhttp://karsa.test/a?b=1&c=2')).toBe(
      '<div style="font-family:sans-serif;font-size:15px;line-height:1.6">' +
        "- &lt;img src=x onerror=&quot;a()&quot;&gt; &amp; http://jahat.test<br>\n" +
        '<a href="http://karsa.test/a?b=1&amp;c=2">http://karsa.test/a?b=1&amp;c=2</a></div>',
    );

    // Server SMTP mini, cukup untuk satu pesan.
    let received = "";
    const server = createTcpServer((socket) => {
      let inData = false;
      socket.write("220 uji\r\n");
      socket.on("error", () => {});
      socket.on("data", (chunk) => {
        const text = chunk.toString();
        received += text;
        if (inData) {
          if (!received.endsWith("\r\n.\r\n")) return;
          inData = false;
          socket.write("250 ok\r\n");
        } else if (/^DATA/i.test(text)) {
          inData = true;
          socket.write("354 lanjut\r\n");
        } else if (/^QUIT/i.test(text)) socket.end("221 dah\r\n");
        else socket.write("250 ok\r\n");
      });
    });
    const port = await listening(server);
    const mail = openMailer({ url: `smtp://127.0.0.1:${port}`, from: "Karsa <karsa@contoh.test>" });
    await mail.send({ to: "budi@contoh.test", subject: "Kabar\r\nBcc: lain@contoh.test", text: "Isi <b>\nhttp://karsa.test/x" });
    await new Promise((done) => server.close(done));
    expect(received).toContain("RCPT TO:<budi@contoh.test>");
    expect(received).not.toContain("RCPT TO:<lain@contoh.test>");
    expect(received).not.toMatch(/^Bcc:/m);
    expect(received).toContain("From: Karsa <karsa@contoh.test>");
    expect(received).toContain("Isi <b>");
    expect(received.replaceAll("=\r\n", "")).toContain("Isi &lt;b&gt;<br>");
  });

  it("pengaturan yang salah langsung ditolak tanpa menampilkan isinya", () => {
    for (const url of ["smtp.contoh.com:587", "https://nama:sandi@contoh.com", "sandi"])
      expect(() => openMailer({ url, from: "x@contoh.test" })).toThrow(/^SMTP_URL tidak bisa dibaca\. [^@]*$/);
    expect(() => openWhatsApp({ url: "waha:3000", key: "k", session: "s" })).toThrow(/^WAHA_URL tidak bisa dibaca/);
  });
});
