// Admin → User Video Greetings: client-safe permissions, row shapes and the
// restore rule.
//
// A Super Admin holds every permission. An Admin or Editor holds only the
// ones a Super Admin granted in admin_permissions; the role alone gives none.

/**
 * pvg_trash moves a project to the recycle bin; pvg_delete is the separate
 * permission for permanent removal from R2 and B2.
 */
export const PVG_PERMISSIONS = ["pvg_view", "pvg_media", "pvg_trash", "pvg_recover", "pvg_delete"] as const;
export type PvgPermission = (typeof PVG_PERMISSIONS)[number];
export type PvgStaffRole = "super_admin" | "admin" | "editor";

export interface PvgRights {
  superAdmin: boolean;
  /** null = not staff. */
  role: PvgStaffRole | null;
  permissions: PvgPermission[];
}

export const NO_PVG_RIGHTS: PvgRights = { superAdmin: false, role: null, permissions: [] };

export const mayPvg = (rights: PvgRights, permission: PvgPermission): boolean =>
  rights.superAdmin || (rights.role !== null && rights.permissions.includes(permission));

export interface PvgGrantRow {
  userId: string;
  email: string | null;
  role: "admin" | "editor";
  permissions: PvgPermission[];
}

/** Stages the database derives from the project's own records, most urgent first. */
export const PVG_STAGES = [
  "draft", "queued", "scene_generating", "speech_check", "film_queued", "film_processing",
  "review", "film_ready", "completed", "failed", "deleted", "removed",
] as const;
export type PvgStage = (typeof PVG_STAGES)[number];
export type PvgStageFilter = PvgStage | "unfinished";

/**
 * The server's recovery decision for one project (database function
 * pvg_recovery_state). "deleted" = in the owner's recycle bin, governed by the
 * recycle-bin deadline; "downloaded" = a finished film after its first
 * confirmed download, governed by the retention deadline recorded then.
 */
export type PvgRecoveryKind = "deleted" | "downloaded" | "active" | "none";
export interface PvgCleanupRecord {
  status: string;
  total: number;
  verified: number;
  absent: number;
  protected: number;
  unresolved: number;
  finalizedAt: string | null;
  lastError: string | null;
}
export interface PvgRecovery {
  kind: PvgRecoveryKind;
  eligible: boolean;
  /** Why restoring is refused; null when it is allowed. */
  reason: PvgErrorCode | null;
  /** The event that started the countdown: deletion, or the first confirmed download. */
  startedAt: string | null;
  /** null = no deadline was ever recorded. */
  deadline: string | null;
  status: string;
  removed: boolean;
  routing: "r2" | "legacy";
  firstDownloadAt: string | null;
  accessExpiresAt: string | null;
  retentionDeadline: string | null;
  retentionDays: number | null;
  accessRestoredAt: string | null;
  restoredAt: string | null;
  holds: number;
  /** Latest permanent-removal record of the project, as persisted. */
  cleanup: PvgCleanupRecord | null;
}

export const NO_PVG_RECOVERY: PvgRecovery = {
  kind: "none", eligible: false, reason: "unavailable", startedAt: null, deadline: null, status: "", removed: false,
  routing: "legacy", firstDownloadAt: null, accessExpiresAt: null, retentionDeadline: null, retentionDays: null,
  accessRestoredAt: null, restoredAt: null, holds: 0, cleanup: null,
};

/** Reads the database answer; anything unreadable is "not eligible". */
export function pvgRecoveryOf(raw: unknown): PvgRecovery {
  if (!raw || typeof raw !== "object") return NO_PVG_RECOVERY;
  const r = raw as Record<string, unknown>;
  const text = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
  const n = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
  const kind = r["kind"];
  const c = r["cleanup"] && typeof r["cleanup"] === "object" ? (r["cleanup"] as Record<string, unknown>) : null;
  const reason = text(r["reason"]);
  const eligible = r["eligible"] === true && reason === null;
  return {
    kind: kind === "deleted" || kind === "downloaded" || kind === "active" ? kind : "none",
    eligible,
    reason: eligible ? null : pvgErrorCode(reason ?? "unavailable"),
    startedAt: text(r["started_at"]),
    deadline: text(r["deadline"]),
    status: text(r["status"]) ?? "",
    removed: r["removed"] === true,
    routing: r["storage_routing"] === "r2" ? "r2" : "legacy",
    firstDownloadAt: text(r["first_download_at"]),
    accessExpiresAt: text(r["access_expires_at"]),
    retentionDeadline: text(r["retention_deadline"]),
    retentionDays: typeof r["retention_days"] === "number" ? r["retention_days"] : null,
    accessRestoredAt: text(r["access_restored_at"]),
    restoredAt: text(r["restored_at"]),
    holds: n(r["holds"]),
    cleanup: c && text(c["status"]) ? {
      status: String(c["status"]), total: n(c["total"]), verified: n(c["verified"]), absent: n(c["absent"]),
      protected: n(c["protected"]), unresolved: n(c["unresolved"]),
      finalizedAt: text(c["finalized_at"]), lastError: text(c["last_error"]),
    } : null,
  };
}

/** Whole days and hours left until a deadline; null when none is recorded. */
export function pvgTimeLeft(deadline: string | null, now: number = Date.now()): { days: number; hours: number; expired: boolean } | null {
  if (!deadline) return null;
  const ms = new Date(deadline).getTime() - now;
  if (!Number.isFinite(ms)) return null;
  if (ms <= 0) return { days: 0, hours: 0, expired: true };
  return { days: Math.floor(ms / 86_400_000), hours: Math.floor((ms % 86_400_000) / 3_600_000), expired: false };
}

export const PVG_SEARCH_FIELDS = ["user", "email", "project"] as const;
export type PvgSearchField = (typeof PVG_SEARCH_FIELDS)[number];

export const PVG_PAGE_SIZE = 25;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (value: string): boolean => UUID.test(value);

export interface PvgProjectRow {
  id: string;
  userId: string;
  email: string | null;
  stage: PvgStage;
  createdAt: string | null;
  updatedAt: string | null;
  deliveredAt: string | null;
  firstDownloadAt: string | null;
  accessExpiresAt: string | null;
  deletedAt: string | null;
  purgeAfter: string | null;
  /** Same as recovery.eligible: the server's one recovery rule. */
  recoverable: boolean;
  recovery: PvgRecovery;
  routing: "r2" | "legacy";
  scenes: number;
  scenesReady: number;
  scenesFailed: number;
  films: number;
  filmsReady: number;
  filmsFailed: number;
  filmsReview: number;
  files: number;
  filesRecorded: number;
  r2Files: number;
  b2Verified: number;
  b2Failed: number;
  /** Files an unfinished film still needs. */
  holds: number;
}

/** Backup state of the project's R2 files, from recorded placements only. */
export type PvgBackupState = "none" | "verified" | "pending" | "failed";
export function pvgBackupState(row: Pick<PvgProjectRow, "r2Files" | "b2Verified" | "b2Failed">): PvgBackupState {
  if (row.r2Files === 0) return "none";
  if (row.b2Failed > 0) return "failed";
  return row.b2Verified >= row.r2Files ? "verified" : "pending";
}

export type PvgPrimaryState = "recorded" | "no_record" | "deleted" | "other";
export type PvgCopyState = "none" | "not_started" | "pending" | "verified" | "unverified" | "failed" | "deleted";
export type PvgFileKind = "image" | "video" | "audio" | "other";

export interface PvgFile {
  /** ID of the record the file belongs to (person, scene, film, voice-over…). */
  ownerId: string;
  category: string;
  lifecycle: string;
  kind: PvgFileKind;
  provider: "r2" | "legacy";
  key: string;
  primary: PvgPrimaryState;
  primaryRaw: string;
  backup: PvgCopyState;
  backupError: string | null;
  backupVerifiedAt: string | null;
  sizeBytes: number | null;
  checksum: string | null;
  checksumMatch: boolean | null;
  /** The project's files were removed for good. */
  removed: boolean;
  /** Short-lived link; null without the media permission or when the file is not recorded. */
  url: string | null;
}

export function pvgFileKind(category: string): PvgFileKind {
  if (category.includes("photo") || category.includes("scene")) return "image";
  if (category.includes("video") || category.includes("final")) return "video";
  if (category.includes("voice") || category.includes("sound") || category.includes("music")) return "audio";
  return "other";
}

export function pvgPrimaryState(status: string): PvgPrimaryState {
  if (status === "present" || status === "present_recorded") return "recorded";
  if (status === "unknown" || status === "not_found") return "no_record";
  if (status === "deleted") return "deleted";
  return "other";
}

/** A queued or size-only copy is never "verified": only a recorded SHA-256 check counts. */
export function pvgCopyState(provider: "r2" | "legacy", status: string): PvgCopyState {
  if (provider !== "r2") return "none";
  if (status === "verified") return "verified";
  if (status === "missing") return "not_started";
  if (status === "size_only" || status === "unknown") return "unverified";
  if (status === "failed") return "failed";
  if (status === "deleted") return "deleted";
  return "pending";
}

export interface PvgPerson {
  id: string;
  name: string | null;
  role: string | null;
  faceQuality: string | null;
  voiceName: string | null;
  voiceSource: string | null;
  partText: string | null;
  extraPhotos: number;
}

export interface PvgScene {
  id: string;
  status: string;
  generatorKey: string | null;
  generatorModel: string | null;
  errorCode: string | null;
  createdAt: string;
  waitDeadline: string | null;
  completedAt: string | null;
  selected: boolean;
}

export interface PvgFilm {
  id: string;
  status: string;
  stage: string | null;
  submissionState: string | null;
  speechRoute: string | null;
  durationSeconds: number | null;
  engine: string | null;
  engineModel: string | null;
  lipsyncEngine: string | null;
  providerOperation: string | null;
  errorCode: string | null;
  needsReview: boolean;
  reviewReason: string | null;
  reconcileAttempts: number;
  lastReconcileAt: string | null;
  lastReconcileError: string | null;
  callbackCount: number;
  selected: boolean;
  delivered: boolean;
  hasMusicMix: boolean;
  createdAt: string;
  completedAt: string | null;
}

export interface PvgVoiceover {
  id: string;
  provider: string | null;
  voiceName: string | null;
  language: string | null;
  model: string | null;
  durationSeconds: number | null;
  characters: number | null;
  text: string | null;
  generatedAt: string | null;
}

export interface PvgRecording {
  id: string;
  personId: string | null;
  language: string | null;
  durationSeconds: number | null;
  status: string;
  error: string | null;
  createdAt: string;
}

export interface PvgSpeechCheck {
  id: string;
  status: string;
  language: string | null;
  createdAt: string;
  settledAt: string | null;
}

export interface PvgQueueJob {
  id: string;
  functionId: string;
  status: string;
  generatorKey: string | null;
  errorCode: string | null;
  attempts: number;
  queuedAt: string | null;
  waitDeadline: string | null;
  finishedAt: string | null;
}

export interface PvgProjectDetails {
  id: string;
  userId: string;
  email: string | null;
  recipientName: string | null;
  occasion: string | null;
  sceneDescription: string | null;
  greetingText: string | null;
  status: string;
  durationSeconds: number | null;
  routing: "r2" | "legacy";
  createdAt: string;
  updatedAt: string | null;
  deliveredAt: string | null;
  firstDownloadAt: string | null;
  accessExpiresAt: string | null;
  deletedAt: string | null;
  purgeAfter: string | null;
  restoredAt: string | null;
  removed: boolean;
  holds: number;
  deferredRemovals: number;
  cleanupStatus: string | null;
  cleanupError: string | null;
  recovery: PvgRecovery;
  people: PvgPerson[];
  scenes: PvgScene[];
  films: PvgFilm[];
  voiceovers: PvgVoiceover[];
  recordings: PvgRecording[];
  speechChecks: PvgSpeechCheck[];
  jobs: PvgQueueJob[];
  files: PvgFile[];
  mediaAllowed: boolean;
}

export const PVG_ERROR_CODES = [
  "forbidden", "invalid_search", "not_found", "not_deleted", "recovery_expired", "purge_in_progress",
  "files_gone", "already_removed", "needs_review", "access_open",
  "already_deleted", "generation_active", "not_in_trash", "legacy_storage", "mixed_storage", "unknown_location",
  "backup_in_flight", "access_not_expired", "storage_not_ready", "confirmation_required", "delete_pending",
  "delete_failed", "busy", "unavailable",
] as const;
export type PvgErrorCode = (typeof PVG_ERROR_CODES)[number];

/** Maps a server error text to a code the screen can translate. */
export function pvgErrorCode(message: string): PvgErrorCode {
  return PVG_ERROR_CODES.find((code) => message.includes(code)) ?? "unavailable";
}

/**
 * Why a project may not be restored, or null when it may. The deadline, the
 * recycle-bin state and a started removal are decided by the server
 * (PvgRecovery); on top of that at least one recorded file must be left when
 * the project had any, so a restore never returns an empty project.
 */
export function pvgRestoreRefusal(
  recovery: Pick<PvgRecovery, "eligible" | "reason">,
  files: Array<Pick<PvgFile, "primary" | "removed">>,
): PvgErrorCode | null {
  if (!recovery.eligible) return recovery.reason ?? "unavailable";
  if (files.length > 0 && !files.some((f) => !f.removed && f.primary === "recorded")) return "files_gone";
  return null;
}

// --- manual permanent removal (R2 + B2 only) --------------------------------

/** What the server established about one project before a permanent removal. */
export interface PvgDeletePlan {
  projectId: string;
  userId: string | null;
  email: string | null;
  eligible: boolean;
  /** Why the removal is refused; null when it is allowed. */
  reason: PvgErrorCode | null;
  /** Recorded files in the project's own R2 folder (each with its B2 copy). */
  files: number;
  /** R2 files recorded outside the project folder (the account's voices): kept. */
  keptOutside: number;
  /** Project files another record still uses: kept. */
  keptShared: number;
  /** Files recorded in the earlier storage; any makes the project ineligible. */
  legacyFiles: number;
  b2Recorded: number;
  b2Other: number;
  b2NoRecord: number;
  purgeAfter: string | null;
  /** The recycle-bin period has not ended yet. */
  early: boolean;
  /** Status of an earlier removal run of this project, if any. */
  operation: string | null;
  /** Customer periods this manual removal would cut short; null when none. */
  override: PvgDeleteOverride | null;
}

/**
 * Which customer periods an authorized manual removal overrides. The owner
 * allowed staff to remove a project in the recycle bin before these end;
 * they are shown before confirmation and written to the audit log. The
 * automatic cleanup keeps waiting for them.
 */
export interface PvgDeleteOverride {
  /** A finished film exists and no download is recorded. */
  notDownloaded: boolean;
  /** The customer's access to the downloaded film has not ended. */
  accessOpen: boolean;
  /** The retention deadline recorded at the first download is in the future. */
  retentionOpen: boolean;
}

export function pvgDeleteOverrideOf(
  f: { filmReady: boolean; firstDownloadAt: string | null; accessEnd: string | null; retentionDeadline: string | null },
  now: number = Date.now(),
): PvgDeleteOverride | null {
  const future = (v: string | null): boolean => {
    const t = v ? new Date(v).getTime() : NaN;
    return Number.isFinite(t) && t > now;
  };
  const notDownloaded = f.filmReady && !f.firstDownloadAt;
  const accessOpen = f.filmReady && !!f.firstDownloadAt && (!f.accessEnd || future(f.accessEnd));
  const retentionOpen = future(f.retentionDeadline);
  return notDownloaded || accessOpen || retentionOpen ? { notDownloaded, accessOpen, retentionOpen } : null;
}

/** Translates the shared cleanup rights refusal into a reason staff can read. */
export function pvgRightsRefusal(block: string | null): PvgErrorCode | null {
  if (block === null) return null;
  if (block === "pvg_legacy_storage_reserved") return "legacy_storage";
  if (block === "pvg_access_not_expired") return "access_not_expired";
  if (block === "job_unfinished" || block === "video_job_unresolved" || block === "dependent_item_active") return "generation_active";
  return "unavailable";
}

/**
 * The plan staff see and the server enforces. The database answer decides
 * first; then the second look at the project's own file columns (any file
 * outside R2 = mixed storage), the shared rights check and the providers.
 * Anything unreadable or unknown is a refusal.
 */
export function pvgDeletePlanOf(
  projectId: string,
  raw: unknown,
  checks: { legacyRefs: number | null; rights: string | null | undefined; providersReady: boolean; override?: PvgDeleteOverride | null },
  now: number = Date.now(),
): PvgDeletePlan {
  const r = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : null;
  const n = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
  const text = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
  const purgeAfter = text(r?.["purge_after"]);
  const dbReason = text(r?.["reason"]);
  let reason: PvgErrorCode | null;
  if (!r) reason = "unavailable";
  else if (dbReason) reason = pvgErrorCode(dbReason);
  else if (r["eligible"] !== true) reason = "unavailable";
  else if (r["storage_routing"] !== "r2") reason = "legacy_storage";
  else if (checks.legacyRefs === null) reason = "unknown_location";
  else if (checks.legacyRefs > 0 || n(r["legacy_files"]) > 0) reason = "mixed_storage";
  else if (checks.rights === undefined) reason = "unavailable";
  else if (checks.rights !== null) reason = pvgRightsRefusal(checks.rights);
  else if (!checks.providersReady) reason = "storage_not_ready";
  else reason = null;
  const until = purgeAfter ? new Date(purgeAfter).getTime() : NaN;
  return {
    projectId,
    userId: text(r?.["user_id"]),
    email: text(r?.["email"]),
    eligible: reason === null,
    reason,
    files: n(r?.["files"]),
    keptOutside: n(r?.["kept_outside_folder"]),
    keptShared: n(r?.["kept_shared"]),
    legacyFiles: n(r?.["legacy_files"]) + (checks.legacyRefs ?? 0),
    b2Recorded: n(r?.["b2_recorded"]),
    b2Other: n(r?.["b2_other"]),
    b2NoRecord: n(r?.["b2_no_record"]),
    purgeAfter,
    early: !Number.isFinite(until) || until > now,
    operation: text(r?.["operation"]),
    override: checks.override ?? null,
  };
}

export type PvgDeleteState = "deleted" | "pending" | "failed";
export interface PvgDeleteCounts { total: number; verified: number; absent: number; protected: number; unresolved: number }
export interface PvgDeleteResult {
  projectId: string;
  state: PvgDeleteState;
  code: PvgErrorCode | null;
  counts: PvgDeleteCounts | null;
}

/**
 * "deleted" only for a run the engine completed, i.e. every file verified
 * absent in R2 and B2 and the record closed. Everything else is pending
 * (may be repeated) or failed; never a success.
 */
export function pvgDeleteStateOf(outcome: string): { state: PvgDeleteState; code: PvgErrorCode | null } {
  if (outcome === "COMPLETED") return { state: "deleted", code: null };
  if (outcome === "RETRY_REQUIRED" || outcome === "IN_PROGRESS" || outcome === "PENDING") return { state: "pending", code: "delete_pending" };
  if (outcome === "BUSY") return { state: "pending", code: "busy" };
  if (outcome === "REFUSED_NOT_IN_TRASH") return { state: "failed", code: "not_in_trash" };
  if (outcome === "SKIPPED") return { state: "failed", code: "already_removed" };
  return { state: "failed", code: "delete_failed" };
}
