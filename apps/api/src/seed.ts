/** Mengisi data contoh untuk mencoba aplikasi. Hanya mau jalan di database yang masih kosong. */
import { addDays, lateMinutes, localDate, toMinutes, weekday, zonedToDate, type Priority, type RepeatInput, type TaskInput, type WorkMode } from "@karsa/shared";
import { asc, eq } from "drizzle-orm";
import { getSettings, loadUsers, type Ctx, type User } from "./context.ts";
import { openDb } from "./db.ts";
import { env } from "./env.ts";
import { attendance, columns, holidays, leaves, timeEntries, users, workBlocks } from "./schema.ts";
import * as accounts from "./services/accounts.ts";
import * as projects from "./services/projects.ts";
import * as relations from "./services/relations.ts";
import * as roles from "./services/roles.ts";
import * as tasks from "./services/tasks.ts";

const PASSWORD = "karsa-demo-123";
if (env.appUrl.startsWith("https://")) {
  console.error("Data contoh hanya untuk komputer sendiri: kata sandi akunnya tertulis di kode, jadi diketahui umum.");
  process.exit(1);
}
const { db, close } = await openDb({ url: env.databaseUrl, dataDir: env.dataDir });
if ((await accounts.appState(db, null)).ready) {
  console.error("Database ini sudah berisi. Data contoh hanya untuk database kosong.");
  await close();
  process.exit(1);
}

const now = new Date();
const joined = new Date(now.getTime() - 75 * 86_400_000);
const mail = (name: string) => `${name.split(" ")[0]!.toLowerCase()}@contoh.test`;

await accounts.setup(db, { workspaceName: "Studio Contoh", name: "Andi Pratama", email: "andi@contoh.test", password: PASSWORD }, joined);
const userByEmail = async (email: string) => (await loadUsers(db, eq(users.email, email)))[0]!;
const owner = await userByEmail("andi@contoh.test");
const as = (user: User, at = now): Ctx => ({ db, user, now: at });

async function join(name: string, invite: object): Promise<User> {
  const { token } = await accounts.createInvite(as(owner, joined), invite);
  await accounts.acceptInvite(db, token, { name, email: mail(name), password: PASSWORD }, joined);
  return userByEmail(mail(name));
}
const sari = await join("Sari Wulandari", { role: "admin" });
const budi = await join("Budi Santoso", { role: "member" });
const dewi = await join("Dewi Lestari", { role: "member" });
const rizky = await join("Rizky Ramadhan", { role: "member" });
const maya = await join("Maya Putri", { role: "member" });

const label = async (name: string, color: string) => (await projects.createLabel(as(owner), { name, color })).id;
const [desain, konten, bug, klien] = [
  await label("Desain", "purple"),
  await label("Konten", "teal"),
  await label("Bug", "red"),
  await label("Permintaan klien", "orange"),
];

const today = localDate(now, "Asia/Jakarta");
interface Sample {
  title: string;
  /** Urutan kolom; null = backlog. */
  col: 0 | 1 | 2 | 3 | null;
  who?: User[];
  from?: number;
  to?: number;
  priority?: Priority;
  labels?: string[];
  description?: string;
  sub?: Omit<Sample, "sub">[];
  estimate?: number;
  repeat?: RepeatInput;
}

async function addProject(input: object, samples: Sample[]) {
  const { id } = await projects.createProject(as(owner, new Date(now.getTime() - 24 * 86_400_000)), input);
  const cols = await db.select().from(columns).where(eq(columns.projectId, id)).orderBy(asc(columns.position));
  const ids: string[] = [];
  // Dibuat beberapa hari sebelum mulai dikerjakan, supaya riwayatnya tidak menumpuk di menit yang sama.
  const madeAt = (s: Sample, order: number) =>
    new Date(now.getTime() - Math.max(0.2, 2 - (s.from ?? s.to ?? -1)) * 86_400_000 + order * 13 * 60_000);
  let order = 0;
  const add = async (s: Sample, parentId?: string) => {
    const body: TaskInput = {
      title: s.title,
      columnId: s.col === null ? null : cols[s.col]!.id,
      description: s.description ?? "",
      priority: s.priority ?? "none",
      startDate: s.from === undefined ? null : addDays(today, s.from),
      dueDate: s.to === undefined ? null : addDays(today, s.to),
      assigneeIds: (s.who ?? []).map((u) => u.id),
      labelIds: s.labels ?? [],
      estimateMin: s.estimate ?? null,
      repeat: s.repeat ?? null,
      ...(parentId ? { parentId } : {}),
    };
    return (await tasks.createTask(as(sari, madeAt(s, order++)), id, body)).id;
  };
  for (const s of samples) {
    const taskId = await add(s);
    ids.push(taskId);
    for (const child of s.sub ?? []) await add(child, taskId);
  }
  return { id, ids };
}

const web = await addProject(
  { name: "Website Kopi Senja", key: "KOPI", color: "orange", description: "Website baru untuk kedai Kopi Senja: menu, lokasi, dan pemesanan." },
  [
    { title: "Kumpulkan foto menu dan logo", col: 3, who: [maya], from: -20, to: -15, labels: [konten] },
    { title: "Susun peta halaman", col: 3, who: [sari], from: -18, to: -14 },
    {
      title: "Desain halaman depan",
      col: 2,
      who: [dewi, maya],
      from: -12,
      to: 1,
      priority: "high",
      labels: [desain],
      description: "Tiga pilihan arah desain, lalu dipilih bersama klien.",
      sub: [
        { title: "Sketsa tiga arah", col: 3, who: [dewi], to: -7 },
        { title: "Versi HP", col: 1, who: [dewi], to: 1 },
        { title: "Pilih foto utama", col: 0, who: [maya], to: 2 },
      ],
    },
    { title: "Bangun halaman menu", col: 1, who: [budi], from: -5, to: 4, priority: "medium", estimate: 960 },
    { title: "Formulir pemesanan lewat WhatsApp", col: 1, who: [budi, rizky], from: -2, to: 8, priority: "high", labels: [klien], estimate: 600 },
    { title: "Peta lokasi tidak muncul di iPhone", col: 1, who: [rizky], from: -4, to: -1, priority: "urgent", labels: [bug] },
    { title: "Tulis cerita kedai", col: 0, who: [maya], from: 2, to: 9, labels: [konten] },
    { title: "Uji coba di beberapa HP", col: 0, who: [rizky], from: 9, to: 13 },
    { title: "Serah terima ke klien", col: 0, who: [owner, sari], from: 14, to: 15, priority: "medium" },
    { title: "Program poin pelanggan", col: null, labels: [klien] },
    { title: "Versi bahasa Inggris", col: null },
  ],
);
await addProject({ name: "Aplikasi Gudang", key: "GDG", color: "blue", description: "Pencatatan barang masuk dan keluar." }, [
  { title: "Wawancara tim gudang", col: 3, who: [sari], from: -10, to: -8 },
  { title: "Rancang alur barang masuk", col: 2, who: [dewi, sari], from: -7, to: 2, labels: [desain] },
  { title: "Pindai barcode dari kamera", col: 1, who: [rizky], from: -3, to: 6, priority: "high" },
  { title: "Laporan stok bulanan", col: 0, who: [budi], from: 5, to: 12 },
  { title: "Cetak label rak", col: 0, from: 10, to: 14, priority: "low" },
]);
await addProject({ name: "Konten Januari", key: "KJAN", color: "teal" }, [
  { title: "Rencana 12 posting", col: 1, who: [maya], from: -1, to: 3, labels: [konten] },
  { title: "Laporan mingguan ke klien", col: 0, who: [sari], to: 5, repeat: { every: 1, unit: "week" }, estimate: 60 },
  { title: "Rekam video proses kerja", col: 0, who: [maya, dewi], from: 5, to: 7 },
  { title: "Jadwalkan posting minggu pertama", col: 0, who: [maya], from: 8, to: 8 },
]);

const hoursAgo = (hours: number) => new Date(now.getTime() - hours * 3_600_000);
const hendra = await join("Hendra Wijaya", { role: "client", projectIds: [web.id] });
const [design, order] = [web.ids[2]!, web.ids[4]!];
await tasks.addComment(as(dewi, hoursAgo(20)), design, { body: "Arah kedua paling kuat menurutku. Fotonya masih perlu diganti." });
await tasks.addComment(as(sari, hoursAgo(6)), design, { body: "Tiga pilihan desain sudah siap dilihat, Pak Hendra.", visibleToClient: true });
await tasks.addComment(as(hendra, hoursAgo(3)), design, { body: "Saya suka yang kedua. Warnanya bisa lebih hangat?" });
await tasks.addComment(as(budi, hoursAgo(1)), order, { body: "Pesan WhatsApp-nya sudah terkirim di Android, iPhone dicek besok." });
await projects.updateProject(as(owner), web.id, { isPublic: true });
await roles.createRole(as(owner), {
  name: "Koordinator",
  permissions: ["projects.create", "projects.manage", "tasks.edit", "comments.write", "time.team", "attendance.view", "leaves.decide"],
});

// Uji coba menunggu halaman menu dan formulir pemesanan; serah terima menunggu uji coba.
const [menu, trial, handover] = [web.ids[3]!, web.ids[7]!, web.ids[8]!];
for (const [taskId, waitsFor] of [
  [trial, menu],
  [trial, order],
  [handover, trial],
] as const)
  await relations.addLink(as(sari), taskId, { type: "blocked_by", taskId: waitsFor });

const worked: [User, string, number, number, string][] = [
  [budi, menu, 1, 150, "Daftar menu dan foto"],
  [budi, menu, 2, 210, "Kerangka halaman"],
  [budi, order, 1, 95, ""],
  [rizky, order, 2, 120, "Format pesan WhatsApp"],
  [dewi, design, 1, 180, "Arah kedua"],
  [dewi, design, 3, 240, ""],
  [maya, design, 2, 75, "Pilih foto"],
];
await db.insert(timeEntries).values(
  worked.map(([user, taskId, back, minutes, note]) => ({
    userId: user.id,
    taskId,
    date: addDays(today, -back),
    minutes,
    note,
    createdAt: now,
  })),
);

// Rencana per jam mulai hari ini. Dua jadwal Budi sengaja bertumpuk, supaya tandanya kelihatan.
const planned: [User, string, number, string, string][] = [
  [budi, menu, 0, "09:00", "11:30"],
  [budi, order, 0, "11:00", "12:00"],
  [budi, order, 1, "13:00", "15:30"],
  [dewi, design, 0, "09:30", "12:00"],
  [dewi, design, 1, "09:00", "11:00"],
  [sari, design, 0, "13:00", "13:45"],
  [owner, menu, 0, "10:00", "10:30"],
  [owner, design, 0, "14:00", "15:00"],
];
await db.insert(workBlocks).values(
  planned.map(([user, taskId, ahead, start, end]) => ({ userId: user.id, taskId, date: addDays(today, ahead), startMin: toMinutes(start), endMin: toMinutes(end), createdAt: now })),
);

const settings = await getSettings(db);
const staff = [owner, sari, budi, dewi, rizky, maya];
const holiday = [2, 3, 4, 5, 6].map((n) => addDays(today, -n)).find((d) => settings.workDays.includes(weekday(d)))!;
// Bisa jatuh di hari libur nasional yang sudah terisi sendiri.
await db.insert(holidays).values({ date: holiday, name: "Libur bersama (contoh)" }).onConflictDoNothing();
const nextWorkday = [1, 2, 3, 4].map((n) => addDays(today, n)).find((d) => settings.workDays.includes(weekday(d)))!;
const sick = [7, 8, 9, 10].map((n) => addDays(today, -n)).find((d) => settings.workDays.includes(weekday(d)))!;
await db.insert(leaves).values([
  { userId: rizky.id, leaveTypeId: "sakit", type: "sakit", startDate: sick, endDate: sick, reason: "Demam", status: "approved", decidedBy: sari.id, createdAt: now },
  { userId: maya.id, leaveTypeId: "cuti", type: "cuti", startDate: nextWorkday, endDate: addDays(nextWorkday, 1), reason: "Acara keluarga", status: "pending", createdAt: now },
]);

const MODES: WorkMode[] = ["kantor", "kantor", "kantor", "wfh", "kantor", "luar"];
const rows: (typeof attendance.$inferInsert)[] = [];
for (let back = 45; back >= 0; back--) {
  const day = addDays(today, -back);
  if (!settings.workDays.includes(weekday(day)) || day === holiday) continue;
  staff.forEach((user, i) => {
    // Angka acak yang selalu sama, supaya contohnya bervariasi tapi bisa diulang.
    const roll = (back * 37 + i * 61) % 100;
    if ((user === rizky && day === sick) || roll < 3 || (back === 0 && i % 3 === 2)) return;
    const minute = 38 + (roll % 40);
    const start = zonedToDate(day, `${minute >= 60 ? "09" : "08"}:${String(minute % 60).padStart(2, "0")}`, settings.timezone);
    if (start > now) return;
    const end = zonedToDate(day, `17:${String((roll * 7) % 60).padStart(2, "0")}`, settings.timezone);
    rows.push({
      userId: user.id,
      date: day,
      mode: MODES[(back + i) % MODES.length]!,
      checkInAt: start,
      checkOutAt: back === 0 || roll > 96 ? null : end,
      lateMin: lateMinutes(start, settings),
    });
  });
}
await db.insert(attendance).values(rows);

console.log(`Data contoh siap. Semua akun memakai kata sandi: ${PASSWORD}
  Pemilik  andi@contoh.test
  Admin    sari@contoh.test
  Anggota  budi@contoh.test, dewi@contoh.test, rizky@contoh.test, maya@contoh.test
  Klien    hendra@contoh.test`);
await close();
