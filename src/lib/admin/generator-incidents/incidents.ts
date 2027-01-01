// Generator incidents: client-safe types and rules.
//
// Viewing is open to every staff role of the admin panel (Editor, Admin,
// Super Admin). Changing an incident's state and restricting or restoring a
// generator are separate permissions that only a Super Admin grants.

export const INCIDENT_PERMISSIONS = ["incident_manage", "incident_restrict"] as const;
export type IncidentPermission = (typeof INCIDENT_PERMISSIONS)[number];

export type IncidentStaffRole = "super_admin" | "admin" | "editor";

export interface IncidentRights {
  superAdmin: boolean;
  /** null = not staff: nothing may be seen. */
  role: IncidentStaffRole | null;
  permissions: IncidentPermission[];
  /** An Editor holds the individual grant to view incidents. */
  viewGranted?: boolean;
}

export const NO_INCIDENT_RIGHTS: IncidentRights = { superAdmin: false, role: null, permissions: [] };

export const mayViewIncidents = (rights: IncidentRights): boolean =>
  rights.superAdmin || rights.role === "admin" || (rights.role === "editor" && (rights.viewGranted === true || rights.permissions.length > 0));

export const mayIncident = (rights: IncidentRights, permission: IncidentPermission): boolean =>
  rights.superAdmin || (rights.role !== null && rights.permissions.includes(permission));

export const INCIDENT_STATES = ["requires_review", "investigating", "recovered", "confirmed_failed", "resolved"] as const;
export type IncidentState = (typeof INCIDENT_STATES)[number];
/** States a staff member may set; "recovered" is only ever set by a late result. */
export const STAFF_INCIDENT_STATES = ["requires_review", "investigating", "confirmed_failed", "resolved"] as const;
export type StaffIncidentState = (typeof STAFF_INCIDENT_STATES)[number];

export const isOpenIncident = (state: string): boolean => state === "requires_review" || state === "investigating";

export type IncidentKind = "unresolved_jobs" | "model_failure" | "provider_failure";

export interface RestrictionRow {
  id: string;
  scope: "model" | "provider";
  target: string;
  source: "auto" | "staff";
  reason: string | null;
  restrictedAt: string;
}

export interface IncidentRow {
  id: string;
  kind: IncidentKind;
  generatorKey: string | null;
  /** The model identifier of the generator, when it is still registered. */
  model: string | null;
  provider: string | null;
  functionId: string | null;
  state: IncidentState;
  detectedAt: string;
  lastResponse: string | null;
  lastResponseAt: string | null;
  resolvedAt: string | null;
  unresolved: number;
  deliveredLate: number;
  failed: number;
  closed: number;
  restriction: RestrictionRow | null;
}

export type IncidentJobState = "unresolved" | "delivered_late" | "failed" | "closed";

export interface IncidentJobRow {
  jobKey: string;
  product: string | null;
  functionId: string;
  orderRef: string | null;
  externalId: string | null;
  submittedAt: string;
  detectedAt: string;
  state: IncidentJobState;
  nature: string | null;
  sourceStatus: string | null;
  statusAt: string | null;
  outputStored: boolean;
  /** null = this kind of job has no charge of its own, or it is not recorded here. */
  refunded: boolean | null;
  reviewRequired: boolean;
  resolvedAt: string | null;
}

export interface IncidentEventRow {
  at: string;
  action: string;
  reason: string | null;
  /** True for an action of a staff member, false for the system. */
  byStaff: boolean;
}

export interface IncidentBoard {
  ok: boolean;
  rights: IncidentRights;
  incidents: IncidentRow[];
  restrictions: RestrictionRow[];
  /** Registered generators, for the filter and for a provider-wide restriction. */
  generators: Array<{ key: string; provider: string; model: string }>;
  autoRestriction: boolean;
  reviewMinutes: number;
  checkedAt: string | null;
}

export interface IncidentDetail {
  ok: boolean;
  jobs: IncidentJobRow[];
  events: IncidentEventRow[];
}

export interface IncidentGrantRow {
  userId: string;
  email: string | null;
  role: "admin" | "editor";
  permissions: IncidentPermission[];
}

/** A reason is required for every staff action; this is its accepted length. */
export const validReason = (reason: string): boolean => {
  const length = reason.trim().length;
  return length >= 3 && length <= 500;
};
