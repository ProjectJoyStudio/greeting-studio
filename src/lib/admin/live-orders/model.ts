// Admin → User Live Cards: client-safe permissions and row shapes.
//
// A Super Admin holds every permission. An Admin or Editor holds only the
// ones a Super Admin granted in admin_permissions; the role alone gives none.

export const LIVE_PERMISSIONS = ["live_view", "live_media", "live_recover", "live_delete"] as const;
export type LivePermission = (typeof LIVE_PERMISSIONS)[number];
export type LiveStaffRole = "super_admin" | "admin" | "editor";

export interface LiveRights {
  superAdmin: boolean;
  /** null = not staff. */
  role: LiveStaffRole | null;
  permissions: LivePermission[];
}

export const NO_LIVE_RIGHTS: LiveRights = { superAdmin: false, role: null, permissions: [] };

export const mayLive = (rights: LiveRights, permission: LivePermission): boolean =>
  rights.superAdmin || (rights.role !== null && rights.permissions.includes(permission));

export interface LiveGrantRow {
  userId: string;
  email: string | null;
  role: "admin" | "editor";
  permissions: LivePermission[];
}

export const LIVE_STAGES = ["draft", "generating", "generated", "completed", "delivered", "deleted", "purging", "removed"] as const;
export type LiveStage = (typeof LIVE_STAGES)[number];

export const SEARCH_FIELDS = ["user", "email", "card"] as const;
export type SearchField = (typeof SEARCH_FIELDS)[number];

export const PAGE_SIZE = 25;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (value: string): boolean => UUID.test(value);

/** One order = one creation session of one owner. */
export interface LiveOrderRow {
  userId: string;
  email: string | null;
  /** Live Card ID: the creation session the images and animations share. */
  key: string;
  orderId: string | null;
  managed: boolean;
  stage: LiveStage;
  images: number;
  animations: number;
  /** Stored reference photographs of the starting picture; a project may hold only these. */
  photos: number;
  createdAt: string | null;
  updatedAt: string | null;
  pending: number;
  running: number;
  ready: number;
  failed: number;
  review: number;
  finalized: number;
  durationSeconds: number | null;
  firstDeliveredAt: string | null;
  deliveryChannel: string | null;
  retentionDeadline: string | null;
  deletedAt: string | null;
  deletedItems: number;
  items: number;
  recoveryDeadline: string | null;
  recoveryHoldUntil: string | null;
  recoverable: boolean;
  providers: string[];
  r2Files: number;
  r2Recorded: number;
  b2Verified: number;
  b2Failed: number;
}

export type GenerationState = "none" | "pending" | "running" | "completed" | "failed" | "review";

/** Generation state of an order, most urgent first. */
export function generationState(row: Pick<LiveOrderRow, "pending" | "running" | "ready" | "failed" | "review">): GenerationState {
  if (row.review > 0) return "review";
  if (row.running > 0) return "running";
  if (row.pending > 0) return "pending";
  if (row.ready > 0) return "completed";
  if (row.failed > 0) return "failed";
  return "none";
}

/** Backup state of the order's R2 files, from recorded placements only. */
export type BackupState = "none" | "verified" | "pending" | "failed";
export function backupState(row: Pick<LiveOrderRow, "r2Files" | "b2Verified" | "b2Failed">): BackupState {
  if (row.r2Files === 0) return "none";
  if (row.b2Failed > 0) return "failed";
  return row.b2Verified >= row.r2Files ? "verified" : "pending";
}

export type PrimaryState = "recorded" | "no_record" | "deleted" | "other";
export type CopyState = "none" | "not_started" | "pending" | "verified" | "failed" | "deleted";

export interface LiveFile {
  role: "image" | "animation" | "final" | "music" | "photo";
  itemId: string;
  provider: "r2" | "legacy";
  key: string;
  primary: PrimaryState;
  primaryRaw: string | null;
  backup: CopyState;
  backupError: string | null;
  backupVerifiedAt: string | null;
  sizeBytes: number | null;
  checksum: string | null;
  checksumMatch: boolean | null;
  /** Short-lived link; null without the media permission or when the file is not recorded. */
  url: string | null;
}

/** A file whose records do not confirm it exists. */
export const fileUnconfirmed = (file: Pick<LiveFile, "primary">): boolean => file.primary !== "recorded";

export interface LiveImage {
  id: string;
  status: string;
  prompt: string | null;
  createdAt: string;
  deletedAt: string | null;
  purgeAfter: string | null;
  removedAt: string | null;
}

/** One reference photograph the customer uploaded for the starting picture. */
export interface LivePhoto {
  id: string;
  /** False after the customer removed it from the project; its file stays until the order is removed. */
  active: boolean;
  faces: number;
  createdAt: string;
  removedAt: string | null;
}

export interface LiveAnimation {
  id: string;
  status: string;
  title: string | null;
  sourceCardId: string | null;
  prompt: string | null;
  durationSeconds: number | null;
  aspectRatio: string | null;
  generatorKey: string | null;
  generatorModel: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  submissionState: string | null;
  reviewRequired: boolean;
  reviewReason: string | null;
  waitingSince: string | null;
  waitingUntil: string | null;
  greetingText: string | null;
  createdAt: string;
  completedAt: string | null;
  finalizedAt: string | null;
  deliveredAt: string | null;
  deletedAt: string | null;
  purgeAfter: string | null;
  removedAt: string | null;
}

export interface LiveOrderDetails {
  userId: string;
  email: string | null;
  key: string;
  order: {
    id: string;
    managed: boolean;
    firstDeliveredAt: string | null;
    deliveryChannel: string | null;
    retentionDeadline: string | null;
    deletedAt: string | null;
    recoveryDeadline: string | null;
    recoveryHoldUntil: string | null;
    purgeStartedAt: string | null;
    removedAt: string | null;
    cleanupStatus: string | null;
    cleanupError: string | null;
  } | null;
  images: LiveImage[];
  animations: LiveAnimation[];
  photos: LivePhoto[];
  files: LiveFile[];
  mediaAllowed: boolean;
}

export const LIVE_ERROR_CODES = [
  "forbidden", "invalid_search", "not_found", "not_deleted", "recovery_expired", "purge_in_progress",
  "physical_deletion_started", "files_gone", "generation_active", "order_relationship_missing", "unavailable",
] as const;
export type LiveErrorCode = (typeof LIVE_ERROR_CODES)[number];

/** Maps a database/server error text to a code the screen can translate. */
export function liveErrorCode(message: string): LiveErrorCode {
  const hit = LIVE_ERROR_CODES.find((code) => message.includes(code));
  if (hit) return hit;
  if (message.includes("managed_order_requires_order_recovery")) return "purge_in_progress";
  return "unavailable";
}
