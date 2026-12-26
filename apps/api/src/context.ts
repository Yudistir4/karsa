import { EXTERNAL_PERMISSIONS, PERMISSIONS, type Permission, type WorkCalendar } from "@karsa/shared";
import { and, asc, eq, type SQL } from "drizzle-orm";
import type { Db } from "./db.ts";
import { AppError, forbidden, notFound } from "./lib/errors.ts";
import { holidays, projectMembers, projects, roles, settings, users } from "./schema.ts";

export type RoleRow = typeof roles.$inferSelect;
export interface Access {
  name: string;
  owner: boolean;
  external: boolean;
  permissions: readonly Permission[];
}
export type User = typeof users.$inferSelect & { access: Access };
export type ProjectRow = typeof projects.$inferSelect;
export type SettingsRow = typeof settings.$inferSelect;

/** Siapa yang meminta, dan database yang dipakai. Semua layanan menerima ini. */
export interface Ctx {
  db: Db;
  user: User;
  now: Date;
}

export const OWNER = "owner";

/** Hak akses yang benar-benar berlaku. Pemilik selalu lengkap, orang luar tidak pernah lebih dari jatahnya. */
export function accessOf(role: Pick<RoleRow, "id" | "name" | "external" | "permissions">): Access {
  const permissions =
    role.id === OWNER
      ? PERMISSIONS
      : PERMISSIONS.filter((p) => role.permissions.includes(p) && (!role.external || EXTERNAL_PERMISSIONS.includes(p)));
  return { name: role.name, owner: role.id === OWNER, external: role.external, permissions };
}
export const withAccess = (row: { users: typeof users.$inferSelect; roles: RoleRow }): User => ({
  ...row.users,
  access: accessOf(row.roles),
});

/** Selalu pakai ini untuk membaca orang, supaya peran ikut terbaca. */
export async function loadUsers(db: Db, where?: SQL): Promise<User[]> {
  const rows = await db.select().from(users).innerJoin(roles, eq(roles.id, users.role)).where(where).orderBy(asc(users.name));
  return rows.map(withAccess);
}
export async function loadUser(db: Db, id: string): Promise<User | null> {
  return (await loadUsers(db, eq(users.id, id)))[0] ?? null;
}

export const can = (user: User, permission: Permission) => user.access.permissions.includes(permission);
/** Anggota tim, bukan orang luar. */
export const isStaff = (user: User) => !user.access.external;

export function requirePermission(ctx: Ctx, permission: Permission): void {
  if (!can(ctx.user, permission)) throw forbidden("Peranmu tidak punya akses untuk ini");
}
export function requireStaff(ctx: Ctx): void {
  if (!isStaff(ctx.user)) throw forbidden();
}

/** `theirs` benar-benar di bawah `mine`: semua haknya kumiliki, dan aku punya hak yang tidak dia miliki. */
export const outranks = (mine: Access, theirs: Access) =>
  !theirs.owner &&
  (mine.owner ||
    (theirs.permissions.every((p) => mine.permissions.includes(p)) && mine.permissions.length > theirs.permissions.length));

/** null = boleh semua proyek. */
export async function projectScope(db: Db, user: User): Promise<Set<string> | null> {
  if (can(user, "projects.all") || (isStaff(user) && user.allProjects)) return null;
  const rows = await db
    .select({ id: projectMembers.projectId })
    .from(projectMembers)
    .where(eq(projectMembers.userId, user.id));
  return new Set(rows.map((r) => r.id));
}

export async function requireProject(ctx: Ctx, projectId: string): Promise<ProjectRow> {
  const [project] = await ctx.db.select().from(projects).where(eq(projects.id, projectId));
  const scope = project && (await projectScope(ctx.db, ctx.user));
  // Proyek yang tidak boleh dilihat dijawab sama dengan proyek yang tidak ada.
  if (!project || (scope && !scope.has(project.id))) throw notFound("Proyek");
  return project;
}

const NOT_ARCHIVED = "Proyek ini sudah diarsipkan";

/** Untuk mengubah tugas di dalamnya. */
export async function requireEditableProject(ctx: Ctx, projectId: string): Promise<ProjectRow> {
  const project = await requireProject(ctx, projectId);
  requirePermission(ctx, "tasks.edit");
  if (project.archived) throw new AppError(409, NOT_ARCHIVED);
  return project;
}

export const canManageProject = (user: User, project: ProjectRow) =>
  can(user, "projects.manage") || (project.createdBy === user.id && can(user, "projects.create"));

/** Untuk mengubah proyeknya sendiri: nama, kolom, arsip. Pembuatnya juga boleh. */
export async function requireManagedProject(ctx: Ctx, projectId: string): Promise<ProjectRow> {
  const project = await requireProject(ctx, projectId);
  if (!canManageProject(ctx.user, project)) throw forbidden("Hanya pembuat proyek atau pengelola proyek yang bisa mengubah ini");
  return project;
}

export async function getSettings(db: Db): Promise<SettingsRow> {
  const [row] = await db.select().from(settings).where(eq(settings.id, 1));
  if (!row) throw new AppError(409, "Aplikasi belum disiapkan");
  return row;
}

/** Hari kerja dan libur tim. Tidak rahasia: klien pun perlu tahu kapan timnya tutup. */
export async function workCalendar(db: Db): Promise<WorkCalendar> {
  const [{ workDays, pastWorkDays }, days] = await Promise.all([
    getSettings(db),
    db.select().from(holidays).orderBy(asc(holidays.date)),
  ]);
  return { workDays, pastWorkDays, holidays: days };
}

/** Orang aktif yang punya hak tertentu, misalnya untuk diberi tahu ada pengajuan cuti. */
export async function usersWith(db: Db, permission: Permission): Promise<User[]> {
  return (await loadUsers(db, and(eq(users.active, true)))).filter((u) => can(u, permission));
}
