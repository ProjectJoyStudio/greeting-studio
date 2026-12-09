// Individually assignable generator-management permissions. Client-safe.
// A Super Admin always holds all of them; any other staff member (Admin or
// Editor — the support-level staff role) holds only those a Super Admin
// granted in admin_permissions.

export const GENERATOR_PERMISSIONS = [
  "generator_models",
  "generator_primary",
  "generator_reserves",
  "generator_participation",
  "generator_capacity",
  "generator_archive",
  "generator_removal",
  /** Global on/off of a registered model, built-in ones included. */
  "generator_enable",
  /** Which song languages a music model is offered for. */
  "generator_song_languages",
] as const;

/** Staff roles a generator permission can be granted to. */
export const GENERATOR_STAFF_ROLES = ["admin", "editor"] as const;
export type GeneratorStaffRole = (typeof GENERATOR_STAFF_ROLES)[number];

export type GeneratorPermission = (typeof GENERATOR_PERMISSIONS)[number];

export interface GeneratorRights {
  superAdmin: boolean;
  /** The caller's staff role; null = not staff. */
  role: "super_admin" | GeneratorStaffRole | null;
  permissions: GeneratorPermission[];
}

export const NO_GENERATOR_RIGHTS: GeneratorRights = { superAdmin: false, role: null, permissions: [] };

export function holds(rights: GeneratorRights, permission: GeneratorPermission): boolean {
  return rights.superAdmin || rights.permissions.includes(permission);
}

export interface GeneratorGrantRow {
  userId: string;
  email: string | null;
  role: GeneratorStaffRole;
  permissions: GeneratorPermission[];
}

/**
 * May open the generator configuration at all: a Super Admin, an Admin (as
 * before), or support-level staff holding at least one generator permission.
 */
export function mayViewGenerators(rights: GeneratorRights): boolean {
  return rights.superAdmin || rights.role === "admin" || (rights.role === "editor" && rights.permissions.length > 0);
}
