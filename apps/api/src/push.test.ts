import { createECDH, createPublicKey, randomBytes, verify, type JsonWebKey } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { sendReminders } from "./jobs/push.ts";
import { encrypt, isPushService, newPushKey, openPush, publicKeyOf, type PushMessage } from "./lib/push.ts";
import { jobRuns, pushDevices, tasks } from "./schema.ts";
import { PASSWORD, startTestApp, type Session, type TestApp } from "./testing.ts";

const sent: (PushMessage & { to: string; ttl: number })[] = [];
/** Ujung alamat yang sengaja dibuat gagal. */
const broken = new Map<string, "hilang" | "gagal">();
const push = async (_key: string, { endpoint }: { endpoint: string }, message: PushMessage, ttl: number) => {
  const to = endpoint.split("/").at(-1)!;
  if (broken.get(to) === "gagal") throw new Error("layanan mati");
  if (broken.get(to) === "hilang") return "hilang" as const;
  sent.push({ ...message, to, ttl });
  return "terkirim" as const;
};
const device = (name: string) => {
  const own = createECDH("prime256v1");
  return {
    endpoint: `https://fcm.googleapis.com/fcm/send/${name}`,
    keys: { p256dh: own.generateKeys("base64url"), auth: randomBytes(16).toString("base64url") },
  };
};

let test: TestApp;
let owner: Session;
let budi: Session;
let client: Session;
let project: string;
let ids: Record<string, string>;

const at = (iso: string) => (test.clock = new Date(iso));
const run = () => sendReminders({ ...test.options, now: test.clock });
const plan = (taskId: string, date: string, start: string, end: string, userId = ids.Budi!) =>
  owner.ok<{ id: string }>("POST", "/api/blocks", { taskId, userId, date, start, end });
const titles = () => sent.map((m) => `${m.to}: ${m.title}`);

beforeAll(async () => {
  test = await startTestApp({ push });
  owner = test.owner;
  project = await test.newProject("Website Klien");
  budi = await test.invite("Budi", { role: "member" });
  client = await test.invite("Klien", { role: "client", projectIds: [project] });
  ids = Object.fromEntries(Object.entries(await test.people()).map(([name, p]) => [name, p.id]));
}, 60_000);
afterAll(() => test.close());
beforeEach(async () => {
  // Senin 10:00 WIB.
  at("2026-12-21T03:00:00Z");
  await test.handle.db.delete(tasks);
  await test.handle.db.delete(jobRuns);
  await test.handle.db.delete(pushDevices);
  sent.length = 0;
  broken.clear();
});

describe("sandi notifikasi", () => {
  it("sama persis dengan contoh di RFC 8291", () => {
    const out = encrypt(
      "When I grow up, I want to be a watermelon",
      {
        p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
        auth: "BTBZMqHH6r4Tts7J_aSIgg",
      },
      { privateKey: Buffer.from("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw", "base64url"), salt: Buffer.from("DGv6ra1nlYgDCS1FRnbzlw", "base64url") },
    );
    expect(out.toString("base64url")).toBe(
      "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
    );
  });

  it("hanya mau ke layanan notifikasi browser", () => {
    for (const url of ["https://fcm.googleapis.com/fcm/send/a", "https://web.push.apple.com/a", "https://updates.push.services.mozilla.com/a", "https://wns2-sg2p.notify.windows.com/w/?token=a"])
      expect(isPushService(url), url).toBe(true);
    for (const url of ["http://fcm.googleapis.com/a", "https://fcm.googleapis.com:8443/a", "https://localhost/a", "https://10.0.0.1/a", "https://jahatgoogleapis.com/a", "https://googleapis.com.jahat.test/a", "https://a@fcm.googleapis.com/a", "x"])
      expect(isPushService(url), url).toBe(false);
  });
});

describe("pengirim", () => {
  const key = newPushKey();
  const { endpoint, keys } = device("x");
  const message = { title: "Halo", body: "", link: "/", tag: "x" };
  const send = (fresh = false) => openPush("https://karsa.contoh.test")(key, { endpoint, ...keys }, message, 300, fresh);
  const answer = (...codes: (number | null)[]) => {
    const calls = vi.fn(async (_url: string, _init: RequestInit) => {
      const code = codes.shift();
      if (!code) throw new Error("putus");
      return new Response(null, { status: code });
    });
    vi.stubGlobal("fetch", calls);
    return calls;
  };
  afterEach(() => vi.unstubAllGlobals());

  it("menandatangani kirimannya dengan kunci server", async () => {
    const calls = answer(201);
    expect(await send()).toBe("terkirim");
    const headers = calls.mock.calls[0]![1].headers as Record<string, string>;
    expect(headers).toMatchObject({ TTL: "300", Urgency: "high", "Content-Encoding": "aes128gcm" });
    const [, head, claims, signature, k] = headers.Authorization!.match(/^vapid t=(.+)\.(.+)\.(.+), k=(.+)$/)!;
    expect(k).toBe(publicKeyOf(key));
    expect(JSON.parse(Buffer.from(claims!, "base64url").toString())).toMatchObject({ aud: "https://fcm.googleapis.com", sub: "https://karsa.contoh.test" });
    const { d: _, ...open } = JSON.parse(key) as JsonWebKey;
    const publicKey = createPublicKey({ key: open, format: "jwk" });
    expect(verify("sha256", Buffer.from(`${head}.${claims}`), { key: publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(signature!, "base64url"))).toBe(true);
  });

  it("mencoba sekali lagi kalau gangguannya sesaat, dan tahu kalau izinnya dicabut", async () => {
    expect(answer(null, 201) && (await send())).toBe("terkirim");
    expect(answer(503, 201) && (await send())).toBe("terkirim");
    expect(answer(410) && (await send())).toBe("hilang");
    answer(503, 503);
    await expect(send()).rejects.toThrow("menolak (503)");
    answer(403);
    await expect(send()).rejects.toThrow("menolak (403)");
  });

  it("menunggu alamat yang baru dibuat sampai dikenal layanannya", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    try {
      const late = answer(404, 410, 201);
      const done = send(true);
      await vi.runAllTimersAsync();
      expect(await done).toBe("terkirim");
      expect(late).toHaveBeenCalledTimes(3);
      answer(404, 404, 404, 404, 404);
      const never = send(true);
      await vi.runAllTimersAsync();
      expect(await never).toBe("hilang");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("menyalakan di perangkat", () => {
  const saved = () => test.handle.db.select().from(pushDevices);

  it("langsung mengirim satu percobaan, dan kuncinya tetap sama", async () => {
    const { key } = await budi.ok<{ key: string }>("GET", "/api/me/push");
    expect(Buffer.from(key, "base64url")).toHaveLength(65);
    expect(await owner.ok("GET", "/api/me/push")).toEqual({ key });
    await budi.ok("PUT", "/api/me/push", { ...device("hp"), greet: true });
    expect(titles()).toEqual(["hp: Pengingat sudah menyala"]);
    // Dibuka lagi: alamatnya diperbarui tanpa percobaan, dan tetap satu baris.
    await budi.ok("PUT", "/api/me/push", device("hp-baru"));
    expect(sent).toHaveLength(1);
    expect((await saved()).map((d) => d.endpoint)).toEqual(["https://fcm.googleapis.com/fcm/send/hp-baru"]);
    await budi.ok("DELETE", "/api/me/push");
    expect(await saved()).toEqual([]);
  });

  it("tidak disimpan kalau percobaannya gagal, alamatnya asing, atau bukan anggota tim", async () => {
    broken.set("mati", "gagal").set("dicabut", "hilang");
    for (const name of ["mati", "dicabut"]) expect((await budi.fails("PUT", "/api/me/push", { ...device(name), greet: true }))[0]).toBe(502);
    expect((await budi.fails("PUT", "/api/me/push", { ...device("x"), endpoint: "https://127.0.0.1/x" }))[0]).toBe(400);
    expect((await budi.fails("PUT", "/api/me/push", { ...device("x"), keys: { p256dh: "a", auth: "b" } }))[0]).toBe(400);
    expect((await client.fails("PUT", "/api/me/push", device("x")))[0]).toBe(403);
    expect(await saved()).toEqual([]);
  });

  it("berhenti begitu keluar, dan perangkat yang dipakai orang lain ikut orang itu", async () => {
    const laptop = test.session();
    await laptop.ok("POST", "/api/auth/login", { email: "budi@contoh.test", password: PASSWORD });
    const same = device("laptop");
    await laptop.ok("PUT", "/api/me/push", same);
    await owner.ok("PUT", "/api/me/push", same);
    expect((await saved()).map((d) => d.userId)).toEqual([ids.Andi]);
    await laptop.ok("PUT", "/api/me/push", same);
    await laptop.ok("POST", "/api/auth/logout");
    expect(await saved()).toEqual([]);
  });
});

describe("sesi yang mau mulai", () => {
  beforeEach(() => budi.ok("PUT", "/api/me/push", device("hp")));

  it("diingatkan sekali, 5 menit sebelumnya, dan lagi kalau sesinya dipindah", async () => {
    const task = await test.newTask(owner, project, { title: "Desain brosur" });
    const block = await plan(task, "2026-12-21", "10:10", "12:00");
    await plan(task, "2026-12-21", "10:10", "11:00", ids.Andi);
    at("2026-12-21T03:04:00Z");
    await run();
    expect(sent).toEqual([]);
    at("2026-12-21T03:05:30Z");
    await run();
    await run();
    at("2026-12-21T03:06:30Z");
    await run();
    expect(sent).toEqual([
      { to: "hp", title: "Desain brosur mulai 5 menit lagi", body: "10:10–12:00", link: `/proyek/${project}?tugas=${task}`, tag: `sesi-${block.id}`, ttl: 300 },
    ]);
    await owner.ok("PATCH", `/api/blocks/${block.id}`, { start: "10:08", end: "11:00" });
    await run();
    expect(titles().at(-1)).toBe("hp: Desain brosur mulai 2 menit lagi");
    expect(sent).toHaveLength(2);
  });

  it("tetap menyusul sampai jam mulainya, lalu diam", async () => {
    const task = await test.newTask(owner, project, { title: "Foto" });
    await plan(task, "2026-12-21", "10:00", "11:00");
    at("2026-12-21T03:01:00Z");
    await run();
    expect(sent).toEqual([]);
    at("2026-12-21T03:00:40Z");
    await run();
    expect(titles()).toEqual(["hp: Foto mulai sekarang"]);
  });

  it("mengenali sesi lewat tengah malam", async () => {
    const task = await test.newTask(owner, project, { title: "Jaga server" });
    await plan(task, "2026-12-22", "00:02", "01:00");
    at("2026-12-21T16:57:00Z");
    await run();
    expect(titles()).toEqual(["hp: Jaga server mulai 5 menit lagi"]);
  });

  it("tidak mengganggu kalau tugasnya selesai, orangnya izin, atau sesi masuknya habis", async () => {
    const done = await test.newTask(owner, project, { title: "Selesai" });
    await plan(done, "2026-12-21", "10:03", "11:00");
    const { columns } = await owner.ok<{ columns: { id: string; isDone: boolean }[] }>("GET", `/api/projects/${project}`);
    await owner.ok("PATCH", `/api/tasks/${done}`, { columnId: columns.find((c) => c.isDone)!.id });
    await run();
    expect(sent).toEqual([]);

    const task = await test.newTask(owner, project, { title: "Foto" });
    await plan(task, "2026-12-22", "10:03", "11:00");
    await plan(task, "2027-01-21", "10:03", "11:00");
    const [type] = await owner.ok<{ id: string }[]>("GET", "/api/leave-types");
    await owner.ok("POST", "/api/leaves", { userId: ids.Budi, leaveTypeId: type!.id, startDate: "2026-12-22", endDate: "2026-12-22", reason: "Sakit" });
    at("2026-12-22T03:00:00Z");
    await run();
    at("2027-01-21T03:00:00Z");
    await run();
    expect(sent).toEqual([]);
  });

  it("menghapus perangkat yang izinnya dicabut, dan kegagalan satu perangkat tidak menahan yang lain", async () => {
    await owner.ok("PUT", "/api/me/push", device("laptop"));
    const task = await test.newTask(owner, project, { title: "Rapat" });
    await plan(task, "2026-12-21", "10:03", "11:00");
    await plan(task, "2026-12-21", "10:03", "11:00", ids.Andi);
    broken.set("hp", "hilang").set("laptop", "gagal");
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await run();
    expect(log).toHaveBeenCalledTimes(1);
    log.mockRestore();
    expect((await test.handle.db.select().from(pushDevices)).map((d) => d.userId)).toEqual([ids.Andi]);
  });
});

describe("tenggat hari ini", () => {
  beforeEach(() => budi.ok("PUT", "/api/me/push", device("hp")));
  const due = (title: string, dueDate: string, assigneeIds = [ids.Budi!]) => test.newTask(owner, project, { title, dueDate, assigneeIds });

  it("dikirim sekali di pagi hari, juga di hari libur", async () => {
    // Minggu, 27 Desember.
    const task = await due("Cetak spanduk", "2026-12-27");
    await due("Sudah lewat", "2026-12-20");
    await due("Masih lama", "2026-12-28");
    await due("Punya orang lain", "2026-12-27", [ids.Andi!]);
    at("2026-12-27T00:59:00Z");
    await run();
    expect(sent).toEqual([]);
    at("2026-12-27T01:00:00Z");
    await run();
    at("2026-12-27T01:01:00Z");
    await run();
    expect(sent).toEqual([
      { to: "hp", title: "Cetak spanduk tenggatnya hari ini", body: "Website Klien", link: `/proyek/${project}?tugas=${task}`, tag: "tenggat-2026-12-27", ttl: 14_400 },
    ]);
  });

  it("digabung jadi satu, dan tugas yang cuma dijadwalkan ikut terhitung", async () => {
    await due("Satu", "2026-12-21");
    await due("Dua", "2026-12-21");
    const planned = await due("Tiga", "2026-12-21", []);
    await plan(planned, "2026-12-21", "15:00", "16:00");
    at("2026-12-21T01:30:00Z");
    await run();
    expect(sent).toMatchObject([{ title: "3 tugas tenggatnya hari ini", body: "Satu, Dua, dan 1 lainnya", link: "/tugas-saya" }]);
  });

  it("tidak menyusul kalau sudah siang", async () => {
    await due("Satu", "2026-12-21");
    at("2026-12-21T05:00:00Z");
    await run();
    expect(sent).toEqual([]);
  });
});
