import type { Role } from "@karsa/shared";
import { and, eq } from "drizzle-orm";
import type { Db } from "./db.ts";
import { AppError, forbidden, notFound } from "./lib/errors.ts";
import { projectMembers, projects, settings, users } from "./schema.ts";

export type User = typeof users.$inferSelect;
export type ProjectRow = typeof projects.$inferSelect;
export type SettingsRow = typeof settings.$inferSelect;

/** Siapa yang meminta, dan database yang dipakai. Semua layanan menerima ini. */
export interface Ctx {
  db: Db;
  user: User;
  now: Date;
}

export const isAdmin = (user: { role: Role }) => user.role === "owner" || user.role === "admin";
export const isStaff = (user: { role: Role }) => user.role !== "client";

export function requireAdmin(ctx: Ctx): void {
  if (!isAdmin(ctx.user)) throw forbidden("Hanya admin yang bisa melakukan ini");
}
export function requireStaff(ctx: Ctx): void {
  if (!isStaff(ctx.user)) throw forbidden();
}

/** null = boleh semua proyek. */
export async function projectScope(db: Db, user: User): Promise<Set<string> | null> {
  if (isAdmin(user) || (user.role === "member" && user.allProjects)) return null;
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

export async function requireEditableProject(ctx: Ctx, projectId: string): Promise<ProjectRow> {
  const project = await requireProject(ctx, projectId);
  requireStaff(ctx);
  if (project.archived) throw new AppError(409, "Proyek ini sudah diarsipkan");
  return project;
}

export async function getSettings(db: Db): Promise<SettingsRow> {
  const [row] = await db.select().from(settings).where(eq(settings.id, 1));
  if (!row) throw new AppError(409, "Aplikasi belum disiapkan");
  return row;
}

export async function activeAdmins(db: Db): Promise<User[]> {
  const rows = await db.select().from(users).where(and(eq(users.active, true)));
  return rows.filter(isAdmin);
}
