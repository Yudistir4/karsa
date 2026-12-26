/** Pembantu tes: aplikasi utuh dengan database baru di memori dan jam yang bisa diatur. */
import type { Person } from "@karsa/shared";
import { createApp } from "./app.ts";
import { randomBytes } from "node:crypto";
import postgres from "postgres";
import { openDb, type DbHandle } from "./db.ts";
import { openStorages } from "./lib/storage.ts";
import type { AppOptions } from "./routes/env.ts";
import { holidays } from "./schema.ts";

export const PASSWORD = "rahasia-123";

export interface TestApp {
  handle: DbHandle;
  options: AppOptions;
  app: ReturnType<typeof createApp>;
  /** Ubah untuk memajukan waktu. Awalnya Senin 21 Des 2026, 09:05 WIB. */
  clock: Date;
  owner: Session;
  session(): Session;
  /** Undang lalu daftarkan orang baru; emailnya nama@contoh.test. */
  invite(name: string, options: object): Promise<Session>;
  /** Semua orang menurut namanya. */
  people(): Promise<Record<string, Person>>;
  newProject(name: string): Promise<string>;
  newTask(who: Session, projectId: string, body: object): Promise<string>;
  close(): Promise<void>;
}

export type Session = ReturnType<typeof createSession>;
function createSession(app: TestApp["app"]) {
  let jar = "";
  async function send(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
    const res = await app.request(path, {
      method,
      headers: { cookie: jar, "content-type": "application/json", ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const set = res.headers.get("set-cookie");
    if (set) jar = set.split(";")[0]!;
    return res;
  }
  return {
    send,
    async ok<T>(method: string, path: string, body?: unknown): Promise<T> {
      const res = await send(method, path, body);
      const data = (await res.json()) as T & { error?: string };
      if (!res.ok) throw new Error(`${method} ${path} → ${res.status} ${data.error}`);
      return data;
    },
    /** [status, pesan] dari permintaan yang seharusnya ditolak. */
    async fails(method: string, path: string, body?: unknown): Promise<[number, string]> {
      const res = await send(method, path, body);
      return [res.status, ((await res.json()) as { error: string }).error];
    },
  };
}

/**
 * Biasanya PGlite di memori. Isi TEST_PG_URL (alamat server Postgres percobaan) untuk menguji di Postgres sungguhan;
 * setiap aplikasi tes membuat database sendiri di sana dan menghapusnya lagi.
 */
export async function openTestDb(): Promise<DbHandle> {
  const server = process.env.TEST_PG_URL;
  if (!server) return openDb({});
  const name = `karsa_tes_${randomBytes(6).toString("hex")}`;
  const admin = postgres(server, { max: 1, onnotice: () => {} });
  await admin.unsafe(`create database ${name}`);
  const url = new URL(server);
  url.pathname = `/${name}`;
  const handle = await openDb({ url: url.toString() });
  return {
    db: handle.db,
    async close() {
      await handle.close();
      await admin.unsafe(`drop database ${name} with (force)`);
      await admin.end();
    },
  };
}

export async function startTestApp(overrides: Partial<AppOptions> = {}): Promise<TestApp> {
  const handle = await openTestDb();
  const test = { clock: new Date("2026-12-21T02:05:00Z") } as TestApp;
  const options: AppOptions = {
    db: handle.db,
    appUrl: "http://karsa.test",
    storages: openStorages({
      filesDir: "",
      r2: null,
      maxFileBytes: 1024 ** 2,
      storageLimitBytes: 10 * 1024 ** 2,
      appUrl: "http://karsa.test",
    }),
    now: () => test.clock,
    ...overrides,
  };
  const app = createApp(options);
  const owner = createSession(app);
  await owner.ok("POST", "/api/auth/setup", {
    workspaceName: "Tim Uji",
    name: "Andi",
    email: "andi@contoh.test",
    password: PASSWORD,
    workPlace: "campuran",
    ...(options.setupCode ? { code: options.setupCode } : {}),
  });
  // Tanggal merah sungguhan akan menggeser hitungan di tes lain. Pengisiannya diuji sendiri.
  await handle.db.delete(holidays);
  return Object.assign(test, {
    handle,
    options,
    app,
    owner,
    session: () => createSession(app),
    async invite(name: string, input: object) {
      const { url } = await owner.ok<{ url: string }>("POST", "/api/invites", input);
      const person = createSession(app);
      const email = `${name}@contoh.test`.toLowerCase();
      await person.ok("POST", `/api/invite/${url.split("/").at(-1)}`, { name, email, password: PASSWORD });
      return person;
    },
    people: async () => Object.fromEntries((await owner.ok<Person[]>("GET", "/api/people")).map((p) => [p.name, p])),
    newProject: async (name: string) => (await owner.ok<{ id: string }>("POST", "/api/projects", { name })).id,
    newTask: async (who: Session, projectId: string, body: object) =>
      (await who.ok<{ id: string }>("POST", `/api/projects/${projectId}/tasks`, body)).id,
    close: () => handle.close(),
  });
}
