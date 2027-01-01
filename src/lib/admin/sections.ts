// Administration sections an Editor opens only with an individual grant from the
// Super Admin. Client-safe. Grants are rows `section_<name>` in admin_permissions;
// the server and the database decide, the menu only reflects their answer.

export const EDITOR_SECTIONS = [
  "catalog",
  "homepage_hero",
  "studio_promos",
  "memory_book",
  "user_drafts",
  "deleted_cards",
  "activity_log",
  "voice_settings",
  "music",
  "notifications",
  "generator_incidents",
] as const;
export type EditorSection = (typeof EDITOR_SECTIONS)[number];

export const sectionPermission = (section: EditorSection) => `section_${section}` as const;
export const SECTION_PERMISSIONS = EDITOR_SECTIONS.map(sectionPermission);

/**
 * Who may open an address:
 *  - "full": Admin and Super Admin only, never an Editor;
 *  - "super": pages that authorize the Super Admin themselves;
 *  - "own": sections with their own individual permissions, decided by their server;
 *  - "section:<name>": an Editor needs that section grant;
 *  - "perm:<prefix>": an Editor needs at least one existing permission of that family.
 */
export type SectionAccess = "full" | "super" | "own" | `section:${EditorSection}` | `perm:${string}`;

export const ADMIN_PATH_ACCESS: ReadonlyArray<readonly [string, SectionAccess]> = [
  ["/admin/homepage-hero", "section:homepage_hero"],
  ["/admin/studio-promos", "section:studio_promos"],
  ["/admin/catalog", "section:catalog"],
  ["/admin/memory-book-decorations", "section:memory_book"],
  ["/admin/memory-book", "section:memory_book"],
  ["/admin/user-drafts", "section:user_drafts"],
  ["/admin/deleted-cards", "section:deleted_cards"],
  ["/admin/activity-log", "section:activity_log"],
  ["/admin/audit-log", "section:activity_log"],
  ["/admin/voice-settings", "section:voice_settings"],
  ["/admin/music", "section:music"],
  ["/admin/notifications", "section:notifications"],
  ["/admin/generator-incidents", "section:generator_incidents"],
  ["/admin/user-live-cards", "perm:live_"],
  ["/admin/deleted-live-cards", "perm:live_"],
  ["/admin/user-video-greetings", "perm:pvg_"],
  ["/admin/reward-candidates", "super"],
  ["/admin/showcase-works", "super"],
  ["/admin/announcement-ticker", "own"],
  ["/admin/site-design", "own"],
  ["/admin/gift-cards", "own"],
  ["/admin/greeting-calendar", "own"],
  ["/admin/content-marking", "own"],
  ["/admin/customer-support", "own"],
  ["/admin/accounting", "own"],
  ["/admin/generators", "own"],
];

/** Everything not listed (Overview, prices, customers, credits, platform settings, finance) is closed to Editors. */
export function accessForPath(pathname: string): SectionAccess {
  const path = pathname.replace(/\/+$/, "") || "/";
  for (const [prefix, access] of ADMIN_PATH_ACCESS) {
    if (path === prefix || path.startsWith(`${prefix}/`)) return access;
  }
  return "full";
}

export interface StaffAccess {
  role: "super_admin" | "admin" | "editor" | null;
  sections: EditorSection[];
  /** Every individual permission the person holds (their own only). */
  permissions: string[];
}
export const NO_STAFF_ACCESS: StaffAccess = { role: null, sections: [], permissions: [] };

export function mayOpen(state: StaffAccess, access: SectionAccess): boolean {
  if (state.role === "super_admin") return true;
  if (state.role === "admin") return access !== "super";
  if (state.role !== "editor") return false;
  if (access === "own") return true;
  if (access.startsWith("section:")) return (state.sections as string[]).includes(access.slice(8));
  if (access.startsWith("perm:")) return state.permissions.some((p) => p.startsWith(access.slice(5)));
  return false;
}

export interface SectionGrantRow {
  userId: string;
  email: string | null;
  sections: EditorSection[];
}
