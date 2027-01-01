// Server-side source of Editor section access. Read fresh on every request, so a
// grant or a revocation applies to the next protected request without signing out.

import { EDITOR_SECTIONS, NO_STAFF_ACCESS, sectionPermission, type EditorSection, type SectionGrantRow, type StaffAccess } from "./sections";

const isSection = (value: string): value is EditorSection => (EDITOR_SECTIONS as readonly string[]).includes(value);

/** Unreadable rights are no rights. */
export async function staffAccess(userId: string): Promise<StaffAccess> {
  try {
    const { staffStanding } = await import("@/lib/admin/generators/permissions.server");
    const standing = await staffStanding(userId);
    if (standing.superAdmin) return { role: "super_admin", sections: [...EDITOR_SECTIONS], permissions: [] };
    if (standing.role === "admin") return { role: "admin", sections: [...EDITOR_SECTIONS], permissions: standing.permissions };
    if (standing.role !== "editor") return NO_STAFF_ACCESS;
    const sections = standing.permissions
      .filter((p) => p.startsWith("section_"))
      .map((p) => p.slice(8))
      .filter(isSection);
    return { role: "editor", sections, permissions: standing.permissions };
  } catch (err) {
    console.error("Staff access could not be read; nothing is allowed.", err);
    return NO_STAFF_ACCESS;
  }
}

/** Admin or Super Admin, or an Editor holding the section grant. Throws "forbidden" otherwise. */
export async function requireSection(userId: string, section: EditorSection): Promise<void> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data, error } = await supabaseAdmin.rpc("staff_section", { _user_id: userId, _section: section });
  if (error || data !== true) throw new Error("forbidden");
}

/** Every Editor with the sections granted to them. Super Admin view only. */
export async function listSectionGrants(): Promise<SectionGrantRow[]> {
  const { listStaffGrants } = await import("@/lib/admin/generators/permissions.server");
  const rows = await listStaffGrants(EDITOR_SECTIONS.map(sectionPermission));
  return rows
    .filter((r) => r.role === "editor")
    .map((r) => ({ userId: r.userId, email: r.email, sections: r.permissions.map((p) => p.slice(8)).filter(isSection) }));
}

/** Grants or revokes one section for one Editor and records it. The caller's Super Admin check comes first. */
export async function setSectionGrant(actor: string, userId: string, section: EditorSection, grant: boolean): Promise<void> {
  const { setStaffGrant, staffStanding } = await import("@/lib/admin/generators/permissions.server");
  if (grant && (await staffStanding(userId)).role !== "editor") throw new Error("not_editor");
  await setStaffGrant(actor, userId, sectionPermission(section), grant, "section");
}
