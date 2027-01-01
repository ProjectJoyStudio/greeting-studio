// Server-side source of generator-management rights. Every write in
// generators.functions.ts asks here; the page's buttons are only a reflection.

import {
  GENERATOR_PERMISSIONS,
  GENERATOR_STAFF_ROLES,
  type GeneratorGrantRow,
  type GeneratorPermission,
  type GeneratorRights,
  type GeneratorStaffRole,
} from "./permissions";

async function service() {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}

const known = (value: unknown): value is GeneratorPermission =>
  typeof value === "string" && (GENERATOR_PERMISSIONS as readonly string[]).includes(value);

type StaffDb = Awaited<ReturnType<typeof service>>;

/** The staff role a permission can attach to, Admin first. */
async function staffRole(db: StaffDb, userId: string): Promise<GeneratorStaffRole | null> {
  for (const role of GENERATOR_STAFF_ROLES) {
    const held = await db.rpc("has_role", { _user_id: userId, _role: role });
    if (held.error) throw new Error("rights_unavailable");
    if (held.data === true) return role;
  }
  return null;
}

/** Rights of one signed-in user, read fresh on every request. Unreadable rights are no rights. */
export async function generatorRights(userId: string): Promise<GeneratorRights> {
  const db = await service();
  const superAdmin = await db.rpc("is_super_admin", { _user_id: userId });
  if (superAdmin.error) throw new Error("rights_unavailable");
  if (superAdmin.data === true) return { superAdmin: true, role: "super_admin", permissions: [...GENERATOR_PERMISSIONS] };
  // A delegated permission counts only while its holder is still staff.
  const role = await staffRole(db, userId);
  if (!role) return { superAdmin: false, role: null, permissions: [] };
  const { data, error } = await db.from("admin_permissions").select("permission").eq("user_id", userId);
  if (error) throw new Error("rights_unavailable");
  return { superAdmin: false, role, permissions: (data ?? []).map((r) => r.permission).filter(known) };
}

/** Every Admin and Editor with the permissions of one family they hold. Super Admin view only. */
export async function listStaffGrants<T extends string>(
  allowed: readonly T[],
): Promise<Array<{ userId: string; email: string | null; role: GeneratorStaffRole; permissions: T[] }>> {
  const db = await service();
  const staff = await db.from("user_roles").select("user_id, role").in("role", [...GENERATOR_STAFF_ROLES]);
  if (staff.error) throw new Error("rights_unavailable");
  const supers = await db.from("user_roles").select("user_id").eq("role", "super_admin");
  if (supers.error) throw new Error("rights_unavailable");
  const full = new Set((supers.data ?? []).map((r) => r.user_id));
  const roleOf = new Map<string, GeneratorStaffRole>();
  for (const row of staff.data ?? []) {
    if (full.has(row.user_id)) continue; // already holds everything
    if (row.role === "admin" || !roleOf.has(row.user_id)) roleOf.set(row.user_id, row.role as GeneratorStaffRole);
  }
  const ids = [...roleOf.keys()];
  if (!ids.length) return [];
  const grants = await db.from("admin_permissions").select("user_id, permission").in("user_id", ids);
  if (grants.error) throw new Error("rights_unavailable");
  const listed = (value: string): value is T => (allowed as readonly string[]).includes(value);
  return Promise.all(ids.map(async (userId) => {
    const { data } = await db.auth.admin.getUserById(userId);
    return {
      userId,
      email: data?.user?.email ?? null,
      role: roleOf.get(userId)!,
      permissions: (grants.data ?? []).filter((g) => g.user_id === userId).map((g) => g.permission).filter(listed),
    };
  }));
}

/** Every Admin and Editor with the generator permissions they hold. Super Admin view only. */
export async function listGeneratorGrants(): Promise<GeneratorGrantRow[]> {
  return listStaffGrants(GENERATOR_PERMISSIONS);
}

/**
 * Grants or revokes one permission for one staff member and records it. The
 * caller's Super Admin check happens before this is reached; roles are never
 * changed here.
 */
export async function setStaffGrant(
  actor: string, userId: string, permission: string, grant: boolean, family: "generator" | "incident" | "live_card" | "pvg" | "ticker" | "site_design" | "gift_card" | "greeting_calendar" | "ai_marking" | "provider_finance" | "section",
): Promise<void> {
  const db = await service();
  if (grant) {
    if (!(await staffRole(db, userId))) throw new Error("not_staff");
    const { error } = await db.from("admin_permissions")
      .upsert({ user_id: userId, permission, granted_by: actor }, { onConflict: "user_id,permission" });
    if (error) throw new Error("rights_unavailable");
  } else {
    const { error } = await db.from("admin_permissions").delete().eq("user_id", userId).eq("permission", permission);
    if (error) throw new Error("rights_unavailable");
  }
  const audit = await db.from("admin_audit_log").insert({
    actor_user_id: actor,
    action: grant ? `permission.${family}_granted` : `permission.${family}_revoked`,
    entity_type: "admin_permission",
    entity_id: userId,
    new_data: { permission, granted: grant } as never,
  } as never);
  if (audit.error) console.error("Staff permission audit entry was not written:", audit.error);
}

export async function setGeneratorGrant(
  actor: string, userId: string, permission: GeneratorPermission, grant: boolean,
): Promise<void> {
  return setStaffGrant(actor, userId, permission, grant, "generator");
}

/** Super Admin, or the staff role (Admin first) of one signed-in user; null = not staff. */
export async function staffStanding(userId: string): Promise<{ superAdmin: boolean; role: GeneratorStaffRole | null; permissions: string[] }> {
  const db = await service();
  const superAdmin = await db.rpc("is_super_admin", { _user_id: userId });
  if (superAdmin.error) throw new Error("rights_unavailable");
  if (superAdmin.data === true) return { superAdmin: true, role: null, permissions: [] };
  const role = await staffRole(db, userId);
  if (!role) return { superAdmin: false, role: null, permissions: [] };
  const { data, error } = await db.from("admin_permissions").select("permission").eq("user_id", userId);
  if (error) throw new Error("rights_unavailable");
  return { superAdmin: false, role, permissions: (data ?? []).map((r) => r.permission) };
}
