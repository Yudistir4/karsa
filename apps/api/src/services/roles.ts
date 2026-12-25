import {
  EXTERNAL_PERMISSIONS,
  roleInput,
  SYSTEM_ROLES,
  updateRoleInput,
  withNeededPermissions,
  type Permission,
  type Role,
} from "@karsa/shared";
import { asc, count, eq } from "drizzle-orm";
import { accessOf, can, loadUsers, outranks, OWNER, requirePermission, requireStaff, type Ctx, type RoleRow } from "../context.ts";
import type { Db } from "../db.ts";
import { AppError, forbidden, notFound, parse } from "../lib/errors.ts";
import { publish } from "../lib/events.ts";
import { invites, roles, users } from "../schema.ts";
import { dropUnreachableAssignments } from "./accounts.ts";

const isSystem = (id: string) => (SYSTEM_ROLES as readonly string[]).includes(id);

export async function listRoles(ctx: Ctx): Promise<Role[]> {
  requireStaff(ctx);
  const [rows, used] = await Promise.all([
    ctx.db.select().from(roles).orderBy(asc(roles.createdAt), asc(roles.name)),
    // Yang nonaktif ikut dihitung, karena perannya juga belum bisa dihapus.
    ctx.db.select({ role: users.role, n: count() }).from(users).groupBy(users.role),
  ]);
  const counts = new Map(used.map((r) => [r.role, r.n]));
  const order = (id: string) => (isSystem(id) ? (SYSTEM_ROLES as readonly string[]).indexOf(id) : SYSTEM_ROLES.length);
  return rows
    .map((r) => {
      const access = accessOf(r);
      return {
        id: r.id,
        name: r.name,
        external: r.external,
        permissions: [...access.permissions],
        system: isSystem(r.id),
        memberCount: counts.get(r.id) ?? 0,
        assignable: outranks(ctx.user.access, access),
      };
    })
    .sort((a, b) => order(a.id) - order(b.id));
}

/** Perubahan peran antre satu per satu, supaya nama dan tingkatan yang diperiksa tidak didahului perubahan lain. */
async function lockRoles(db: Db): Promise<RoleRow[]> {
  await db.select({ id: roles.id }).from(roles).orderBy(asc(roles.id)).for("update");
  // Dibaca ulang setelah giliran didapat, karena peran yang baru dibuat orang lain belum terlihat sebelumnya.
  return db.select().from(roles);
}

/**
 * Orang tidak bisa memberi hak yang tidak dia punya, orang luar tidak bisa diberi hak anggota tim, dan hasilnya harus
 * tetap di bawah peran yang memberi. Tanpa yang terakhir, orang bisa menaikkan bawahannya jadi setara lewat perannya.
 */
function checkGrant(ctx: Ctx, chosen: Permission[], external: boolean): Permission[] {
  if (external && chosen.some((p) => !EXTERNAL_PERMISSIONS.includes(p)))
    throw new AppError(400, "Peran untuk orang luar tim hanya bisa diberi hak berkomentar");
  const permissions = withNeededPermissions(chosen);
  if (permissions.some((p) => !can(ctx.user, p))) throw forbidden("Kamu tidak bisa memberi hak yang tidak kamu punya");
  if (!outranks(ctx.user.access, { name: "", owner: false, external, permissions }))
    throw forbidden("Aksesnya jadi setara dengan peranmu. Kurangi minimal satu.");
  return permissions;
}

function checkName(rows: RoleRow[], name: string, exceptId?: string): void {
  if (rows.some((r) => r.id !== exceptId && r.name.toLowerCase() === name.toLowerCase()))
    throw new AppError(409, "Peran dengan nama itu sudah ada");
}

export async function createRole(ctx: Ctx, input: unknown): Promise<{ id: string }> {
  requirePermission(ctx, "roles.manage");
  const { name, external, permissions: chosen } = parse(roleInput, input);
  const permissions = checkGrant(ctx, chosen, external);
  const row = await ctx.db.transaction(async (tx) => {
    checkName(await lockRoles(tx), name);
    const [made] = await tx.insert(roles).values({ name, external, permissions, createdAt: ctx.now }).returning({ id: roles.id });
    return made!;
  });
  publish({ type: "workspace" });
  return row;
}

function findEditable(ctx: Ctx, rows: RoleRow[], id: string): RoleRow {
  const role = rows.find((r) => r.id === id);
  if (!role) throw notFound("Peran");
  if (role.id === OWNER) throw forbidden("Peran pemilik selalu punya semua akses");
  if (role.id === ctx.user.role) throw forbidden("Kamu tidak bisa mengubah peranmu sendiri");
  if (!outranks(ctx.user.access, accessOf(role))) throw forbidden("Kamu hanya bisa mengubah peran yang aksesnya di bawah peranmu");
  return role;
}

export async function updateRole(ctx: Ctx, id: string, input: unknown): Promise<void> {
  requirePermission(ctx, "roles.manage");
  const { name, permissions: chosen } = parse(updateRoleInput, input);
  await ctx.db.transaction(async (tx) => {
    const rows = await lockRoles(tx);
    const role = findEditable(ctx, rows, id);
    if (name) checkName(rows, name, id);
    const permissions = chosen && checkGrant(ctx, chosen, role.external);
    if (!name && !permissions) return;
    await tx
      .update(roles)
      .set({ ...(name ? { name } : {}), ...(permissions ? { permissions } : {}) })
      .where(eq(roles.id, id));
    // Peran yang kehilangan "semua proyek" bisa membuat orangnya tidak bisa membuka tugasnya lagi.
    if (permissions) for (const user of await loadUsers(tx, eq(users.role, id))) await dropUnreachableAssignments(tx, user);
  });
  publish({ type: "workspace" });
}

export async function deleteRole(ctx: Ctx, id: string): Promise<void> {
  requirePermission(ctx, "roles.manage");
  await ctx.db.transaction(async (tx) => {
    findEditable(ctx, await lockRoles(tx), id);
    if (isSystem(id)) throw new AppError(409, "Peran bawaan tidak bisa dihapus");
    const [people] = await tx.select({ n: count() }).from(users).where(eq(users.role, id));
    if (people?.n)
      throw new AppError(409, `Masih dipakai ${people.n} orang, termasuk yang nonaktif. Pindahkan dulu ke peran lain.`);
    await tx.delete(invites).where(eq(invites.role, id));
    await tx.delete(roles).where(eq(roles.id, id));
  });
  publish({ type: "workspace" });
}
