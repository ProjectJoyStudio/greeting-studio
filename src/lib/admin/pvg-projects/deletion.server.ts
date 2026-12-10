// Admin → User Video Greetings: the staff recycle bin and the manual
// permanent removal. Permanent removal handles Cloudflare R2 and Backblaze B2
// only: a project with any file in the earlier storage (Lovable Cloud), with
// a file whose place is not recorded, or with work still running is refused
// before anything is touched, and no request is ever sent to Lovable Cloud
// storage. It runs through the verified cleanup engine (intent persisted per
// file, physical absence checked in both providers, record closed last) and
// does not depend on the owner's switch for automatic PVG cleanup.

import type { RunResult } from "@/lib/cleanup/engine";
import {
  pvgDeleteOverrideOf,
  pvgDeletePlanOf,
  pvgDeleteStateOf,
  pvgErrorCode,
  type PvgDeleteCounts,
  type PvgDeleteOverride,
  type PvgDeletePlan,
  type PvgDeleteResult,
} from "./model";

type Json = Record<string, unknown>;
type Loose = { from: (t: string) => any; rpc: (f: string, a: Record<string, unknown>) => any };

async function service(): Promise<Loose> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin as unknown as Loose;
}

/** One audit entry; a failed write is logged and never hides the real outcome. */
async function audit(actor: string, action: string, projectId: string, ownerId: string | null, next: Json, previous?: Json): Promise<void> {
  try {
    const { recordAdminAction } = await import("@/lib/admin/deleted-cards.server");
    await recordAdminAction({
      actorUserId: actor, action, entityType: "pvg_project", entityId: projectId, affectedUserId: ownerId,
      ...(previous ? { previous } : {}), next,
    });
  } catch (err) {
    console.error("Video greeting admin audit entry was not written:", err);
  }
}

/** Records an action refused because the caller lacks the permission. */
export async function auditPvgDenied(actor: string, action: "trash" | "permanent_delete", projectId: string): Promise<void> {
  await audit(actor, `pvg_project.${action}_refused`, projectId, null, { authorized: false, reason: "forbidden" });
}

/**
 * Moves a project to the recycle bin for its owner's account: it leaves the
 * customer's lists, keeps its ID, owner, files and storage routing, and gets
 * the same recycle-bin deadline as a customer's own deletion. Refused while
 * a generation is running or unresolved. Nothing is generated, charged,
 * cancelled or removed.
 */
export async function trashPvgProject(actor: string, projectId: string): Promise<{ purgeAfter: string | null }> {
  const db = await service();
  const { data, error } = await db.rpc("admin_trash_pvg_project", { _actor: actor, _project: projectId });
  if (error) {
    console.error("Video greeting could not be moved to the recycle bin:", error.message);
    throw new Error("unavailable");
  }
  const res = (data ?? {}) as Json;
  const owner = typeof res["user_id"] === "string" ? res["user_id"] : null;
  if (res["ok"] !== true) {
    const reason = pvgErrorCode(String(res["reason"] ?? ""));
    await audit(actor, "pvg_project.trash_refused", projectId, owner, { authorized: true, reason, detail: res["detail"] ?? null });
    throw new Error(reason);
  }
  const purgeAfter = typeof res["purge_after"] === "string" ? res["purge_after"] : null;
  await audit(actor, "pvg_project.trashed", projectId, owner,
    { authorized: true, status: "deleted_by_admin", deleted_at: res["deleted_at"] ?? null, purge_after: purgeAfter },
    (res["previous"] ?? {}) as Json);
  return { purgeAfter };
}

/**
 * Which customer periods a manual removal of this project would cut short:
 * a finished film nobody downloaded, access still open, a retention deadline
 * in the future. Read-only; it never refuses, it is shown and audited.
 */
async function deleteOverride(db: Loose, projectId: string): Promise<PvgDeleteOverride | null> {
  const { data: p } = await db.from("pvg_projects")
    .select("delivered_at, first_download_at, access_expires_at, access_restored_at, retention_deadline").eq("id", projectId).maybeSingle();
  if (!p) return null;
  const { data: ready } = await db.from("pvg_videos").select("id").eq("project_id", projectId).eq("status", "ready").limit(1);
  const { pvgAccessEnd } = await import("@/lib/personal-video/delivery");
  return pvgDeleteOverrideOf({
    filmReady: !!p.delivered_at || (ready ?? []).length > 0,
    firstDownloadAt: p.first_download_at ?? null,
    accessEnd: pvgAccessEnd(p.access_expires_at ?? null, p.access_restored_at ?? null, p.retention_deadline ?? null),
    retentionDeadline: p.retention_deadline ?? null,
  });
}

/**
 * Everything the server can establish about a permanent removal of one
 * project, without touching a file: the database check of every recorded
 * file reference and placement, a second look at the project's own file
 * columns, the shared active-rights check and the readiness of R2 and B2.
 */
export async function pvgDeletePlan(projectId: string): Promise<PvgDeletePlan> {
  const db = await service();
  const { data, error } = await db.rpc("pvg_permanent_delete_check", { _project: projectId });
  if (error) {
    console.error("Video greeting removal check could not be read:", error.message);
    return pvgDeletePlanOf(projectId, null, { legacyRefs: null, rights: undefined, providersReady: false });
  }
  const raw = (data ?? null) as Json | null;
  if (!raw || raw["eligible"] !== true) {
    return pvgDeletePlanOf(projectId, raw, { legacyRefs: 0, rights: undefined, providersReady: false });
  }
  let legacyRefs: number | null = null;
  try {
    const { collectProjectFiles } = await import("@/lib/personal-video/pvg.server");
    legacyRefs = (await collectProjectFiles(projectId)).filter((f) => f.bucket !== "r2").length;
  } catch (err) {
    console.error("Video greeting file columns could not be read:", err);
  }
  let rights: string | null | undefined;
  try {
    const { serverDeps } = await import("@/lib/cleanup/cleanup.server");
    const deps = await serverDeps({ pvgManualR2: true });
    rights = deps.activeRightsBlock ? await deps.activeRightsBlock("pvg_project", projectId) : undefined;
  } catch (err) {
    console.error("Video greeting rights check failed:", err);
    rights = undefined;
  }
  let providersReady = false;
  try {
    const { providerById } = await import("@/lib/storage/registry.server");
    const { readPlatformState, primaryWritesBlocked } = await import("@/lib/storage/platform-state.server");
    const r2 = providerById("r2");
    const b2 = providerById("b2");
    providersReady = !!r2?.isReady() && !!b2?.isReady() && !!r2.listKeys && !!b2.listKeys
      && !primaryWritesBlocked((await readPlatformState("global", true)).mode);
  } catch (err) {
    console.error("Storage readiness could not be read:", err);
  }
  let override: PvgDeleteOverride | null = null;
  try {
    override = await deleteOverride(db, projectId);
  } catch (err) {
    console.error("Video greeting customer periods could not be read:", err);
  }
  return pvgDeletePlanOf(projectId, raw, { legacyRefs, rights, providersReady, override });
}

async function operationCounts(db: Loose, projectId: string): Promise<{ id: string | null; counts: PvgDeleteCounts | null; lastError: string | null }> {
  const { data } = await db.from("cleanup_operations")
    .select("id, objects_total, objects_verified, objects_absent, objects_protected, objects_unresolved, last_error")
    .eq("entity_type", "pvg_project").eq("entity_id", projectId).maybeSingle();
  if (!data) return { id: null, counts: null, lastError: null };
  return {
    id: String(data.id),
    counts: { total: data.objects_total, verified: data.objects_verified, absent: data.objects_absent, protected: data.objects_protected, unresolved: data.objects_unresolved },
    lastError: typeof data.last_error === "string" ? data.last_error.slice(0, 200) : null,
  };
}

/** Recorded state of the project's files per provider after the run, e.g. { r2: { deleted: 16 } }. */
async function providerOutcome(db: Loose, ownerId: string | null, projectId: string): Promise<Record<string, Record<string, number>>> {
  const out: Record<string, Record<string, number>> = {};
  if (!ownerId) return out;
  const { data } = await db.from("storage_placements").select("provider, status")
    .like("object_key", `users/${ownerId}/personal-video-greeting/${projectId}/%`);
  for (const row of (data ?? []) as Array<{ provider: string; status: string }>) {
    const provider = (out[row.provider] ??= {});
    provider[row.status] = (provider[row.status] ?? 0) + 1;
  }
  return out;
}

/**
 * The manual permanent removal of one project. The caller has checked the
 * permission. The plan is re-established here, on the server, for every call
 * (a batch is a sequence of such calls); a refusal changes nothing and is
 * audited. An allowed run removes the project's own R2 files and every B2
 * version of them through the verified engine and closes the project record
 * only when both providers answer "absent" for every file. A run that stops
 * midway keeps its per-file state; repeating it continues with the files
 * still open and the same project folder as its only scope.
 */
export async function permanentlyDeletePvgProject(actor: string, projectId: string): Promise<PvgDeleteResult & { outcome: RunResult | "ERROR" }> {
  const db = await service();
  const plan = await pvgDeletePlan(projectId);
  const facts = {
    files: plan.files, legacy_files: plan.legacyFiles, kept_outside_folder: plan.keptOutside, kept_shared: plan.keptShared,
    b2_recorded: plan.b2Recorded, b2_other: plan.b2Other, b2_no_record: plan.b2NoRecord,
    purge_after: plan.purgeAfter, before_recycle_deadline: plan.early, earlier_operation: plan.operation,
    // Explicit staff removal: customer access and retention periods do not hold it back.
    force_delete: true,
    customer_period_override: plan.override !== null,
    film_not_downloaded: plan.override?.notDownloaded ?? false,
    customer_access_open: plan.override?.accessOpen ?? false,
    retention_deadline_open: plan.override?.retentionOpen ?? false,
  };
  if (!plan.eligible) {
    await audit(actor, "pvg_project.permanent_delete_refused", projectId, plan.userId,
      { authorized: true, eligible: false, reason: plan.reason, ...facts });
    throw new Error(plan.reason ?? "unavailable");
  }
  await audit(actor, "pvg_project.permanent_delete_started", projectId, plan.userId,
    { authorized: true, eligible: true, providers: ["r2", "b2"], legacy_storage_excluded: true, scope: "project_folder", ...facts });

  let outcome: RunResult | "ERROR";
  let fault: string | null = null;
  try {
    const { runManualCleanup } = await import("@/lib/cleanup/cleanup.server");
    outcome = await runManualCleanup("pvg_project", projectId, { actorUserId: actor, allowBeforeRetention: true }, { pvgManualR2: true });
  } catch (err) {
    console.error("Video greeting permanent removal stopped:", err);
    outcome = "ERROR";
    fault = err instanceof Error ? err.message.slice(0, 200) : "error";
  }
  const { state, code } = pvgDeleteStateOf(outcome);
  const op = await operationCounts(db, projectId).catch(() => ({ id: null, counts: null, lastError: null }));
  const providers = await providerOutcome(db, plan.userId, projectId).catch(() => ({}));
  await audit(actor,
    state === "deleted" ? "pvg_project.permanently_deleted" : state === "pending" ? "pvg_project.permanent_delete_pending" : "pvg_project.permanent_delete_failed",
    projectId, plan.userId,
    { authorized: true, force_delete: true, customer_period_override: plan.override !== null, state, outcome, cleanup_operation_id: op.id, counts: op.counts, providers, legacy_storage_excluded: true, last_error: op.lastError ?? fault });
  return { projectId, state, code, counts: op.counts, outcome };
}
