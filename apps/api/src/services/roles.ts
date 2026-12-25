import { EXTERNAL_PERMISSIONS, roleInput, SYSTEM_ROLES, updateRoleInput, type Permission, type Role } from "@karsa/shared";
import { asc, count, eq } from "drizzle-orm";
import { accessOf, can, loadUsers, outranks, OWNER, requirePermission, requireStaff, type Ctx, type RoleRow } from "../context.ts";
import { AppError, forbidden, notFound, parse } from "../lib/errors.ts";
import { publish } from "../lib/events.ts";
import { invites, roles, users } from "../schema.ts";
import { dropUnreachableAssignments } from "./accounts.ts";

const isSystem = (id: string) => (SYSTEM_ROLES as readonly string[]).includes(id);

export async function listRoles(ctx: Ctx): Promise<Role[]> {
  requireStaff(ctx);
  const [rows, used] = await Promise.all([
    ctx.db.select().from(roles).orderBy(asc(roles.createdAt), asc(roles.name)),
    ctx.db.select({ role: users.role, n: count() }).from(users).where(eq(users.active, true)).groupBy(users.role),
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

/** Orang tidak bisa memberi hak yang tidak dia punya sendiri, dan orang luar tidak bisa diberi hak anggota tim. */
function checkGrant(ctx: Ctx, permissions: Permission[], external: boolean): Permission[] {
  const unique = [...new Set(permissions)];
  if (external && unique.some((p) => !EXTERNAL_PERMISSIONS.includes(p)))
    throw new AppError(400, "Peran untuk orang luar tim hanya bisa diberi hak berkomentar");
  if (unique.some((p) => !can(ctx.user, p))) throw forbidden("Kamu tidak bisa memberi hak yang tidak kamu punya");
  return unique;
}

async function checkName(ctx: Ctx, name: string, exceptId?: string): Promise<void> {
  const rows = await ctx.db.select({ id: roles.id, name: roles.name }).from(roles);
  if (rows.some((r) => r.id !== exceptId && r.name.toLowerCase() === name.toLowerCase()))
    throw new AppError(409, "Peran dengan nama itu sudah ada");
}

export async function createRole(ctx: Ctx, input: unknown): Promise<{ id: string }> {
  requirePermission(ctx, "roles.manage");
  const data = parse(roleInput, input);
  const permissions = checkGrant(ctx, data.permissions, data.external);
  await checkName(ctx, data.name);
  const [row] = await ctx.db
    .insert(roles)
    .values({ ...data, permissions, createdAt: ctx.now })
    .returning({ id: roles.id });
  publish({ type: "workspace" });
  return row!;
}

async function editableRole(ctx: Ctx, id: string): Promise<RoleRow> {
  requirePermission(ctx, "roles.manage");
  const [role] = await ctx.db.select().from(roles).where(eq(roles.id, id));
  if (!role) throw notFound("Peran");
  if (role.id === OWNER) throw forbidden("Peran pemilik selalu punya semua akses");
  if (role.id === ctx.user.role) throw forbidden("Kamu tidak bisa mengubah peranmu sendiri");
  if (!outranks(ctx.user.access, accessOf(role))) throw forbidden("Kamu hanya bisa mengubah peran yang aksesnya di bawah peranmu");
  return role;
}

export async function updateRole(ctx: Ctx, id: string, input: unknown): Promise<void> {
  const role = await editableRole(ctx, id);
  const data = parse(updateRoleInput, input);
  if (data.name) await checkName(ctx, data.name, id);
  const permissions = data.permissions && checkGrant(ctx, data.permissions, role.external);
  await ctx.db.transaction(async (tx) => {
    if (data.name || permissions)
      await tx
        .update(roles)
        .set({ ...(data.name ? { name: data.name } : {}), ...(permissions ? { permissions } : {}) })
        .where(eq(roles.id, id));
    // Peran yang kehilangan "semua proyek" bisa membuat orangnya tidak bisa membuka tugasnya lagi.
    if (permissions) for (const user of await loadUsers(tx, eq(users.role, id))) await dropUnreachableAssignments(tx, user);
  });
  publish({ type: "workspace" });
}

export async function deleteRole(ctx: Ctx, id: string): Promise<void> {
  await editableRole(ctx, id);
  if (isSystem(id)) throw new AppError(409, "Peran bawaan tidak bisa dihapus");
  const [[people], [waiting]] = await Promise.all([
    ctx.db.select({ n: count() }).from(users).where(eq(users.role, id)),
    ctx.db.select({ n: count() }).from(invites).where(eq(invites.role, id)),
  ]);
  if (people?.n) throw new AppError(409, `Masih dipakai ${people.n} orang. Pindahkan dulu ke peran lain.`);
  if (waiting?.n) await ctx.db.delete(invites).where(eq(invites.role, id));
  await ctx.db.delete(roles).where(eq(roles.id, id));
  publish({ type: "workspace" });
}
