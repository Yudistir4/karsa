import type { Attachment, Leave, StorageInfo, TaskDetail, UploadTicket } from "@karsa/shared";
import { eq } from "drizzle-orm";
import { existsSync } from "node:fs";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createApp } from "./app.ts";
import { sweepFiles } from "./jobs/files.ts";
import { openStorages, type Storages } from "./lib/storage.ts";
import { attachments } from "./schema.ts";
import { startTestApp, type Session, type TestApp } from "./testing.ts";

const MB = 1024 ** 2;
const R2 = { accountId: "akun", accessKeyId: "kunci", secretAccessKey: "rahasia", bucket: "tim", endpoint: null };

let test: TestApp;
let dir: string;
let storages: Storages;
let owner: Session;
let budi: Session;
let sari: Session;
let client: Session;
let project: string;
let task: string;
let hidden: string;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "karsa-berkas-"));
  const limits = { maxFileBytes: MB, storageLimitBytes: 10 * MB, appUrl: "http://karsa.test" };
  storages = openStorages({ filesDir: dir, r2: null, ...limits });
  test = await startTestApp({ storages });
  owner = test.owner;
  project = await test.newProject("Website Klien");
  const secret = await test.newProject("Rahasia Internal");
  budi = await test.invite("Budi", { role: "member" });
  sari = await test.invite("Sari", { role: "member" });
  client = await test.invite("Klien", { role: "client", projectIds: [project] });
  task = await test.newTask(owner, project, { title: "Desain beranda" });
  hidden = await test.newTask(owner, secret, { title: "Rahasia" });
}, 60_000);

afterAll(async () => {
  await test.close();
  await rm(dir, { recursive: true, force: true });
});
afterEach(() => void vi.useRealTimers());

type Put = { url: string; headers: Record<string, string> };
const put = (target: Put, content: string | Uint8Array<ArrayBuffer>) =>
  test.app.request(target.url, { method: "PUT", headers: target.headers, body: content });
const open = async (who: Session, id: string, headers: Record<string, string> = {}, path = "file") => {
  const res = await who.send("GET", `/api/attachments/${id}/${path}`);
  expect(res.status).toBe(302);
  return test.app.request(res.headers.get("location")!, { headers });
};
const ticket = (who: Session, content: string, input: object = {}, path = `/api/tasks/${task}/attachments`) =>
  who.ok<UploadTicket>("POST", path, { name: "catatan.txt", mime: "text/plain", size: Buffer.byteLength(content), ...input });
async function upload(who: Session, content: string, input: object = {}, path?: string): Promise<Attachment> {
  const { id, file } = await ticket(who, content, input, path);
  expect((await put(file, content)).status).toBe(200);
  return who.ok<Attachment>("POST", `/api/attachments/${id}/done`);
}
const files = async (who: Session, id = task) => (await who.ok<TaskDetail>("GET", `/api/tasks/${id}`)).attachments;
const rowOf = async (id: string) => (await test.handle.db.select().from(attachments).where(eq(attachments.id, id)))[0];
const newLeave = async (who: Session, date: string) => {
  const [type] = await who.ok<{ id: string }[]>("GET", "/api/leave-types");
  return (await who.ok<Leave>("POST", "/api/leaves", { leaveTypeId: type!.id, startDate: date, endDate: date, reason: "Periksa" })).id;
};

describe("mengunggah dan membaca", () => {
  it("dari izin sampai terbaca, dengan gambar kecil", async () => {
    const input = { name: "C:\\foto\\Beranda \"baru\" é.png", mime: "image/png", size: 5, thumbSize: 3, width: 800, height: 600 };
    const { id, file, thumb } = await budi.ok<UploadTicket>("POST", `/api/tasks/${task}/attachments`, input);
    expect(await files(budi)).toEqual([]);
    expect((await put(file, "ABCDE")).status).toBe(200);
    expect((await put(thumb!, "abc")).status).toBe(200);
    const done = await budi.ok<Attachment>("POST", `/api/attachments/${id}/done`);
    expect(done).toMatchObject({ name: 'Beranda "baru" é.png', mime: "image/png", size: 5, hasThumb: true, width: 800, visibleToClient: false });
    expect(await files(owner)).toEqual([done]);

    const res = await open(sari, id);
    expect(await res.text()).toBe("ABCDE");
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(res.headers.get("content-length")).toBe("5");
    expect(res.headers.get("content-disposition")).toBe(
      `inline; filename="Beranda _baru_ _.png"; filename*=UTF-8''Beranda%20%22baru%22%20%C3%A9.png`,
    );
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("content-security-policy")).toMatch(/^sandbox; default-src 'none'/);
    const small = await open(sari, id, {}, "thumb");
    expect([await small.text(), small.headers.get("content-type")]).toEqual(["abc", "image/webp"]);
    const saved = await sari.send("GET", `/api/attachments/${id}/file?unduh=1`);
    expect(decodeURIComponent(saved.headers.get("location")!)).toContain("attachment;");
    expect(saved.headers.get("cache-control")).toBe("no-store");
  });

  it("mencatat riwayat sekali walau dipanggil bersamaan", async () => {
    const { id, file } = await ticket(budi, "isi", { name: "sekali.txt" });
    await put(file, "isi");
    await Promise.all([1, 2, 3].map(() => budi.ok("POST", `/api/attachments/${id}/done`)));
    const { activities } = await owner.ok<TaskDetail>("GET", `/api/tasks/${task}`);
    expect(activities.filter((a) => a.text === "melampirkan sekali.txt")).toHaveLength(1);
  });

  it("gambar kecil yang tidak jadi terkirim diabaikan", async () => {
    const { id, file } = await ticket(budi, "isi", { mime: "image/png", thumbSize: 10 });
    await put(file, "isi");
    expect((await budi.ok<Attachment>("POST", `/api/attachments/${id}/done`)).hasThumb).toBe(false);
    expect((await budi.fails("GET", `/api/attachments/${id}/thumb`))[0]).toBe(404);
  });

  it("belum selesai kalau isinya belum sampai, dan hanya pengunggahnya yang bisa menyelesaikan", async () => {
    const { id, file } = await ticket(budi, "isi");
    expect((await budi.fails("POST", `/api/attachments/${id}/done`))[0]).toBe(409);
    expect((await budi.fails("GET", `/api/attachments/${id}/file`))[0]).toBe(404);
    await put(file, "isi");
    expect((await owner.fails("POST", `/api/attachments/${id}/done`))[0]).toBe(404);
    expect((await rowOf(id))?.readyAt).toBeNull();
  });

  it("melayani sebagian isi untuk video dan PDF", async () => {
    const { id } = await upload(budi, "0123456789", { name: "a.pdf", mime: "application/pdf" });
    const part = await open(budi, id, { range: "bytes=2-4" });
    expect([part.status, await part.text(), part.headers.get("content-range")]).toEqual([206, "234", "bytes 2-4/10"]);
    expect(await (await open(budi, id, { range: "bytes=7-" })).text()).toBe("789");
    expect(await (await open(budi, id, { range: "bytes=-2" })).text()).toBe("89");
    const beyond = await open(budi, id, { range: "bytes=10-" });
    expect([beyond.status, beyond.headers.get("content-range")]).toEqual([416, "bytes */10"]);
    // Chrome tidak mau menampilkan PDF di dalam sandbox, tetapi sisanya tetap terkunci.
    const csp = (await open(budi, id)).headers.get("content-security-policy");
    expect(csp).toMatch(/^default-src 'none'/);
    expect(csp).not.toContain("sandbox");
  });

  it.each([
    ["logo.svg", "image/svg+xml"],
    ["halaman.html", "text/html"],
    ["data.xml", "application/xml"],
    ["aneh", "bukan jenis"],
  ])("%s selalu diunduh sebagai berkas biasa", async (name, mime) => {
    const { id, file } = await ticket(budi, "<svg/>", { name, mime });
    expect(file.headers).toEqual({ "Content-Type": "application/octet-stream" });
    await put(file, "<svg/>");
    await budi.ok("POST", `/api/attachments/${id}/done`);
    const res = await open(budi, id);
    expect(res.headers.get("content-type")).toBe("application/octet-stream");
    expect(res.headers.get("content-disposition")).toMatch(/^attachment;/);
  });
});

describe("alamat bertanda tangan", () => {
  it("menolak isi yang lebih besar, lebih kecil, atau berbeda jenis, tanpa meninggalkan sisa", async () => {
    const { id, file } = await ticket(budi, "12345");
    const { key } = (await rowOf(id))!;
    expect((await put(file, "123456")).status).toBe(413);
    expect((await put(file, "1234")).status).toBe(400);
    expect((await put({ ...file, headers: { "Content-Type": "text/html" } }, "12345")).status).toBe(400);
    expect((await put({ ...file, headers: { ...file.headers, "Content-Length": "6" } }, "12345")).status).toBe(400);
    const [folder, name] = key.split("/");
    if (existsSync(join(dir, folder!))) expect((await readdir(join(dir, folder!))).filter((f) => f.startsWith(name!))).toEqual([]);
    // Yang gagal boleh dicoba lagi selama izinnya masih berlaku.
    expect((await put(file, "12345")).status).toBe(200);
  });

  it("hanya bisa ditulis sekali, juga saat dikirim bersamaan", async () => {
    const { file } = await ticket(budi, "satu");
    const tries = await Promise.all(["satu", "duaa", "tiga"].map((content) => put(file, content)));
    expect(tries.map((r) => r.status).sort()).toEqual([200, 409, 409]);
    expect((await put(file, "lain")).status).toBe(409);
  });

  it("menolak alamat yang diubah, kedaluwarsa, atau dipakai untuk hal lain", async () => {
    const { file } = await ticket(budi, "isi");
    const changed = [
      file.url.replace("size=3", "size=300"),
      file.url.replace(/exp=\d+/, "exp=9999999999999"),
      file.url.replace("text%2Fplain", "text%2Fhtml"),
      file.url.replace("?", ".kecil?"),
      file.url.replace(/ttd=.*/, "ttd=palsu"),
      file.url.replace(/&ttd=.*/, ""),
    ];
    for (const url of changed) {
      expect(url).not.toBe(file.url);
      expect((await put({ ...file, url }, "isi")).status).toBe(403);
    }
    expect((await test.app.request(file.url)).status).toBe(403);
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 11 * 60_000 });
    expect((await put(file, "isi")).status).toBe(403);
  });

  it("tidak bisa keluar dari folder berkas", async () => {
    for (const key of ["../../rahasia", "a/../../b", "..", "/etc/passwd", "C:\\a", "a%2f..%2fb", ".env", "a//b"]) {
      const { url } = await storages.primary.uploadUrl(key, { size: 1, mime: "text/plain" });
      expect((await put({ url, headers: { "Content-Type": "text/plain" } }, "x")).status).toBeGreaterThanOrEqual(400);
      await expect(storages.primary.remove([key])).rejects.toThrow();
    }
  });
});

describe("batas", () => {
  it("menolak berkas yang terlalu besar dan yang kosong", async () => {
    const path = `/api/tasks/${task}/attachments`;
    expect(await budi.fails("POST", path, { name: "a", size: MB + 1 })).toEqual([413, "Berkas maksimal 1 MB"]);
    expect((await budi.fails("POST", path, { name: "a", size: 0 }))[0]).toBe(400);
  });

  it("menjaga jatah total walau diminta bersamaan, termasuk unggahan yang belum selesai", async () => {
    const { usedBytes, limitBytes } = await owner.ok<StorageInfo>("GET", "/api/storage");
    const room = Math.floor((limitBytes - usedBytes) / MB);
    // Dua orang, karena satu orang hanya boleh punya sepuluh unggahan yang belum selesai.
    const tries = await Promise.all(
      Array.from({ length: room + 3 }, async (_, i) => {
        const who = i % 2 ? owner : budi;
        return { who, res: await who.send("POST", `/api/tasks/${task}/attachments`, { name: "besar", size: MB }) };
      }),
    );
    const accepted = tries.filter((t) => t.res.ok);
    expect(accepted).toHaveLength(room);
    expect(tries.filter((t) => t.res.status === 409)).toHaveLength(3);
    for (const { who, res } of accepted) await who.ok("DELETE", `/api/attachments/${((await res.json()) as UploadTicket).id}`);
    // Izinnya masih bisa dipakai, jadi tempatnya baru kembali setelah sejam.
    const used = async () => (await owner.ok<StorageInfo>("GET", "/api/storage")).usedBytes;
    expect(await used()).toBe(usedBytes + room * MB);
    test.clock = new Date(test.clock.getTime() + 61 * 60_000);
    await sweepFiles({ ...test.options, now: test.clock });
    expect(await owner.ok("GET", "/api/storage")).toEqual({ driver: "disk", usedBytes: expect.any(Number), limitBytes, maxFileBytes: MB });
    expect(await used()).toBeLessThanOrEqual(usedBytes);
    expect((await budi.fails("GET", "/api/storage"))[0]).toBe(403);
  });

  it("izin yang dipakai setelah lampirannya dihapus tetap dihitung dan dibersihkan", async () => {
    const stored = async () => (await readdir(dir, { recursive: true })).length;
    const before = await stored();
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) {
      const { id, file } = await ticket(client, "selundupan");
      await client.ok("DELETE", `/api/attachments/${id}`);
      expect((await put(file, "selundupan")).status).toBe(200);
      expect((await client.fails("POST", `/api/attachments/${id}/done`))[0]).toBe(404);
      ids.push(id);
    }
    expect(await stored()).toBe(before + 3);
    // Dihapus terus pun jumlah izinnya ada batasnya.
    let last = 200;
    for (let i = 0; i < 40 && last === 200; i++) {
      const res = await client.send("POST", `/api/tasks/${task}/attachments`, { name: "a", size: 1 });
      last = res.status;
      if (last === 200) await client.ok("DELETE", `/api/attachments/${((await res.json()) as UploadTicket).id}`);
      ids.push("");
    }
    expect([last, ids.length]).toEqual([429, 31]);
    test.clock = new Date(test.clock.getTime() + 61 * 60_000);
    await sweepFiles({ ...test.options, now: test.clock });
    expect(await stored()).toBe(before);
    expect(await rowOf(ids[0]!)).toBeUndefined();
    await client.ok("POST", `/api/tasks/${task}/attachments`, { name: "a", size: 1 });
  });
});

describe("siapa boleh apa", () => {
  it("klien hanya melihat yang dibuka untuknya", async () => {
    const internal = await upload(budi, "internal", { name: "internal.txt" });
    const shared = await upload(budi, "bersama", { name: "bersama.txt", visibleToClient: true });
    const names = async () => (await files(client)).map((f) => f.name);
    expect(await names()).toContain("bersama.txt");
    expect(await names()).not.toContain("internal.txt");
    expect(await (await open(client, shared.id)).text()).toBe("bersama");
    expect(await client.fails("GET", `/api/attachments/${internal.id}/file`)).toEqual([404, "Lampiran tidak ditemukan"]);
    expect((await client.fails("DELETE", `/api/attachments/${internal.id}`))[0]).toBe(404);
    expect((await client.fails("DELETE", `/api/attachments/${shared.id}`))[0]).toBe(403);
    expect((await client.fails("PATCH", `/api/attachments/${shared.id}`, { visibleToClient: false }))[0]).toBe(403);

    await budi.ok("PATCH", `/api/attachments/${internal.id}`, { visibleToClient: true });
    await budi.ok("PATCH", `/api/attachments/${shared.id}`, { visibleToClient: false });
    expect(await names()).toContain("internal.txt");
    expect((await client.fails("GET", `/api/attachments/${shared.id}/file`))[0]).toBe(404);
  });

  it("berkas dari klien selalu terlihat klien", async () => {
    const own = await upload(client, "logo", { name: "logo.txt", visibleToClient: false });
    expect(own.visibleToClient).toBe(true);
    expect((await files(budi)).map((f) => f.id)).toContain(own.id);
    expect((await budi.fails("PATCH", `/api/attachments/${own.id}`, { visibleToClient: false }))[0]).toBe(409);
    await client.ok("DELETE", `/api/attachments/${own.id}`);
  });

  it("proyek yang tidak boleh dibuka dijawab seperti tidak ada", async () => {
    const secret = await upload(budi, "rahasia", { visibleToClient: true }, `/api/tasks/${hidden}/attachments`);
    expect(await client.fails("GET", `/api/attachments/${secret.id}/file`)).toEqual([404, "Lampiran tidak ditemukan"]);
    expect((await client.fails("POST", `/api/tasks/${hidden}/attachments`, { name: "a", size: 1 }))[0]).toBe(404);
  });

  it("menghapus: pengunggahnya atau yang mengatur komentar, dan isinya ikut hilang", async () => {
    const mine = await upload(budi, "isi");
    const { key } = (await rowOf(mine.id))!;
    expect(existsSync(join(dir, key))).toBe(true);
    expect((await sari.fails("DELETE", `/api/attachments/${mine.id}`))[0]).toBe(403);
    await owner.ok("DELETE", `/api/attachments/${mine.id}`);
    expect(existsSync(join(dir, key))).toBe(false);
    expect((await budi.fails("GET", `/api/attachments/${mine.id}/file`))[0]).toBe(404);
    expect((await files(budi)).map((f) => f.id)).not.toContain(mine.id);
    const old = await upload(budi, "lama");
    test.clock = new Date(test.clock.getTime() + 61 * 60_000);
    await budi.ok("DELETE", `/api/attachments/${old.id}`);
    expect(await rowOf(old.id)).toBeUndefined();
  });

  it("peran tanpa hak komentar tidak bisa melampirkan", async () => {
    const { id: role } = await owner.ok<{ id: string }>("POST", "/api/roles", { name: "Pembaca", permissions: [] });
    const reader = await test.invite("Pembaca", { role });
    expect((await reader.fails("POST", `/api/tasks/${task}/attachments`, { name: "a", size: 1 }))[0]).toBe(403);
    const file = await upload(budi, "isi");
    expect((await reader.fails("PATCH", `/api/attachments/${file.id}`, { visibleToClient: true }))[0]).toBe(403);
    expect(await (await open(reader, file.id)).text()).toBe("isi");
  });

  it("proyek yang diarsipkan tidak menerima lampiran baru", async () => {
    const old = await test.newProject("Proyek Lama");
    const id = await test.newTask(owner, old, { title: "Lama" });
    await owner.ok("PATCH", `/api/projects/${old}`, { archived: true });
    expect((await budi.fails("POST", `/api/tasks/${id}/attachments`, { name: "a", size: 1 }))[0]).toBe(409);
  });

  it("bukti izin hanya untuk yang mengajukan dan yang memutuskan", async () => {
    const leave = await newLeave(budi, "2026-12-28");
    const path = `/api/leaves/${leave}/attachments`;
    const proof = await upload(budi, "surat dokter", { name: "surat.txt", visibleToClient: true }, path);
    expect(proof.visibleToClient).toBe(false);
    const listed = (await owner.ok<Leave[]>("GET", "/api/leaves")).find((l) => l.id === leave)!;
    expect(listed.attachments).toEqual([proof]);
    expect(await (await open(owner, proof.id)).text()).toBe("surat dokter");
    expect(await (await open(budi, proof.id)).text()).toBe("surat dokter");
    for (const who of [sari, client]) {
      expect(await who.fails("GET", `/api/attachments/${proof.id}/file`)).toEqual([404, "Lampiran tidak ditemukan"]);
      expect((await who.fails("POST", path, { name: "a", size: 1 }))[0]).toBe(404);
      expect((await who.fails("DELETE", `/api/attachments/${proof.id}`))[0]).toBe(404);
    }
    expect((await owner.fails("PATCH", `/api/attachments/${proof.id}`, { visibleToClient: true }))[0]).toBe(400);

    await owner.ok("POST", `/api/leaves/${leave}/decide`, { approve: false });
    expect((await budi.fails("POST", path, { name: "a", size: 1 }))[0]).toBe(409);
    await upload(owner, "catatan", {}, path);
  });
});

describe("penyapu", () => {
  const sweep = (over: Partial<Storages> = {}) =>
    sweepFiles({ ...test.options, storages: { ...storages, ...over }, now: test.clock });

  it("membuang yang induknya dihapus dan yang tidak selesai setelah satu jam", async () => {
    const doomed = await test.newTask(owner, project, { title: "Dihapus" });
    const orphan = await upload(budi, "yatim", {}, `/api/tasks/${doomed}/attachments`);
    const { key } = (await rowOf(orphan.id))!;
    test.clock = new Date(test.clock.getTime() + 61 * 60_000);
    const fresh = await ticket(budi, "baru");
    const kept = await upload(budi, "tetap");
    await owner.ok("DELETE", `/api/tasks/${doomed}`);
    expect((await budi.fails("GET", `/api/attachments/${orphan.id}/file`))[0]).toBe(404);
    await owner.ok("DELETE", `/api/projects/${project}/trash`);

    await sweep();
    expect(existsSync(join(dir, key))).toBe(false);
    expect(await rowOf(orphan.id)).toBeUndefined();
    expect(await rowOf(fresh.id)).toBeDefined();

    test.clock = new Date(test.clock.getTime() + 61 * 60_000);
    await sweep();
    expect(await rowOf(fresh.id)).toBeUndefined();
    expect(await (await open(budi, kept.id)).text()).toBe("tetap");
  });

  it("satu berkas yang gagal tidak menahan yang lain, dan R2 yang tidak terpasang dilewati", async () => {
    const quiet = [vi.spyOn(console, "error"), vi.spyOn(console, "warn")].map((spy) => spy.mockImplementation(() => {}));
    const values = { userId: (await test.people()).Budi!.id, name: "x", mime: "text/plain", size: 1, createdAt: new Date("2026-12-01T00:00:00Z") };
    await test.handle.db.insert(attachments).values([
      { ...values, id: "macet", storage: "disk", key: "macet" },
      { ...values, id: "lancar", storage: "disk", key: "lancar" },
      { ...values, id: "di-r2", storage: "r2", key: "di-r2" },
    ]);
    const { disk } = storages.byKind;
    const remove = async (keys: string[]) => {
      if (keys[0] === "macet") throw new Error("disk rusak");
      await disk.remove(keys);
    };
    await sweep({ byKind: { disk: { ...disk, remove } } });
    expect([await rowOf("macet"), await rowOf("lancar"), await rowOf("di-r2")].map(Boolean)).toEqual([true, false, true]);
    expect(quiet.map((spy) => spy.mock.calls.length)).toEqual([1, 1]);
    for (const spy of quiet) spy.mockRestore();
    await test.handle.db.delete(attachments).where(eq(attachments.id, "di-r2"));
  });
});

describe("Cloudflare R2", () => {
  const limits = { maxFileBytes: MB, storageLimitBytes: MB, appUrl: "https://karsa.test" };
  const opened = openStorages({ filesDir: "", r2: R2, ...limits });

  it("jadi tempat utama kalau diisi, dan berkas lama di server tetap terjangkau", () => {
    expect(opened.primary.kind).toBe("r2");
    expect(opened.byKind.disk.kind).toBe("disk");
    expect(opened.primary.origins).toEqual(["https://akun.r2.cloudflarestorage.com"]);
  });

  it("izin mengunggah mengunci jenis dan ukuran, dan hanya hidup 10 menit", async () => {
    const { url, headers } = await opened.primary.uploadUrl("2026-12/abc", { size: 1234, mime: "image/png" });
    const { origin, pathname, searchParams } = new URL(url);
    expect(origin + pathname).toBe("https://akun.r2.cloudflarestorage.com/tim/2026-12/abc");
    expect(searchParams.get("X-Amz-SignedHeaders")).toBe("content-length;content-type;host");
    expect(searchParams.get("X-Amz-Expires")).toBe("600");
    expect(searchParams.get("X-Amz-Credential")).toMatch(/^kunci\/\d{8}\/auto\/s3\/aws4_request$/);
    expect(headers).toEqual({ "Content-Type": "image/png" });
    expect(url).not.toContain("rahasia");
    const other = await opened.primary.uploadUrl("2026-12/abc", { size: 1235, mime: "image/png" });
    expect(new URL(other.url).searchParams.get("X-Amz-Signature")).not.toBe(searchParams.get("X-Amz-Signature"));
  });

  it("izin membaca memaksa jenis dan nama berkas, dan hanya hidup 5 menit", async () => {
    const url = await opened.primary.downloadUrl("2026-12/abc", { name: "Surat (1).pdf", mime: "application/pdf", inline: false });
    const { searchParams } = new URL(url);
    expect(searchParams.get("X-Amz-Expires")).toBe("300");
    expect(searchParams.get("response-content-type")).toBe("application/pdf");
    expect(searchParams.get("response-content-disposition")).toBe(
      `attachment; filename="Surat (1).pdf"; filename*=UTF-8''Surat%20%281%29.pdf`,
    );
    expect(url).not.toContain("+");
  });

  it("alamatnya diizinkan di CSP aplikasi", async () => {
    const app = await startTestApp({ storages: opened });
    const csp = (await app.app.request("/api/health")).headers.get("content-security-policy")!;
    expect(csp).toMatch(/connect-src 'self' https:\/\/akun\.r2\.cloudflarestorage\.com;/);
    expect(csp).toMatch(/img-src [^;]*https:\/\/akun\.r2\.cloudflarestorage\.com/);
    await app.close();
  }, 60_000);

  it("perangkat menyimpan ulang halamannya setelah R2 diisi", async () => {
    const worker = async (used: Storages) => {
      const app = createApp({ db: null as never, appUrl: "http://karsa.test", storages: used });
      app.get("/sw.js", (c) => c.body("isi", 200, { "Content-Type": "text/javascript" }));
      const res = await app.request("/sw.js");
      expect(res.headers.get("content-type")).toBe("text/javascript");
      return res.text();
    };
    const before = await worker(storages);
    expect(before).toMatch(/^isi\n\/\/ default-src 'self'.*\n$/);
    expect(await worker(storages)).toBe(before);
    expect(await worker(opened)).toContain("https://akun.r2.cloudflarestorage.com");
  });
});
