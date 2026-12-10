// Website Design Studio: who may manage it, and the audit trail of what they did.
import { NO_SITE_DESIGN_RIGHTS, SITE_DESIGN_PERMISSION, type SiteDesignRights } from "./model";

/** The service client. Every table of the studio is closed to browsers. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function service(): Promise<any> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}

/** Rights of one signed-in user, read fresh on every request. Unreadable rights are no rights. */
export async function siteDesignRights(userId: string): Promise<SiteDesignRights> {
  try {
    const { staffStanding } = await import("@/lib/admin/generators/permissions.server");
    const standing = await staffStanding(userId);
    if (standing.superAdmin) return { allowed: true, superAdmin: true };
    if (!standing.role) return NO_SITE_DESIGN_RIGHTS;
    return { allowed: standing.permissions.includes(SITE_DESIGN_PERMISSION), superAdmin: false };
  } catch (err) {
    console.error("Website design rights could not be read; nothing is allowed.", err);
    return NO_SITE_DESIGN_RIGHTS;
  }
}

export type AuditEntity = "site_design_decoration" | "site_design_theme" | "site_design_asset" | "site_design_settings";

export async function audit(actor: string, action: string, entity: AuditEntity, entityId: string | null, previous: unknown, next: unknown): Promise<void> {
  try {
    const { recordAdminAction } = await import("@/lib/admin/deleted-cards.server");
    await recordAdminAction({ actorUserId: actor, action: `site_design.${action}`, entityType: entity, entityId, previous, next });
  } catch (err) {
    console.error("Website design audit entry was not written:", err);
  }
}

/** Throws "forbidden" (and records the attempt) unless the caller may manage the studio. */
export async function requireSiteDesign(userId: string, attempted: string): Promise<SiteDesignRights> {
  const rights = await siteDesignRights(userId);
  if (!rights.allowed) {
    await audit(userId, "access_denied", "site_design_settings", null, null, { attempted, result: "refused" });
    throw new Error("forbidden");
  }
  return rights;
}

export async function listSiteDesignGrants() {
  const { listStaffGrants } = await import("@/lib/admin/generators/permissions.server");
  return listStaffGrants([SITE_DESIGN_PERMISSION]);
}

export async function setSiteDesignGrant(actor: string, userId: string, grant: boolean): Promise<void> {
  const { setStaffGrant } = await import("@/lib/admin/generators/permissions.server");
  await setStaffGrant(actor, userId, SITE_DESIGN_PERMISSION, grant, "site_design");
}
