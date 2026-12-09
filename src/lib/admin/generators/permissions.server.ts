// Server-side source of generator-management rights. Every write in
// generators.functions.ts asks here; the page's buttons are only a reflection.

import { GENERATOR_PERMISSIONS, type GeneratorGrantRow, type GeneratorPermission, type GeneratorRights } from "./permissions";

async function service() {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}

const known = (value: unknown): value is GeneratorPermission =>
  typeof value === "string" && (GENERATOR_PERMISSIONS as readonly string[]).includes(value);

/** Rights of one signed-in user. Unreadable rights are no rights. */
export async function generatorRights(userId: string): Promise<GeneratorRights> {
  const db = await service();
  const superAdmin = await db.rpc("is_super_admin", { _user_id: userId });
  if (superAdmin.error) throw new Error("rights_unavailable");
  if (superAdmin.data === true) return { superAdmin: true, permissions: [...GENERATOR_PERMISSIONS] };
  // A delegated permission counts only while its holder is still an Admin.
  const admin = await db.rpc("has_role", { _user_id: userId, _role: "admin" });
  if (admin.error) throw new Error("rights_unavailable");
  if (admin.data !== true) return { superAdmin: false, permissions: [] };
  const { data, error } = await db.from("admin_permissions").select("permission").eq("user_id", userId);
  if (error) throw new Error("rights_unavailable");
  return { superAdmin: false, permissions: (data ?? []).map((r) => r.permission).filter(known) };
}

/** Every Admin with the generator permissions they hold. Super Admin view only. */
export async function listGeneratorGrants(): Promise<GeneratorGrantRow[]> {
  const db = await service();
  const admins = await db.from("user_roles").select("user_id").eq("role", "admin");
  if (admins.error) throw new Error("rights_unavailable");
  const ids = [...new Set((admins.data ?? []).map((r) => r.user_id))];
  if (!ids.length) return [];
  const grants = await db.from("admin_permissions").select("user_id, permission").in("user_id", ids);
  if (grants.error) throw new Error("rights_unavailable");
  return Promise.all(ids.map(async (userId) => {
    const { data } = await db.auth.admin.getUserById(userId);
    return {
      userId,
      email: data?.user?.email ?? null,
      permissions: (grants.data ?? []).filter((g) => g.user_id === userId).map((g) => g.permission).filter(known),
    };
  }));
}

/**
 * Grants or revokes one permission for one Admin. The caller's Super Admin
 * check happens before this is reached; roles are never changed here.
 */
export async function setGeneratorGrant(
  actor: string, userId: string, permission: GeneratorPermission, grant: boolean,
): Promise<void> {
  const db = await service();
  if (grant) {
    const admin = await db.rpc("has_role", { _user_id: userId, _role: "admin" });
    if (admin.error) throw new Error("rights_unavailable");
    if (admin.data !== true) throw new Error("not_an_admin");
    const { error } = await db.from("admin_permissions")
      .upsert({ user_id: userId, permission, granted_by: actor }, { onConflict: "user_id,permission" });
    if (error) throw new Error("rights_unavailable");
  } else {
    const { error } = await db.from("admin_permissions").delete().eq("user_id", userId).eq("permission", permission);
    if (error) throw new Error("rights_unavailable");
  }
  const audit = await db.from("admin_audit_log").insert({
    actor_user_id: actor,
    action: grant ? "permission.generator_granted" : "permission.generator_revoked",
    entity_type: "admin_permission",
    entity_id: userId,
    new_data: { permission, granted: grant } as never,
  } as never);
  if (audit.error) console.error("Generator permission audit entry was not written:", audit.error);
}
