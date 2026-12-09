// Individually assignable generator-management permissions. Client-safe.
// A Super Admin always holds all of them; another Admin holds only those a
// Super Admin granted in admin_permissions.

export const GENERATOR_PERMISSIONS = [
  "generator_models",
  "generator_primary",
  "generator_reserves",
  "generator_participation",
  "generator_capacity",
  "generator_archive",
  "generator_removal",
] as const;

export type GeneratorPermission = (typeof GENERATOR_PERMISSIONS)[number];

export interface GeneratorRights {
  superAdmin: boolean;
  permissions: GeneratorPermission[];
}

export const NO_GENERATOR_RIGHTS: GeneratorRights = { superAdmin: false, permissions: [] };

export function holds(rights: GeneratorRights, permission: GeneratorPermission): boolean {
  return rights.superAdmin || rights.permissions.includes(permission);
}

export interface GeneratorGrantRow {
  userId: string;
  email: string | null;
  permissions: GeneratorPermission[];
}
