// Admin → User Video Greetings: server-only reads and the restore. Everything
// here reads existing records (admin_pvg_projects / admin_pvg_project_details,
// the shared file registry) and reuses the existing order restore; no file is
// read, probed, moved or deleted, and nothing is generated, queued or charged.

import {
  NO_PVG_RIGHTS,
  PVG_PAGE_SIZE,
  PVG_PERMISSIONS,
  isUuid,
  mayPvg,
  pvgCopyState,
  pvgFileKind,
  pvgPrimaryState,
  pvgRecoveryOf,
  pvgRestoreRefusal,
  type PvgFile,
  type PvgGrantRow,
  type PvgPermission,
  type PvgProjectDetails,
  type PvgProjectRow,
  type PvgRecovery,
  type PvgRights,
  type PvgSearchField,
  type PvgStage,
  type PvgStageFilter,
} from "./model";

/** Signed media links handed to staff live this long. */
const MEDIA_LINK_SECONDS = 600;

type Json = Record<string, unknown>;

async function service() {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}

const known = (value: string): value is PvgPermission => (PVG_PERMISSIONS as readonly string[]).includes(value);
const text = (value: unknown): string | null => (typeof value === "string" && value ? value : null);
const num = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);
const count = (value: unknown): number => num(value) ?? 0;
const list = (value: unknown): Json[] => (Array.isArray(value) ? (value as Json[]) : []);
const routing = (value: unknown): "r2" | "legacy" => (value === "r2" ? "r2" : "legacy");

/** Rights of one signed-in user, read fresh on every request. Unreadable rights are no rights. */
export async function pvgRights(userId: string): Promise<PvgRights> {
  try {
    const { staffStanding } = await import("@/lib/admin/generators/permissions.server");
    const standing = await staffStanding(userId);
    if (standing.superAdmin) return { superAdmin: true, role: "super_admin", permissions: [...PVG_PERMISSIONS] };
    if (!standing.role) return NO_PVG_RIGHTS;
    return { superAdmin: false, role: standing.role, permissions: standing.permissions.filter(known) };
  } catch (err) {
    console.error("Video greeting staff rights could not be read; nothing is allowed.", err);
    return NO_PVG_RIGHTS;
  }
}

/** Throws "forbidden" unless the caller holds the permission. */
export async function requirePvg(userId: string, permission: PvgPermission): Promise<PvgRights> {
  const rights = await pvgRights(userId);
  if (!mayPvg(rights, permission)) throw new Error("forbidden");
  return rights;
}

export async function listPvgGrants(): Promise<PvgGrantRow[]> {
  const { listStaffGrants } = await import("@/lib/admin/generators/permissions.server");
  return listStaffGrants(PVG_PERMISSIONS);
}

export async function setPvgGrant(actor: string, userId: string, permission: PvgPermission, grant: boolean): Promise<void> {
  const { setStaffGrant } = await import("@/lib/admin/generators/permissions.server");
  await setStaffGrant(actor, userId, permission, grant, "pvg");
}

/**
 * The server's recovery decision for each project, from the one database rule
 * (pvg_recovery_state) every staff screen and the restore itself use.
 */
export async function pvgRecoveryStates(projectIds: string[]): Promise<Map<string, PvgRecovery>> {
  const out = new Map<string, PvgRecovery>();
  if (projectIds.length === 0) return out;
  const db = await service();
  const { data, error } = await db.rpc("pvg_recovery_states" as never, { _projects: projectIds } as never);
  if (error) {
    console.error("Video greeting recovery state could not be read:", error.message);
    throw new Error("unavailable");
  }
  const body = (data ?? {}) as Json;
  for (const id of projectIds) out.set(id, pvgRecoveryOf(body[id]));
  return out;
}

export interface PvgSearch {
  field: PvgSearchField | null;
  value: string;
  stage: PvgStageFilter | null;
  page: number;
}

/** One page of projects plus the exact number of matches. Search runs in the database. */
export async function searchPvgProjects(search: PvgSearch): Promise<{ rows: PvgProjectRow[]; total: number }> {
  const value = search.value.trim();
  const field = value ? search.field : null;
  if ((field === "user" || field === "project") && !isUuid(value)) throw new Error("invalid_search");
  if (field === "email" && !value.includes("@")) throw new Error("invalid_search");
  const db = await service();
  const { data, error } = await db.rpc("admin_pvg_projects", {
    _user: field === "user" ? value : null,
    _email: field === "email" ? value : null,
    _id: field === "project" ? value : null,
    _stage: search.stage,
    _limit: PVG_PAGE_SIZE,
    _offset: Math.max(0, search.page) * PVG_PAGE_SIZE,
  } as never);
  if (error) {
    console.error("Video greeting projects could not be listed:", error.message);
    throw new Error("unavailable");
  }
  const body = (data ?? {}) as { total?: unknown; rows?: unknown };
  const recovery = await pvgRecoveryStates(list(body.rows).map((r) => String(r["id"])));
  return {
    total: count(body.total),
    rows: list(body.rows).map((r) => ({
      id: String(r["id"]),
      userId: String(r["user_id"]),
      email: text(r["email"]),
      stage: String(r["stage"]) as PvgStage,
      createdAt: text(r["created_at"]),
      updatedAt: text(r["updated_at"]),
      deliveredAt: text(r["delivered_at"]),
      firstDownloadAt: text(r["first_download_at"]),
      accessExpiresAt: text(r["access_expires_at"]),
      deletedAt: text(r["deleted_at"]),
      purgeAfter: text(r["purge_after"]),
      recoverable: recovery.get(String(r["id"]))?.eligible === true,
      recovery: recovery.get(String(r["id"])) ?? pvgRecoveryOf(null),
      routing: routing(r["storage_routing"]),
      scenes: count(r["scenes"]),
      scenesReady: count(r["scenes_ready"]),
      scenesFailed: count(r["scenes_failed"]),
      films: count(r["films"]),
      filmsReady: count(r["films_ready"]),
      filmsFailed: count(r["films_failed"]),
      filmsReview: count(r["films_review"]),
      files: count(r["files"]),
      filesRecorded: count(r["files_recorded"]),
      r2Files: count(r["r2_files"]),
      b2Verified: count(r["b2_verified"]),
      b2Failed: count(r["b2_failed"]),
      holds: count(r["holds"]),
    })),
  };
}

type StoredFile = Omit<PvgFile, "url"> & { bucket: string };

function fileOf(raw: Json): StoredFile {
  const bucket = String(raw["bucket"]);
  const provider = raw["primary_provider"] === "r2" ? "r2" : "legacy";
  const category = String(raw["category"]);
  const primaryRaw = String(raw["primary_status"] ?? "unknown");
  const backup = pvgCopyState(provider, String(raw["backup_status"] ?? "missing"));
  const sha = String(raw["sha256_state"] ?? "");
  return {
    bucket,
    ownerId: String(raw["file_id"]),
    category,
    lifecycle: String(raw["stage"] ?? ""),
    kind: pvgFileKind(category),
    provider,
    key: String(raw["key"]),
    primary: pvgPrimaryState(primaryRaw),
    primaryRaw,
    backup,
    backupError: backup === "failed" ? text(raw["backup_last_error"]) : null,
    backupVerifiedAt: text(raw["backup_verified_at"]),
    sizeBytes: num(raw["size_bytes"]),
    checksum: text(raw["checksum"]),
    checksumMatch: sha === "match" ? true : sha === "mismatch" ? false : null,
    removed: raw["cleanup_state"] === "permanently_deleted",
  };
}

async function readDetails(projectId: string): Promise<{ details: Omit<PvgProjectDetails, "files" | "mediaAllowed">; files: StoredFile[] } | null> {
  const db = await service();
  const { data, error } = await db.rpc("admin_pvg_project_details", { _project: projectId } as never);
  if (error) {
    console.error("Video greeting project details could not be read:", error.message);
    throw new Error("unavailable");
  }
  const body = (data ?? {}) as Json;
  const p = (body["project"] ?? null) as Json | null;
  if (!p) return null;
  const cleanup = (body["cleanup"] ?? null) as Json | null;
  const recovery = (await pvgRecoveryStates([projectId])).get(projectId) ?? pvgRecoveryOf(null);
  const selectedScene = text(p["selected_scene_id"]);
  const deliveredFilm = text(p["delivered_video_id"]);
  return {
    details: {
      id: String(p["id"]),
      userId: String(p["user_id"]),
      email: text(p["email"]),
      recipientName: text(p["recipient_name"]),
      occasion: text(p["occasion"]),
      sceneDescription: text(p["scene_description"]),
      greetingText: text(p["greeting_text"]),
      status: String(p["status"] ?? ""),
      durationSeconds: num(p["video_duration_seconds"]),
      routing: routing(p["storage_routing"]),
      createdAt: String(p["created_at"]),
      updatedAt: text(p["updated_at"]),
      deliveredAt: text(p["delivered_at"]),
      firstDownloadAt: text(p["first_download_at"]),
      accessExpiresAt: text(p["access_expires_at"]),
      deletedAt: text(p["deleted_at"]),
      purgeAfter: text(p["purge_after"]),
      restoredAt: text(p["restored_at"]),
      removed: p["permanently_deleted"] === true,
      holds: count(body["holds"]),
      deferredRemovals: count(body["deferred_removals"]),
      cleanupStatus: text(cleanup?.["status"]),
      cleanupError: text(cleanup?.["last_error"]),
      recovery,
      people: list(body["people"]).map((e) => ({
        id: String(e["id"]),
        name: text(e["name"]),
        role: text(e["role"]),
        faceQuality: text(e["face_quality"]),
        voiceName: text(e["voice_name"]),
        voiceSource: text(e["voice_source"]),
        partText: text(e["part_text"]),
        extraPhotos: count(e["extra_photos"]),
      })),
      scenes: list(body["scenes"]).map((s) => ({
        id: String(s["id"]),
        status: String(s["status"]),
        generatorKey: text(s["generator_key"]),
        generatorModel: text(s["generator_model"]),
        errorCode: text(s["error_code"]),
        createdAt: String(s["created_at"]),
        waitDeadline: text(s["wait_deadline"]),
        completedAt: text(s["completed_at"]),
        selected: selectedScene !== null && s["id"] === selectedScene,
      })),
      films: list(body["videos"]).map((v) => ({
        id: String(v["id"]),
        status: String(v["status"]),
        stage: text(v["stage"]),
        submissionState: text(v["submission_state"]),
        speechRoute: text(v["speech_route"]),
        durationSeconds: num(v["duration_seconds"]),
        engine: text(v["video_generator_key"]),
        engineModel: text(v["video_generator_model"]),
        lipsyncEngine: text(v["lipsync_generator_key"]),
        providerOperation: text(v["video_prediction_id"]) ?? text(v["lipsync_prediction_id"]),
        errorCode: text(v["error_code"]),
        needsReview: v["needs_review"] === true,
        reviewReason: text(v["review_reason"]),
        reconcileAttempts: count(v["reconcile_attempts"]),
        lastReconcileAt: text(v["last_reconcile_at"]),
        lastReconcileError: text(v["last_reconcile_error"]),
        callbackCount: count(v["callback_count"]),
        selected: v["is_selected"] === true,
        delivered: deliveredFilm !== null && v["id"] === deliveredFilm,
        hasMusicMix: v["has_music_mix"] === true,
        createdAt: String(v["created_at"]),
        completedAt: text(v["completed_at"]),
      })),
      voiceovers: list(body["voiceovers"]).map((o) => ({
        id: String(o["id"]),
        provider: text(o["provider"]),
        voiceName: text(o["voice_name"]),
        language: text(o["language"]),
        model: text(o["model_label"]),
        durationSeconds: num(o["duration_seconds"]),
        characters: num(o["character_count"]),
        text: text(o["greeting_text"]),
        generatedAt: text(o["generated_at"]),
      })),
      recordings: list(body["recordings"]).map((c) => ({
        id: String(c["id"]),
        personId: text(c["person_id"]),
        language: text(c["language"]),
        durationSeconds: num(c["duration_seconds"]),
        status: String(c["processing_status"] ?? ""),
        error: text(c["processing_error"]),
        createdAt: String(c["created_at"]),
      })),
      speechChecks: list(body["listening"]).map((l) => ({
        id: String(l["id"]),
        status: String(l["status"]),
        language: text(l["language"]),
        createdAt: String(l["created_at"]),
        settledAt: text(l["settled_at"]),
      })),
      jobs: list(body["jobs"]).map((g) => ({
        id: String(g["id"]),
        functionId: String(g["function_id"]),
        status: String(g["status"]),
        generatorKey: text(g["generator_key"]),
        errorCode: text(g["error_code"]),
        attempts: count(g["attempts"]),
        queuedAt: text(g["queued_at"]),
        waitDeadline: text(g["wait_deadline"]),
        finishedAt: text(g["finished_at"]),
      })),
    },
    files: list(body["files"]).map(fileOf),
  };
}

/**
 * Records, dates and recorded storage state of one project. Media links are
 * signed only for a caller holding the media permission, only for files whose
 * records say they exist, on the provider each file records, for ten minutes.
 */
export async function pvgProjectDetails(projectId: string, withMedia: boolean): Promise<PvgProjectDetails | null> {
  const read = await readDetails(projectId);
  if (!read) return null;
  const owner = { userId: read.details.userId, projectId: read.details.id };
  const { pvgSignedUrl } = withMedia ? await import("@/lib/personal-video/storage.server") : { pvgSignedUrl: null };
  const files: PvgFile[] = await Promise.all(read.files.map(async ({ bucket, ...file }) => {
    let url: string | null = null;
    if (pvgSignedUrl && !file.removed && file.primary === "recorded") {
      try {
        url = await pvgSignedUrl(bucket, file.key, MEDIA_LINK_SECONDS, owner);
      } catch (err) {
        console.error("A video greeting media link could not be signed:", err);
      }
    }
    return { ...file, url };
  }));
  return { ...read.details, files, mediaAllowed: withMedia };
}

/**
 * The one staff restore, used by both administration pages. Gives a project
 * back to its original owner through the existing order restore: same project
 * ID, records, files and storage routing; no generation, no charge, no
 * customer message, and the retention anchor is left as recorded. The
 * deadline is decided by the database inside the restore itself, so no screen
 * and no role can restore past it. Refuses as well when every recorded file is
 * gone, and records each refusal in the audit log (a success is recorded by
 * the restore).
 */
export async function restorePvgProject(actor: string, projectId: string): Promise<{ unconfirmedFiles: number; kind: "deleted" | "downloaded" }> {
  const before = await readDetails(projectId);
  if (!before) throw new Error("not_found");
  const { details, files } = before;
  const { recordAdminAction } = await import("@/lib/admin/deleted-cards.server");
  const refuse = async (reason: string): Promise<never> => {
    try {
      await recordAdminAction({
        actorUserId: actor, action: "pvg_project.restore_refused", entityType: "pvg_project",
        entityId: projectId, affectedUserId: details.userId,
        next: { reason, kind: details.recovery.kind, deadline: details.recovery.deadline },
      });
    } catch (err) {
      console.error("Video greeting admin audit entry was not written:", err);
    }
    throw new Error(reason);
  };
  const refusal = pvgRestoreRefusal(details.recovery, files);
  if (refusal) return refuse(refusal);
  const { restoreDeletedPvgProject } = await import("@/lib/personal-video/order.server");
  const outcome = await restoreDeletedPvgProject(actor, projectId);
  if (!outcome.ok) return refuse(outcome.reason);
  return { unconfirmedFiles: files.filter((f) => !f.removed && f.primary !== "recorded").length, kind: outcome.kind };
}
