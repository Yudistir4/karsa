import { NATIONAL_HOLIDAYS, type Board, type PublicTimeline } from "@karsa/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getSettings } from "./context.ts";
import { holidays } from "./schema.ts";
import * as accounts from "./services/accounts.ts";
import { openTestDb, PASSWORD, startTestApp, type TestApp } from "./testing.ts";

const now = new Date("2026-12-21T02:05:00Z");
const account = { workspaceName: "Tim Baru", name: "Andi", email: "andi@contoh.test", password: PASSWORD };

// Setiap tes membuka database baru, dan itu bisa lama kalau komputernya sedang sibuk.
describe("penyiapan awal", { timeout: 60_000 }, () => {
  it("tanggal merah langsung terisi tanpa cuti bersama, dan timnya dianggap remote", async () => {
    const { db, close } = await openTestDb();
    await accounts.setup(db, account, now);
    const dates = (await db.select().from(holidays)).map((h) => h.date).sort();
    const official = Object.values(NATIONAL_HOLIDAYS).flat();
    expect(dates).toEqual(official.filter((h) => !h.joint).map((h) => h.date).sort());
    expect(dates).toContain("2026-12-25");
    expect(dates).not.toContain("2026-12-24");
    expect((await getSettings(db)).workPlace).toBe("wfh");
    await close();
  });
});

describe("kalender kerja", () => {
  let test: TestApp;
  beforeAll(async () => {
    test = await startTestApp();
  });
  afterAll(() => test.close());

  it("ikut di papan untuk anggota dan klien, juga di link klien", async () => {
    const { owner } = test;
    const projectId = await test.newProject("Situs");
    const client = await test.invite("Hendra", { role: "client", allProjects: false, projectIds: [projectId] });
    await owner.ok("POST", "/api/holidays", { date: "2026-12-25", name: "Natal" });
    const calendar = { workDays: [1, 2, 3, 4, 5], pastWorkDays: [], holidays: [{ date: "2026-12-25", name: "Natal" }] };
    for (const who of [owner, client]) expect((await who.ok<Board>("GET", `/api/projects/${projectId}`)).calendar).toEqual(calendar);
    await owner.ok("PATCH", `/api/projects/${projectId}`, { isPublic: true });
    const { publicToken } = (await owner.ok<Board>("GET", `/api/projects/${projectId}`)).project;
    const seen = await test.session().ok<PublicTimeline>("GET", `/api/public/${publicToken}`);
    expect(seen.calendar).toEqual(calendar);
  });
});
