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
  type Invite,
  type Me,
  type Member,
  type Person,
  type Settings,
} from "@karsa/shared";
import { and, asc, count, eq, gt, inArray, lt, notInArray } from "drizzle-orm";
import {
  accessOf,
  can,
  getSettings,
  isStaff,
  loadUser,
  loadUsers,
  outranks,
  OWNER,
  projectScope,
  requirePermission,
  requireStaff,
  withAccess,
  type Ctx,
  type RoleRow,
  type User,
} from "../context.ts";
import type { Db } from "../db.ts";
import { AppError, forbidden, notFound, parse } from "../lib/errors.ts";
import { publish } from "../lib/events.ts";
import { hashSecret, newSecret } from "../lib/ids.ts";
import { hashPassword, verifyPassword } from "../lib/password.ts";
import {
  apiTokens,
  invites,
  projectMembers,
  projects,
  roles,
  sessions,
  settings,
  taskAssignees,
  tasks,
  users,
} from "../schema.ts";

export const SESSION_DAYS = 30;
const INVITE_DAYS = 7;
const DAY_MS = 86_400_000;

const toMe = (u: User): Me => ({
  id: u.id,
  name: u.name,
  email: u.email,
  role: u.role,
  roleName: u.access.name,
  external: u.access.external,
  permissions: [...u.access.permissions],
  tracked: u.tracked,
});
export const toPerson = (u: User): Person => ({
  id: u.id,
  name: u.name,
  role: u.role,
  roleName: u.access.name,
  external: u.access.external,
  active: u.active,
});

export async function appState(db: Db, user: User | null, needsSetupCode = false): Promise<AppState> {
  const [row] = await db.select().from(settings).where(eq(settings.id, 1));
  return {
    ready: Boolean(row),
    needsSetupCode: !row && needsSetupCode,
    workspaceName: row?.workspaceName ?? "Karsa",
    me: user ? toMe(user) : null,
  };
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
    .select({ users, roles })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .innerJoin(roles, eq(roles.id, users.role))
    .where(and(eq(sessions.tokenHash, hashSecret(token)), gt(sessions.expiresAt, now), eq(users.active, true)));
  return row ? withAccess(row) : null;
}

export async function endSession(db: Db, token: string): Promise<void> {
  await db.delete(sessions).where(eq(sessions.tokenHash, hashSecret(token)));
}

export async function userFromApiToken(db: Db, token: string, now: Date): Promise<User | null> {
  const [row] = await db
    .select({ users, roles, id: apiTokens.id })
    .from(apiTokens)
    .innerJoin(users, eq(users.id, apiTokens.userId))
    .innerJoin(roles, eq(roles.id, users.role))
    .where(and(eq(apiTokens.tokenHash, hashSecret(token)), eq(users.active, true)));
  if (!row) return null;
  await db.update(apiTokens).set({ lastUsedAt: now }).where(eq(apiTokens.id, row.id));
  return withAccess(row);
}

/** Akun pertama jadi pemilik. Setelah itu orang hanya bisa masuk lewat undangan. */
export async function setup(db: Db, input: unknown, now: Date, setupCode?: string | null): Promise<string> {
  const data = parse(setupInput, input);
  if (setupCode && hashSecret(data.code ?? "") !== hashSecret(setupCode))
    throw new AppError(403, "Kode penyiapan salah. Buka lewat link yang diberikan saat aplikasi dipasang.");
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
      .values({ name: data.name, email: data.email, passwordHash, role: OWNER, createdAt: now })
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
  const patch: Partial<typeof users.$inferInsert> = {};
  if (data.name) patch.name = data.name;
  if (data.newPassword) {
    if (!(await verifyPassword(data.currentPassword ?? "", ctx.user.passwordHash)))
      throw new AppError(400, "Kata sandi sekarang salah");
    patch.passwordHash = await hashPassword(data.newPassword);
  }
  if (!Object.keys(patch).length) return toMe(ctx.user);
  const [row] = await ctx.db.update(users).set(patch).where(eq(users.id, ctx.user.id)).returning();
  publish({ type: "workspace" });
  return toMe({ ...row!, access: ctx.user.access });
}

/** Nama yang boleh dilihat. Klien tidak melihat klien lain. */
export async function listPeople(ctx: Ctx): Promise<Person[]> {
  return (await loadUsers(ctx.db)).filter((u) => isStaff(ctx.user) || isStaff(u) || u.id === ctx.user.id).map(toPerson);
}

/** Yang boleh diatur hanya orang yang aksesnya di bawah kita, jadi tidak ada yang bisa mengatur atasannya atau dirinya sendiri. */
const manageable = (ctx: Ctx, member: User) =>
  can(ctx.user, "members.manage") && member.id !== ctx.user.id && outranks(ctx.user.access, member.access);

async function requireManageable(ctx: Ctx, id: string): Promise<User> {
  requirePermission(ctx, "members.manage");
  const member = await loadUser(ctx.db, id);
  if (!member) throw notFound("Anggota");
  if (member.id === ctx.user.id) throw forbidden("Kamu tidak bisa mengatur akunmu sendiri di sini");
  if (!manageable(ctx, member)) throw forbidden("Hanya yang aksesnya lebih tinggi yang bisa mengatur orang ini");
  return member;
}

/** Peran yang mau diberikan ke orang lain. */
async function assignableRole(ctx: Ctx, id: string): Promise<RoleRow> {
  const [role] = await ctx.db.select().from(roles).where(eq(roles.id, id));
  if (!role) throw new AppError(400, "Peran itu sudah tidak ada");
  if (!outranks(ctx.user.access, accessOf(role))) throw forbidden("Kamu hanya bisa memberi peran yang aksesnya di bawah peranmu");
  return role;
}

export async function listMembers(ctx: Ctx): Promise<Member[]> {
  requireStaff(ctx);
  const [people, access] = await Promise.all([
    loadUsers(ctx.db),
    ctx.db.select().from(projectMembers),
  ]);
  people.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  return people.map((u) => ({
    ...toPerson(u),
    email: u.email,
    tracked: u.tracked,
    manageable: manageable(ctx, u),
    allProjects: can(u, "projects.all") || (isStaff(u) && u.allProjects),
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
  requirePermission(ctx, "members.manage");
  const data = parse(inviteInput, input);
  const role = await assignableRole(ctx, data.role);
  if (data.email) {
    const [taken] = await ctx.db.select({ id: users.id }).from(users).where(eq(users.email, data.email));
    if (taken) throw new AppError(409, "Email itu sudah jadi anggota");
  }
  const projectIds = await existingProjectIds(ctx.db, data.projectIds);
  if (role.external && !projectIds.length) throw new AppError(400, "Pilih minimal satu proyek untuk orang luar tim");
  const token = newSecret();
  await ctx.db.insert(invites).values({
    tokenHash: hashSecret(token),
    email: data.email ?? null,
    role: role.id,
    allProjects: !role.external && data.allProjects,
    projectIds,
    createdBy: ctx.user.id,
    expiresAt: new Date(ctx.now.getTime() + INVITE_DAYS * DAY_MS),
  });
  publish({ type: "workspace" });
  return { token };
}

export async function listInvites(ctx: Ctx): Promise<Invite[]> {
  requirePermission(ctx, "members.manage");
  const rows = await ctx.db
    .select({ invite: invites, roleName: roles.name })
    .from(invites)
    .innerJoin(roles, eq(roles.id, invites.role))
    .where(gt(invites.expiresAt, ctx.now))
    .orderBy(asc(invites.createdAt));
  return rows.map(({ invite: i, roleName }) => ({
    id: i.id,
    email: i.email,
    role: i.role,
    roleName,
    expiresAt: i.expiresAt.toISOString(),
  }));
}

export async function cancelInvite(ctx: Ctx, id: string): Promise<void> {
  requirePermission(ctx, "members.manage");
  await ctx.db.delete(invites).where(eq(invites.id, id));
  publish({ type: "workspace" });
}

async function findInvite(db: Db, token: string, now: Date) {
  const [row] = await db
    .select({ invite: invites, role: roles })
    .from(invites)
    .innerJoin(roles, eq(roles.id, invites.role))
    .where(and(eq(invites.tokenHash, hashSecret(token)), gt(invites.expiresAt, now)));
  if (!row) throw new AppError(404, "Undangan ini sudah dipakai atau kedaluwarsa. Minta undangan baru ke admin.");
  return { ...row.invite, external: row.role.external, roleName: row.role.name };
}

export async function readInvite(db: Db, token: string, now: Date) {
  const invite = await findInvite(db, token, now);
  return {
    email: invite.email,
    roleName: invite.roleName,
    external: invite.external,
    workspaceName: (await getSettings(db)).workspaceName,
  };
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
        tracked: !invite.external,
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
  await requireManageable(ctx, id);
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
  requirePermission(ctx, "members.manage");
  const data = parse(updateMemberInput, input);
  const { tracked, ...access } = data;
  const changesAccess = Object.values(access).some((v) => v !== undefined);
  // Ikut absensi atau tidak bukan soal akses, jadi boleh diatur untuk siapa pun, termasuk pemilik.
  const member = changesAccess ? await requireManageable(ctx, id) : await loadUser(ctx.db, id);
  if (!member) throw notFound("Anggota");
  const newRole = data.role && data.role !== member.role ? await assignableRole(ctx, data.role) : null;
  const external = newRole ? newRole.external : member.access.external;
  // Pindah dari orang luar jadi anggota tim: mulai dari bawaan anggota.
  const joinsTeam = member.access.external && !external;

  await ctx.db.transaction(async (tx) => {
    const [row] = await tx
      .update(users)
      .set({
        role: newRole?.id ?? member.role,
        allProjects: !external && (data.allProjects ?? (joinsTeam || member.allProjects)),
        active: data.active ?? member.active,
        tracked: !external && (tracked ?? (joinsTeam || member.tracked)),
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
    if (changesAccess) await dropUnreachableAssignments(tx, { ...row!, access: newRole ? accessOf(newRole) : member.access });
  });
  publish({ type: "workspace" });
}

/** Tugas di proyek yang tidak bisa dibuka lagi dilepas, supaya tidak ada tugas yang "nyangkut". */
export async function dropUnreachableAssignments(db: Db, user: User): Promise<void> {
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
  remindAttendance: s.remindAttendance,
  remindDue: s.remindDue,
});

export async function readSettings(ctx: Ctx): Promise<Settings> {
  requireStaff(ctx);
  return toSettings(await getSettings(ctx.db));
}

export async function updateSettings(ctx: Ctx, input: unknown): Promise<Settings> {
  const data = parse(settingsInput, input);
  const { workspaceName, remindAttendance, remindDue, ...attendanceRules } = data;
  if ([workspaceName, remindAttendance, remindDue].some((v) => v !== undefined)) requirePermission(ctx, "workspace.manage");
  if (Object.keys(attendanceRules).length) requirePermission(ctx, "attendance.settings");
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
