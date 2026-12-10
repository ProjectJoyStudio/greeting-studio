// Admin → User Video Greetings: client-safe permissions, row shapes and the
// restore rule.
//
// A Super Admin holds every permission. An Admin or Editor holds only the
// ones a Super Admin granted in admin_permissions; the role alone gives none.

export const PVG_PERMISSIONS = ["pvg_view", "pvg_media", "pvg_recover", "pvg_delete"] as const;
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
  recoverable: boolean;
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
  "files_gone", "already_removed", "unavailable",
] as const;
export type PvgErrorCode = (typeof PVG_ERROR_CODES)[number];

/** Maps a server error text to a code the screen can translate. */
export function pvgErrorCode(message: string): PvgErrorCode {
  return PVG_ERROR_CODES.find((code) => message.includes(code)) ?? "unavailable";
}

/**
 * Why a deleted project may not be restored, or null when it may. Restoring
 * needs: still in the recycle bin, inside its recovery deadline, no permanent
 * removal started, and at least one recorded file left when it had any.
 */
export function pvgRestoreRefusal(
  project: {
    deletedAt: string | null;
    purgeAfter: string | null;
    removed: boolean;
    cleanupStatus: string | null;
    files: Array<Pick<PvgFile, "primary" | "removed">>;
  },
  now: number = Date.now(),
): PvgErrorCode | null {
  if (project.removed) return "already_removed";
  if (!project.deletedAt) return "not_deleted";
  if (project.cleanupStatus && project.cleanupStatus !== "CANCELLED") return "purge_in_progress";
  if (project.purgeAfter && new Date(project.purgeAfter).getTime() <= now) return "recovery_expired";
  if (project.files.length > 0 && !project.files.some((f) => !f.removed && f.primary === "recorded")) return "files_gone";
  return null;
}
