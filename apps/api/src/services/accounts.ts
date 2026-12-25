import {
  acceptInviteInput,
  inviteInput,
  loginInput,
  setupInput,
  settingsInput,
  tokenInput,
  updateMeInput,
  updateMemberInput,
  type ApiToken,
  type AppState,
  type Holiday,
  type Invite,
  type Me,
  type Member,
  type Person,
  type Settings,
} from "@karsa/shared";
import { and, asc, count, eq, gt, inArray, lt, notInArray } from "drizzle-orm";
import { getSettings, isAdmin, isStaff, projectScope, requireAdmin, requireStaff, type Ctx, type User } from "../context.ts";
import type { Db } from "../db.ts";
import { AppError, forbidden, notFound, parse } from "../lib/errors.ts";
import { publish } from "../lib/events.ts";
import { hashSecret, newSecret } from "../lib/ids.ts";
import { hashPassword, verifyPassword } from "../lib/password.ts";
import {
  apiTokens,
  holidays,
  invites,
  projectMembers,
  projects,
  sessions,
  settings,
  taskAssignees,
  tasks,
  users,
} from "../schema.ts";

export const SESSION_DAYS = 30;
const INVITE_DAYS = 7;
const DAY_MS = 86_400_000;

const toMe = (u: User): Me => ({ id: u.id, name: u.name, email: u.email, role: u.role, tracked: u.tracked });

export async function appState(db: Db, user: User | null): Promise<AppState> {
  const [row] = await db.select().from(settings).where(eq(settings.id, 1));
  return { ready: Boolean(row), workspaceName: row?.workspaceName ?? "Karsa", me: user ? toMe(user) : null };
}

export async function createSession(db: Db, userId: string, now: Date): Promise<string> {
  await db.delete(sessions).where(lt(sessions.expiresAt, now));
  const token = newSecret();
  await db
    .insert(sessions)
    .values({ tokenHash: hashSecret(token), userId, expiresAt: new Date(now.getTime() + SESSION_DAYS * DAY_MS) });
  return token;
}

export async function userFromSession(db: Db, token: string, now: Date): Promise<User | null> {
  const [row] = await db
    .select({ user: users })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.tokenHash, hashSecret(token)), gt(sessions.expiresAt, now), eq(users.active, true)));
  return row?.user ?? null;
}

export async function endSession(db: Db, token: string): Promise<void> {
  await db.delete(sessions).where(eq(sessions.tokenHash, hashSecret(token)));
}

export async function userFromApiToken(db: Db, token: string, now: Date): Promise<User | null> {
  const [row] = await db
    .select({ user: users, id: apiTokens.id })
    .from(apiTokens)
    .innerJoin(users, eq(users.id, apiTokens.userId))
    .where(and(eq(apiTokens.tokenHash, hashSecret(token)), eq(users.active, true)));
  if (!row) return null;
  await db.update(apiTokens).set({ lastUsedAt: now }).where(eq(apiTokens.id, row.id));
  return row.user;
}

/** Akun pertama jadi pemilik. Setelah itu orang hanya bisa masuk lewat undangan. */
export async function setup(db: Db, input: unknown, now: Date): Promise<string> {
  const data = parse(setupInput, input);
  const passwordHash = await hashPassword(data.password);
  const userId = await db.transaction(async (tx) => {
    // Baris id=1 hanya bisa dibuat sekali, jadi dua orang tidak bisa sama-sama jadi pemilik.
    const created = await tx
      .insert(settings)
      .values({ id: 1, workspaceName: data.workspaceName })
      .onConflictDoNothing()
      .returning({ id: settings.id });
    if (!created.length) throw new AppError(409, "Aplikasi sudah disiapkan, silakan masuk");
    const [user] = await tx
      .insert(users)
      .values({ name: data.name, email: data.email, passwordHash, role: "owner", createdAt: now })
      .returning({ id: users.id });
    return user!.id;
  });
  return createSession(db, userId, now);
}

const failures = new Map<string, { count: number; until: number }>();
const MAX_FAILURES = 8;
const LOCK_MS = 15 * 60_000;
let decoyHash: Promise<string> | null = null;

export async function login(db: Db, input: unknown, ip: string, now: Date): Promise<string> {
  const data = parse(loginInput, input);
  const key = `${ip}|${data.email}`;
  const failed = failures.get(key);
  if (failed && failed.until < now.getTime()) failures.delete(key);
  else if (failed && failed.count >= MAX_FAILURES)
    throw new AppError(429, "Terlalu banyak percobaan. Coba lagi 15 menit lagi.");

  const [user] = await db.select().from(users).where(eq(users.email, data.email));
  // Tetap menghitung walau email tidak ada, supaya lamanya jawaban tidak membocorkan email terdaftar.
  decoyHash ??= hashPassword(newSecret());
  const ok = await verifyPassword(data.password, user?.passwordHash ?? (await decoyHash));
  if (!user || !ok || !user.active) {
    if (failures.size > 10_000) failures.clear();
    failures.set(key, { count: (failures.get(key)?.count ?? 0) + 1, until: now.getTime() + LOCK_MS });
    throw new AppError(401, "Email atau kata sandi salah");
  }
  failures.delete(key);
  return createSession(db, user.id, now);
}

export async function updateMe(ctx: Ctx, input: unknown): Promise<Me> {
  const data = parse(updateMeInput, input);
  const patch: Partial<User> = {};
  if (data.name) patch.name = data.name;
  if (data.newPassword) {
    if (!(await verifyPassword(data.currentPassword ?? "", ctx.user.passwordHash)))
      throw new AppError(400, "Kata sandi sekarang salah");
    patch.passwordHash = await hashPassword(data.newPassword);
  }
  if (!Object.keys(patch).length) return toMe(ctx.user);
  const [user] = await ctx.db.update(users).set(patch).where(eq(users.id, ctx.user.id)).returning();
  publish({ type: "workspace" });
  return toMe(user!);
}

/** Nama yang boleh dilihat. Klien tidak melihat klien lain. */
export async function listPeople(ctx: Ctx): Promise<Person[]> {
  const rows = await ctx.db.select().from(users).orderBy(asc(users.name));
  return rows
    .filter((u) => isStaff(ctx.user) || isStaff(u) || u.id === ctx.user.id)
    .map(({ id, name, role, active }) => ({ id, name, role, active }));
}

export async function listMembers(ctx: Ctx): Promise<Member[]> {
  requireStaff(ctx);
  const [people, access] = await Promise.all([
    ctx.db.select().from(users).orderBy(asc(users.createdAt)),
    ctx.db.select().from(projectMembers),
  ]);
  return people.map((u) => ({
    id: u.id,
    name: u.name,
    email: u.email,
    role: u.role,
    active: u.active,
    tracked: u.tracked,
    allProjects: isAdmin(u) || (u.role === "member" && u.allProjects),
    projectIds: access.filter((a) => a.userId === u.id).map((a) => a.projectId),
    createdAt: u.createdAt.toISOString(),
  }));
}

async function existingProjectIds(db: Db, ids: string[]): Promise<string[]> {
  if (!ids.length) return [];
  const rows = await db.select({ id: projects.id }).from(projects).where(inArray(projects.id, ids));
  return rows.map((r) => r.id);
}

export async function createInvite(ctx: Ctx, input: unknown): Promise<{ token: string }> {
  requireAdmin(ctx);
  const data = parse(inviteInput, input);
  if (data.role === "admin" && ctx.user.role !== "owner") throw forbidden("Hanya pemilik yang bisa mengundang admin");
  if (data.email) {
    const [taken] = await ctx.db.select({ id: users.id }).from(users).where(eq(users.email, data.email));
    if (taken) throw new AppError(409, "Email itu sudah jadi anggota");
  }
  const projectIds = await existingProjectIds(ctx.db, data.projectIds);
  if (data.role === "client" && !projectIds.length) throw new AppError(400, "Pilih minimal satu proyek untuk klien");
  const token = newSecret();
  await ctx.db.insert(invites).values({
    tokenHash: hashSecret(token),
    email: data.email ?? null,
    role: data.role,
    allProjects: data.role === "client" ? false : data.allProjects,
    projectIds,
    createdBy: ctx.user.id,
    expiresAt: new Date(ctx.now.getTime() + INVITE_DAYS * DAY_MS),
  });
  publish({ type: "workspace" });
  return { token };
}

export async function listInvites(ctx: Ctx): Promise<Invite[]> {
  requireAdmin(ctx);
  const rows = await ctx.db.select().from(invites).where(gt(invites.expiresAt, ctx.now)).orderBy(asc(invites.createdAt));
  return rows.map((i) => ({ id: i.id, email: i.email, role: i.role, expiresAt: i.expiresAt.toISOString() }));
}

export async function cancelInvite(ctx: Ctx, id: string): Promise<void> {
  requireAdmin(ctx);
  await ctx.db.delete(invites).where(eq(invites.id, id));
  publish({ type: "workspace" });
}

async function findInvite(db: Db, token: string, now: Date) {
  const [row] = await db
    .select()
    .from(invites)
    .where(and(eq(invites.tokenHash, hashSecret(token)), gt(invites.expiresAt, now)));
  if (!row) throw new AppError(404, "Undangan ini sudah dipakai atau kedaluwarsa. Minta undangan baru ke admin.");
  return row;
}

export async function readInvite(db: Db, token: string, now: Date) {
  const invite = await findInvite(db, token, now);
  return { email: invite.email, role: invite.role, workspaceName: (await getSettings(db)).workspaceName };
}

export async function acceptInvite(db: Db, token: string, input: unknown, now: Date): Promise<string> {
  const data = parse(acceptInviteInput, input);
  const invite = await findInvite(db, token, now);
  if (invite.email && invite.email !== data.email) throw new AppError(400, `Undangan ini untuk ${invite.email}`);
  const passwordHash = await hashPassword(data.password);
  const userId = await db.transaction(async (tx) => {
    const used = await tx.delete(invites).where(eq(invites.id, invite.id)).returning({ id: invites.id });
    if (!used.length) throw new AppError(409, "Undangan ini sudah dipakai");
    const [user] = await tx
      .insert(users)
      .values({
        name: data.name,
        email: data.email,
        passwordHash,
        role: invite.role,
        allProjects: invite.allProjects,
        tracked: invite.role !== "client",
        createdAt: now,
      })
      .onConflictDoNothing()
      .returning({ id: users.id });
    if (!user) throw new AppError(409, "Email itu sudah terdaftar, silakan masuk");
    const projectIds = invite.allProjects ? [] : await existingProjectIds(tx, invite.projectIds);
    if (projectIds.length)
      await tx.insert(projectMembers).values(projectIds.map((projectId) => ({ projectId, userId: user.id })));
    return user.id;
  });
  publish({ type: "workspace" });
  return createSession(db, userId, now);
}

/** Untuk yang lupa kata sandi. Kata sandi sementaranya hanya terlihat sekali, untuk disampaikan admin. */
export async function resetPassword(ctx: Ctx, id: string): Promise<{ password: string }> {
  requireAdmin(ctx);
  const [member] = await ctx.db.select().from(users).where(eq(users.id, id));
  if (!member) throw notFound("Anggota");
  if (member.id === ctx.user.id) throw forbidden("Ganti kata sandimu sendiri lewat Pengaturan");
  if (member.role === "owner" || (member.role === "admin" && ctx.user.role !== "owner"))
    throw forbidden("Hanya pemilik yang bisa mengatur admin");
  return { password: await setTemporaryPassword(ctx.db, id) };
}

export async function setTemporaryPassword(db: Db, userId: string): Promise<string> {
  const password = newSecret().slice(0, 12);
  const passwordHash = await hashPassword(password);
  await db.transaction(async (tx) => {
    await tx.update(users).set({ passwordHash }).where(eq(users.id, userId));
    await tx.delete(sessions).where(eq(sessions.userId, userId));
  });
  return password;
}

export async function updateMember(ctx: Ctx, id: string, input: unknown): Promise<void> {
  requireAdmin(ctx);
  const data = parse(updateMemberInput, input);
  const [member] = await ctx.db.select().from(users).where(eq(users.id, id));
  if (!member) throw notFound("Anggota");

  const changesAccess =
    data.role !== undefined || data.active !== undefined || data.allProjects !== undefined || data.projectIds !== undefined;
  if (changesAccess) {
    if (member.id === ctx.user.id) throw forbidden("Kamu tidak bisa mengubah aksesmu sendiri");
    if (member.role === "owner") throw forbidden("Akses pemilik tidak bisa diubah");
    if (ctx.user.role !== "owner" && (member.role === "admin" || data.role === "admin"))
      throw forbidden("Hanya pemilik yang bisa mengatur admin");
  }

  const role = data.role ?? member.role;
  const allProjects = role === "client" ? false : (data.allProjects ?? (member.role === "client" ? true : member.allProjects));
  await ctx.db.transaction(async (tx) => {
    const [updated] = await tx
      .update(users)
      .set({
        role,
        allProjects,
        active: data.active ?? member.active,
        tracked: role === "client" ? false : (data.tracked ?? (member.role === "client" ? true : member.tracked)),
      })
      .where(eq(users.id, id))
      .returning();
    if (data.projectIds) {
      await tx.delete(projectMembers).where(eq(projectMembers.userId, id));
      const projectIds = await existingProjectIds(tx, data.projectIds);
      if (projectIds.length) await tx.insert(projectMembers).values(projectIds.map((projectId) => ({ projectId, userId: id })));
    }
    if (data.active === false) {
      await tx.delete(sessions).where(eq(sessions.userId, id));
      await tx.delete(apiTokens).where(eq(apiTokens.userId, id));
    }
    if (changesAccess) await dropUnreachableAssignments(tx, updated!);
  });
  publish({ type: "workspace" });
}

/** Tugas di proyek yang tidak bisa dibuka lagi dilepas, supaya tidak ada tugas yang "nyangkut". */
async function dropUnreachableAssignments(db: Db, user: User): Promise<void> {
  const mine = eq(taskAssignees.userId, user.id);
  if (!user.active || !isStaff(user)) {
    await db.delete(taskAssignees).where(mine);
    return;
  }
  const scope = await projectScope(db, user);
  if (!scope) return;
  const outside = db
    .select({ id: tasks.id })
    .from(tasks)
    .where(scope.size ? notInArray(tasks.projectId, [...scope]) : undefined);
  await db.delete(taskAssignees).where(and(mine, inArray(taskAssignees.taskId, outside)));
}

const toSettings = (s: typeof settings.$inferSelect): Settings => ({
  workspaceName: s.workspaceName,
  timezone: s.timezone,
  workStart: s.workStart,
  workEnd: s.workEnd,
  lateToleranceMin: s.lateToleranceMin,
  workDays: s.workDays,
  officeLat: s.officeLat,
  officeLng: s.officeLng,
  officeRadiusM: s.officeRadiusM,
});

export async function readSettings(ctx: Ctx): Promise<Settings> {
  requireStaff(ctx);
  return toSettings(await getSettings(ctx.db));
}

export async function updateSettings(ctx: Ctx, input: unknown): Promise<Settings> {
  requireAdmin(ctx);
  const data = parse(settingsInput, input);
  if ((data.officeLat === undefined) !== (data.officeLng === undefined) || (data.officeLat === null) !== (data.officeLng === null))
    throw new AppError(400, "Titik kantor harus lengkap");
  if (data.workDays) data.workDays = [...new Set(data.workDays)].sort();
  const current = await getSettings(ctx.db);
  if ((data.workEnd ?? current.workEnd) <= (data.workStart ?? current.workStart))
    throw new AppError(400, "Jam pulang harus setelah jam masuk");
  if (Object.keys(data).length) await ctx.db.update(settings).set(data).where(eq(settings.id, 1));
  publish({ type: "workspace" });
  publish({ type: "attendance" });
  return toSettings(await getSettings(ctx.db));
}

export async function listTokens(ctx: Ctx): Promise<ApiToken[]> {
  const rows = await ctx.db.select().from(apiTokens).where(eq(apiTokens.userId, ctx.user.id)).orderBy(asc(apiTokens.createdAt));
  return rows.map((t) => ({
    id: t.id,
    name: t.name,
    createdAt: t.createdAt.toISOString(),
    lastUsedAt: t.lastUsedAt?.toISOString() ?? null,
  }));
}

export async function createToken(ctx: Ctx, input: unknown): Promise<{ token: string }> {
  requireStaff(ctx);
  const { name } = parse(tokenInput, input);
  const [row] = await ctx.db.select({ n: count() }).from(apiTokens).where(eq(apiTokens.userId, ctx.user.id));
  if ((row?.n ?? 0) >= 20) throw new AppError(409, "Maksimal 20 kunci. Hapus yang tidak dipakai.");
  const token = `karsa_${newSecret()}`;
  await ctx.db.insert(apiTokens).values({ userId: ctx.user.id, name, tokenHash: hashSecret(token) });
  return { token };
}

export async function deleteToken(ctx: Ctx, id: string): Promise<void> {
  await ctx.db.delete(apiTokens).where(and(eq(apiTokens.id, id), eq(apiTokens.userId, ctx.user.id)));
}

export async function listHolidays(ctx: Ctx): Promise<Holiday[]> {
  requireStaff(ctx);
  return ctx.db.select().from(holidays).orderBy(asc(holidays.date));
}
