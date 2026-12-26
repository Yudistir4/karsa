import {
  acceptInviteInput,
  addDays,
  inviteInput,
  localDate,
  loginInput,
  setupInput,
  settingsInput,
  tokenInput,
  updateMeInput,
  updateMemberInput,
  NATIONAL_HOLIDAYS,
  type ApiToken,
  type AppState,
  type Invite,
  type Me,
  type Member,
  type Person,
  type Settings,
} from "@karsa/shared";
import { and, asc, count, eq, gt, inArray, lt, notInArray } from "drizzle-orm";
import { randomBytes, timingSafeEqual } from "node:crypto";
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
import { hashSecret, newReadableSecret, newSecret } from "../lib/ids.ts";
import { hashPassword, verifyPassword } from "../lib/password.ts";
import {
  apiTokens,
  holidays,
  invites,
  notifications,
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

const attempts = new Map<string, { count: number; until: number }>();
const MAX_ATTEMPTS = 8;
/** Satu kantor biasanya keluar lewat satu alamat yang sama, jadi batas per alamat lebih longgar. */
const MAX_PER_ADDRESS = 40;
const LOCK_MS = 15 * 60_000;

/** Dihitung sebelum isinya diperiksa, supaya banyak percobaan bersamaan tidak lolos dari batasnya. */
function countAttempt(key: string, now: Date, max = MAX_ATTEMPTS): void {
  const seen = attempts.get(key);
  const used = seen && seen.until >= now.getTime() ? seen.count : 0;
  if (used >= max) throw new AppError(429, "Terlalu banyak percobaan. Coba lagi 15 menit lagi.");
  if (attempts.size > 10_000) {
    for (const [old, { until }] of attempts) if (until < now.getTime()) attempts.delete(old);
    // Masih penuh berarti sedang dibanjiri: yang paling lama dibuang, bukan semuanya.
    for (const old of attempts.keys()) {
      if (attempts.size <= 10_000) break;
      attempts.delete(old);
    }
  }
  attempts.delete(key);
  attempts.set(key, { count: used + 1, until: now.getTime() + LOCK_MS });
}

function forgiveAttempt(key: string): void {
  const seen = attempts.get(key);
  if (seen && seen.count > 1) seen.count--;
  else attempts.delete(key);
}

/** Satu pelanggan IPv6 memegang jutaan alamat, jadi yang dihitung jaringannya. */
function networkOf(ip: string): string {
  if (!ip.includes(":") || ip.includes(".")) return ip;
  const [head = "", tail] = ip.split("::");
  const parts = head.split(":").filter(Boolean);
  if (tail !== undefined) while (parts.length < 4) parts.push("0");
  return parts.slice(0, 4).join(":");
}

/** Lamanya selalu sama, jadi tidak membocorkan berapa huruf yang sudah benar. */
const sameSecret = (a: string, b: string) => timingSafeEqual(Buffer.from(hashSecret(a)), Buffer.from(hashSecret(b)));

/** Akun pertama jadi pemilik. Setelah itu orang hanya bisa masuk lewat undangan. */
export async function setup(db: Db, input: unknown, now: Date, setupCode?: string | null, ip = "?"): Promise<string> {
  const data = parse(setupInput, input);
  const alreadyDone = () => new AppError(409, "Aplikasi sudah disiapkan, silakan masuk");
  if ((await db.select({ id: settings.id }).from(settings).where(eq(settings.id, 1))).length) throw alreadyDone();
  if (setupCode) {
    const key = `${ip}|penyiapan`;
    countAttempt(key, now);
    if (!sameSecret(data.code ?? "", setupCode))
      throw new AppError(403, "Kode penyiapan salah. Buka lewat link yang diberikan saat aplikasi dipasang.");
    attempts.delete(key);
  }
  const passwordHash = await hashPassword(data.password);
  const userId = await db.transaction(async (tx) => {
    // Baris id=1 hanya bisa dibuat sekali, jadi dua orang tidak bisa sama-sama jadi pemilik.
    const created = await tx
      .insert(settings)
      .values({ id: 1, workspaceName: data.workspaceName, workPlace: data.workPlace })
      .onConflictDoNothing()
      .returning({ id: settings.id });
    if (!created.length) throw alreadyDone();
    const [user] = await tx
      .insert(users)
      .values({ name: data.name, email: data.email, passwordHash, role: OWNER, createdAt: now })
      .returning({ id: users.id });
    // Tanggal merah langsung terisi. Cuti bersama tidak, karena tiap kantor berbeda.
    const official = Object.values(NATIONAL_HOLIDAYS).flat().filter((h) => !h.joint);
    await tx.insert(holidays).values(official.map(({ date, name }) => ({ date, name })));
    return user!.id;
  });
  return createSession(db, userId, now);
}

/** Dibandingkan kalau emailnya tidak terdaftar. Isinya acak, jadi tidak ada kata sandi yang cocok. */
const DECOY_HASH = `scrypt$${randomBytes(16).toString("base64")}$${randomBytes(32).toString("base64")}`;

export async function login(db: Db, input: unknown, ip: string, now: Date): Promise<string> {
  const data = parse(loginInput, input);
  const network = networkOf(ip);
  const key = `${network}|${data.email}`;
  const addressKey = `${network}|masuk`;
  countAttempt(addressKey, now, MAX_PER_ADDRESS);
  countAttempt(key, now);
  const [user] = await db.select().from(users).where(eq(users.email, data.email));
  // Tetap menghitung walau email tidak ada, supaya lamanya jawaban tidak membocorkan email terdaftar.
  const ok = await verifyPassword(data.password, user?.passwordHash ?? DECOY_HASH);
  const wrong = () => new AppError(401, "Email atau kata sandi salah");
  if (!user || !ok || !user.active) throw wrong();
  attempts.delete(key);
  forgiveAttempt(addressKey);
  return db.transaction(async (tx) => {
    await requireSamePassword(tx, user, wrong);
    return createSession(tx, user.id, now);
  });
}

/** Kata sandinya bisa saja diganti selagi yang lama masih diperiksa. Barisnya dikunci sampai transaksinya selesai. */
async function requireSamePassword(tx: Db, user: Pick<User, "id" | "passwordHash">, wrong: () => AppError): Promise<void> {
  const [now] = await tx.select().from(users).where(eq(users.id, user.id)).for("no key update");
  if (!now?.active || now.passwordHash !== user.passwordHash) throw wrong();
}

/** Ganti kata sandi mengeluarkan semua perangkat lain dan mematikan kunci MCP. `session` = login baru untuk perangkat ini. */
export async function updateMe(ctx: Ctx, input: unknown): Promise<{ me: Me; session: string | null }> {
  const data = parse(updateMeInput, input);
  const patch: Partial<typeof users.$inferInsert> = {};
  if (data.name) patch.name = data.name;
  if (data.newPassword) {
    const key = `${ctx.user.id}|ganti-sandi`;
    countAttempt(key, ctx.now);
    if (!(await verifyPassword(data.currentPassword ?? "", ctx.user.passwordHash)))
      throw new AppError(400, "Kata sandi sekarang salah");
    attempts.delete(key);
    patch.passwordHash = await hashPassword(data.newPassword);
  }
  if (!Object.keys(patch).length) return { me: toMe(ctx.user), session: null };
  const mine = eq(users.id, ctx.user.id);
  const saved = await ctx.db.transaction(async (tx) => {
    if (patch.passwordHash)
      await requireSamePassword(tx, ctx.user, () => new AppError(409, "Kata sandinya baru saja diganti. Masuk lagi."));
    const [row] = await tx.update(users).set(patch).where(mine).returning();
    if (!patch.passwordHash) return { row: row!, session: null };
    await revokeAccess(tx, ctx.user.id);
    return { row: row!, session: await createSession(tx, ctx.user.id, ctx.now) };
  });
  publish({ type: "workspace" });
  return { me: toMe({ ...saved.row, access: ctx.user.access }), session: saved.session };
}

/** Semua yang sudah masuk, termasuk lewat kunci MCP, harus masuk ulang. */
async function revokeAccess(tx: Db, userId: string): Promise<void> {
  await tx.delete(sessions).where(eq(sessions.userId, userId));
  await tx.delete(apiTokens).where(eq(apiTokens.userId, userId));
}

/**
 * Orang luar yang boleh diketahui seorang anggota tim. Yang aksesnya terbatas hanya tahu orang luar di proyeknya, karena
 * nama dan emailnya bisa membocorkan untuk siapa proyek yang disembunyikan darinya.
 */
async function hiddenOutsiders(ctx: Ctx, people: User[]): Promise<Set<string>> {
  const mine = can(ctx.user, "members.manage") ? null : await projectScope(ctx.db, ctx.user);
  if (!mine) return new Set();
  const shared = mine.size
    ? await ctx.db
        .selectDistinct({ id: projectMembers.userId })
        .from(projectMembers)
        .where(inArray(projectMembers.projectId, [...mine]))
    : [];
  const known = new Set(shared.map((r) => r.id));
  return new Set(people.filter((u) => !isStaff(u) && !known.has(u.id)).map((u) => u.id));
}

/** Nama yang boleh dilihat. Klien tidak melihat klien lain, dan tidak melihat peran di dalam tim. */
export async function listPeople(ctx: Ctx): Promise<Person[]> {
  const people = await loadUsers(ctx.db);
  if (isStaff(ctx.user)) {
    const hidden = await hiddenOutsiders(ctx, people);
    return people.filter((u) => !hidden.has(u.id)).map(toPerson);
  }
  return people
    .filter((u) => isStaff(u) || u.id === ctx.user.id)
    .map((u) => (u.id === ctx.user.id ? toPerson(u) : { ...toPerson(u), role: "", roleName: "" }));
}

/** Proyek yang bisa dibuka seseorang; null = semua. */
type Scope = ReadonlySet<string> | null;
const within = (theirs: Scope, mine: Scope) => !mine || (theirs !== null && [...theirs].every((id) => mine.has(id)));

/**
 * Yang boleh diatur hanya orang yang hak dan proyeknya di bawah kita. Proyek ikut dihitung karena yang bisa
 * membuatkan kata sandi baru juga bisa masuk sebagai orang itu.
 */
const manageable = (ctx: Ctx, member: User, theirs: Scope, mine: Scope) =>
  can(ctx.user, "members.manage") &&
  member.id !== ctx.user.id &&
  outranks(ctx.user.access, member.access) &&
  within(theirs, mine);

/** Dikunci dulu, supaya yang diperiksa sama dengan yang ditulis walau ada perubahan lain bersamaan. Panggil di dalam transaksi. */
async function lockMember(db: Db, id: string): Promise<User> {
  await db.select({ id: users.id }).from(users).where(eq(users.id, id)).for("no key update");
  const member = await loadUser(db, id);
  if (!member) throw notFound("Anggota");
  return member;
}

async function requireManageable(ctx: Ctx, id: string): Promise<User> {
  requirePermission(ctx, "members.manage");
  const member = await lockMember(ctx.db, id);
  if (member.id === ctx.user.id) throw forbidden("Kamu tidak bisa mengatur akunmu sendiri di sini");
  if (!manageable(ctx, member, await projectScope(ctx.db, member), await projectScope(ctx.db, ctx.user)))
    throw forbidden("Hanya yang aksesnya lebih tinggi yang bisa mengatur orang ini");
  return member;
}

/** Peran yang mau diberikan ke orang lain. Ikut dikunci, supaya tidak dihapus atau diubah sebelum pemberiannya tersimpan. */
async function assignableRole(ctx: Ctx, id: string): Promise<RoleRow> {
  const [role] = await ctx.db.select().from(roles).where(eq(roles.id, id)).for("share");
  if (!role) throw new AppError(400, "Peran itu sudah tidak ada");
  if (!outranks(ctx.user.access, accessOf(role))) throw forbidden("Kamu hanya bisa memberi peran yang aksesnya di bawah peranmu");
  return role;
}

export async function listMembers(ctx: Ctx): Promise<Member[]> {
  requireStaff(ctx);
  const [people, access, mine] = await Promise.all([
    loadUsers(ctx.db),
    ctx.db.select().from(projectMembers),
    projectScope(ctx.db, ctx.user),
  ]);
  people.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  const hidden = await hiddenOutsiders(ctx, people);
  const manages = can(ctx.user, "members.manage");
  return people.filter((u) => !hidden.has(u.id)).map((u) => {
    const allProjects = can(u, "projects.all") || (isStaff(u) && u.allProjects);
    const projectIds = access.filter((a) => a.userId === u.id).map((a) => a.projectId);
    return {
      ...toPerson(u),
      // Kontak orang luar dan yang sudah keluar hanya urusan pengelola anggota.
      email: manages || u.id === ctx.user.id || (isStaff(u) && u.active) ? u.email : "",
      tracked: u.tracked,
      manageable: manageable(ctx, u, allProjects ? null : new Set(projectIds), mine),
      allProjects,
      allProjectsByRole: can(u, "projects.all"),
      // Proyek yang tidak bisa dibuka peminta tidak disebut sama sekali.
      projectIds: projectIds.filter((id) => !mine || mine.has(id)),
      createdAt: u.createdAt.toISOString(),
    };
  });
}

async function existingProjectIds(db: Db, ids: string[]): Promise<string[]> {
  if (!ids.length) return [];
  const rows = await db.select({ id: projects.id }).from(projects).where(inArray(projects.id, ids));
  return rows.map((r) => r.id);
}

/** Orang hanya bisa membagikan proyek yang bisa dia buka sendiri; selebihnya diperlakukan seperti proyek yang tidak ada. */
async function sharedProjectIds(ctx: Ctx, ids: string[]): Promise<string[]> {
  const mine = await projectScope(ctx.db, ctx.user);
  return existingProjectIds(ctx.db, mine ? ids.filter((id) => mine.has(id)) : ids);
}
async function requireAllProjects(ctx: Ctx): Promise<void> {
  if (await projectScope(ctx.db, ctx.user)) throw forbidden("Kamu hanya bisa membagikan proyek yang bisa kamu buka sendiri");
}
const NEEDS_PROJECT = "Pilih minimal satu proyek untuk orang luar tim";

export async function createInvite(ctx: Ctx, input: unknown): Promise<{ token: string }> {
  requirePermission(ctx, "members.manage");
  const data = parse(inviteInput, input);
  const token = newSecret();
  await ctx.db.transaction(async (tx) => {
    const inside = { ...ctx, db: tx };
    const role = await assignableRole(inside, data.role);
    if (data.email) {
      const [taken] = await tx.select({ id: users.id }).from(users).where(eq(users.email, data.email));
      if (taken) throw new AppError(409, "Email itu sudah jadi anggota");
    }
    const allProjects = !role.external && data.allProjects;
    if (allProjects) await requireAllProjects(inside);
    const projectIds = await sharedProjectIds(inside, data.projectIds);
    if (role.external && !projectIds.length) throw new AppError(400, NEEDS_PROJECT);
    await tx.insert(invites).values({
      tokenHash: hashSecret(token),
      email: data.email ?? null,
      role: role.id,
      allProjects,
      projectIds,
      createdBy: ctx.user.id,
      expiresAt: new Date(ctx.now.getTime() + INVITE_DAYS * DAY_MS),
      createdAt: ctx.now,
    });
  });
  publish({ type: "workspace" });
  return { token };
}

/**
 * Link lama tidak bisa ditampilkan lagi, karena yang tersimpan hanya sidik jarinya. Jadi dibuatkan yang baru dengan akses
 * yang sama, dan yang lama tidak berlaku. Syaratnya sama dengan mengundang dari awal.
 */
export async function renewInvite(ctx: Ctx, id: string): Promise<{ token: string }> {
  requirePermission(ctx, "members.manage");
  const made = await ctx.db.transaction(async (tx) => {
    const [old] = await tx.delete(invites).where(and(eq(invites.id, id), gt(invites.expiresAt, ctx.now))).returning();
    if (!old) throw notFound("Undangan");
    const { role, allProjects, projectIds } = old;
    return createInvite({ ...ctx, db: tx }, { email: old.email ?? "", role, allProjects, projectIds });
  });
  publish({ type: "workspace" });
  return made;
}

/**
 * Undangan hanya berlaku selama pembuatnya masih bisa memberi akses sebesar itu. Jadi kalau perannya diperkuat, atau
 * pembuatnya diturunkan atau dinonaktifkan, undangan lamanya tidak bisa dipakai untuk mendapat lebih.
 */
async function stillGranted(db: Db, invite: typeof invites.$inferSelect, role: RoleRow): Promise<boolean> {
  const creator = await loadUser(db, invite.createdBy);
  return (
    creator !== null &&
    creator.active &&
    can(creator, "members.manage") &&
    outranks(creator.access, accessOf(role)) &&
    within(invite.allProjects ? null : new Set(invite.projectIds), await projectScope(db, creator))
  );
}

export async function listInvites(ctx: Ctx): Promise<Invite[]> {
  requirePermission(ctx, "members.manage");
  const rows = await ctx.db
    .select({ invite: invites, role: roles })
    .from(invites)
    .innerJoin(roles, eq(roles.id, invites.role))
    .where(gt(invites.expiresAt, ctx.now))
    .orderBy(asc(invites.createdAt));
  const usable = await Promise.all(rows.map((r) => stillGranted(ctx.db, r.invite, r.role)));
  return rows
    .filter((_, i) => usable[i])
    .map(({ invite: i, role }) => ({
      id: i.id,
      email: i.email,
      role: i.role,
      roleName: role.name,
      expiresAt: i.expiresAt.toISOString(),
    }));
}

export async function cancelInvite(ctx: Ctx, id: string): Promise<void> {
  requirePermission(ctx, "members.manage");
  const [found] = await ctx.db
    .select({ role: roles })
    .from(invites)
    .innerJoin(roles, eq(roles.id, invites.role))
    .where(eq(invites.id, id));
  if (!found) throw notFound("Undangan");
  if (!outranks(ctx.user.access, accessOf(found.role)))
    throw forbidden("Hanya yang aksesnya lebih tinggi yang bisa membatalkan undangan ini");
  await ctx.db.delete(invites).where(eq(invites.id, id));
  publish({ type: "workspace" });
}

async function findInvite(db: Db, token: string, now: Date) {
  const [row] = await db
    .select({ invite: invites, role: roles })
    .from(invites)
    .innerJoin(roles, eq(roles.id, invites.role))
    .where(and(eq(invites.tokenHash, hashSecret(token)), gt(invites.expiresAt, now)));
  if (!row || !(await stillGranted(db, row.invite, row.role)))
    throw new AppError(404, "Undangan ini sudah tidak berlaku. Minta undangan baru ke admin timmu.");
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
  const { id, email } = await findInvite(db, token, now);
  // Mengolah kata sandi itu berat, dan undangannya tetap berlaku kalau emailnya ternyata sudah terdaftar.
  countAttempt(`${id}|undangan`, now);
  if (email && email !== data.email) throw new AppError(400, `Undangan ini untuk ${email}`);
  const passwordHash = await hashPassword(data.password);
  const userId = await db.transaction(async (tx) => {
    // Diperiksa ulang: aksesnya bisa dicabut selagi kata sandinya diolah.
    const invite = await findInvite(tx, token, now);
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
  const password = await ctx.db.transaction(async (tx) => {
    await requireManageable({ ...ctx, db: tx }, id);
    return setTemporaryPassword(tx, id);
  });
  // Layar orangnya yang masih terbuka langsung diminta masuk lagi.
  publish({ type: "workspace" });
  return { password };
}

export async function setTemporaryPassword(db: Db, userId: string): Promise<string> {
  const password = newReadableSecret();
  const passwordHash = await hashPassword(password);
  await db.transaction(async (tx) => {
    await tx.update(users).set({ passwordHash }).where(eq(users.id, userId));
    await revokeAccess(tx, userId);
  });
  return password;
}

export async function updateMember(ctx: Ctx, id: string, input: unknown): Promise<void> {
  requirePermission(ctx, "members.manage");
  const data = parse(updateMemberInput, input);
  const { tracked, ...access } = data;
  const changesAccess = Object.values(access).some((v) => v !== undefined);

  await ctx.db.transaction(async (tx) => {
    const inside = { ...ctx, db: tx };
    // Ikut absensi atau tidak bukan soal akses, jadi boleh diatur untuk siapa pun, termasuk pemilik.
    const member = changesAccess ? await requireManageable(inside, id) : await lockMember(tx, id);
    const newRole = data.role && data.role !== member.role ? await assignableRole(inside, data.role) : null;
    const external = newRole ? newRole.external : member.access.external;
    // Pindah dari orang luar jadi anggota tim: mulai dari bawaan anggota.
    const joinsTeam = member.access.external && !external;
    const leavesTeam = !member.access.external && external;
    // Proyek lamanya bisa jadi proyek internal, jadi yang boleh dilihat orang luar harus dipilih lagi.
    if (leavesTeam && !data.projectIds?.length) throw new AppError(400, NEEDS_PROJECT);
    const allProjects = !external && (data.allProjects ?? (joinsTeam || member.allProjects));
    if (changesAccess && allProjects) await requireAllProjects(inside);
    const active = data.active ?? member.active;
    const isTracked = !external && (tracked ?? (joinsTeam || member.tracked));
    const today = localDate(ctx.now, (await getSettings(tx)).timezone);

    const [row] = await tx
      .update(users)
      .set({
        role: newRole?.id ?? member.role,
        allProjects,
        active,
        tracked: isTracked,
        trackingGaps: nextGaps(member, member.active && member.tracked, active && isTracked, today),
      })
      .where(eq(users.id, id))
      .returning();
    if (data.projectIds) {
      const projectIds = await sharedProjectIds(inside, data.projectIds);
      await tx.delete(projectMembers).where(eq(projectMembers.userId, id));
      if (projectIds.length) await tx.insert(projectMembers).values(projectIds.map((projectId) => ({ projectId, userId: id })));
    }
    if (data.active === false) {
      await tx.delete(sessions).where(eq(sessions.userId, id));
      await tx.delete(invites).where(eq(invites.createdBy, id));
    }
    if (data.active === false || leavesTeam) await tx.delete(apiTokens).where(eq(apiTokens.userId, id));
    // Kotak masuknya memuat kabar internal tim.
    if (leavesTeam) await tx.delete(notifications).where(eq(notifications.userId, id));
    if (!changesAccess) return;
    const updated = { ...row!, access: newRole ? accessOf(newRole) : member.access };
    if (external && updated.active && !(await projectScope(tx, updated))?.size) throw new AppError(400, NEEDS_PROJECT);
    await dropUnreachableAssignments(tx, updated);
  });
  publish({ type: "workspace" });
}

/** Selama nonaktif atau tidak ikut absensi, hari-harinya tidak boleh terhitung tanpa kabar. */
function nextGaps(member: User, before: boolean, after: boolean, today: string): User["trackingGaps"] {
  if (before === after) return member.trackingGaps;
  if (!after) return [...member.trackingGaps, { from: today, to: null }];
  const closed = member.trackingGaps.filter((gap) => gap.to !== null);
  // Yang belum pernah ikut sejak dibuat tidak punya catatan kapan mulainya, jadi dihitung dari hari pertamanya.
  const from = member.trackingGaps.find((gap) => gap.to === null)?.from ?? member.createdAt.toISOString().slice(0, 10);
  const to = addDays(today, -1);
  return from <= to ? [...closed, { from, to }] : closed;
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
  pastWorkDays: s.pastWorkDays,
  workPlace: s.workPlace,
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
  // Jawabannya memuat pengaturan tim, jadi kiriman kosong pun tidak boleh dijawab untuk orang luar.
  requireStaff(ctx);
  const data = parse(settingsInput, input);
  const { workspaceName, remindAttendance, remindDue, ...attendanceRules } = data;
  if ([workspaceName, remindAttendance, remindDue].some((v) => v !== undefined)) requirePermission(ctx, "workspace.manage");
  if (Object.keys(attendanceRules).length) requirePermission(ctx, "attendance.settings");
  if ((data.officeLat === undefined) !== (data.officeLng === undefined) || (data.officeLat === null) !== (data.officeLng === null))
    throw new AppError(400, "Titik kantor harus lengkap");
  if (data.workDays) data.workDays = [...new Set(data.workDays)].sort();
  await ctx.db.transaction(async (tx) => {
    await tx.select({ id: settings.id }).from(settings).where(eq(settings.id, 1)).for("no key update");
    const current = await getSettings(tx);
    if ((data.workEnd ?? current.workEnd) <= (data.workStart ?? current.workStart))
      throw new AppError(400, "Jam pulang harus setelah jam masuk");
    const pastWorkDays = data.workDays && pastDays(current, data.workDays, localDate(ctx.now, current.timezone));
    if (Object.keys(data).length)
      await tx
        .update(settings)
        .set({ ...data, ...(pastWorkDays ? { pastWorkDays } : {}) })
        .where(eq(settings.id, 1));
  });
  publish({ type: "workspace" });
  publish({ type: "attendance" });
  return toSettings(await getSettings(ctx.db));
}

/** Hari kerja baru berlaku mulai hari ini. Yang lama dicatat, supaya rekap yang sudah lewat tidak berubah. */
function pastDays(current: typeof settings.$inferSelect, next: number[], today: string) {
  const yesterday = addDays(today, -1);
  const past = current.pastWorkDays;
  if (String(current.workDays) === String(next) || past.at(-1)?.until === yesterday) return past;
  return [...past, { until: yesterday, days: current.workDays }];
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
