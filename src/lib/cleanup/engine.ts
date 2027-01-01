// Verified automatic cleanup engine. Pure orchestration: storage, database and
// audit store are injected so the rules can be tested without real files.
// A file counts as deleted only after an independent presence check proves
// it is gone; an item's record is finalized only when every one of its files
// is verified deleted, verified absent, or protected because something else
// still needs it.

/** Bump when cleanup behaviour changes; exposed by the scheduler endpoint to verify deployments. */
export const CLEANUP_ENGINE_VERSION = "verified-2027-01-01-template-files";
import { draftRetentionReached } from "./draft-retention";

export type EntityType = "card" | "card_draft" | "card_order_media" | "live_order_music" | "live_order" | "live_card" | "live_animation" | "pvg_project" | "showcase_file" | "template_file";
export const ENTITY_TYPES: EntityType[] = ["card", "card_draft", "card_order_media", "live_order_music", "live_order", "live_card", "live_animation", "pvg_project", "showcase_file", "template_file"];

export type ObjectStatus =
  | "PENDING"
  | "IN_PROGRESS"
  | "VERIFIED_DELETED"
  | "ALREADY_ABSENT_VERIFIED"
  | "PROTECTED_RETAINED"
  | "RETRY_REQUIRED"
  | "FAILED"
  | "NOT_VERIFIED"
  /** Ownership/location is ambiguous: never deleted, escalated to administrators. */
  | "NEEDS_REVIEW";
export type OperationStatus =
  | "PENDING"
  | "IN_PROGRESS"
  | "RETRY_REQUIRED"
  | "COMPLETED"
  | "FAILED"
  | "NOT_VERIFIED"
  | "CANCELLED";

export const RESOLVED: ObjectStatus[] = ["VERIFIED_DELETED", "ALREADY_ABSENT_VERIFIED", "PROTECTED_RETAINED"];
export const MAX_ATTEMPTS = 6;
export const LEASE_SECONDS = 300;

/** Buckets each product may clean. Anything else is never deleted. */
export const ALLOWED_BUCKETS: Record<EntityType, string[]> = {
  card: ["user-greeting-cards", "r2"],
  card_draft: ["r2", "user-card-drafts"],
  card_order_media: ["r2", "user-greeting-cards", "user-card-drafts"],
  live_order_music: ["r2"],
  live_order: ["r2", "live-greeting-cards", "live-greeting-card-videos"],
  live_card: ["live-greeting-cards", "live-greeting-card-videos"],
  live_animation: ["live-greeting-card-videos"],
  pvg_project: ["pvg-photos", "pvg-scenes", "generated-videos", "generated-audio", "voice-samples"],
  showcase_file: ["r2"],
  template_file: ["r2"],
};

export interface EntityState {
  id: string;
  ownerUserId: string | null;
  deletedAt: string | null;
  purgeAfter: string | null;
  storageProjectId?: string | null;
  storageProjectIds?: string[];
  permanentlyDeleted?: boolean;
  /** Create Card drafts: explicit 30-day retirement or completed-order retention. */
  retentionKind?: "explicit_retirement" | "order_completed";
}
export interface PlannedObject {
  bucket: string;
  key: string;
  role: string;
}
export type Presence = "present" | "absent" | "unknown";
export interface RemoveResult {
  ok: boolean;
  /** Provider listed the key among removed objects. */
  listed: boolean;
  status?: number;
  message?: string;
}
export interface OperationRow {
  id: string;
  entityType: EntityType;
  entityId: string;
  status: OperationStatus;
  nextAttemptAt: string | null;
  deletedAtSnapshot: string | null;
}
export interface ObjectRow {
  id: string;
  bucket: string;
  key: string;
  status: ObjectStatus;
  attempt: number;
  nextAttemptAt: string | null;
}
export interface ObjectUpdate {
  status: ObjectStatus;
  attempt: number;
  apiResult: string | null;
  verification: string | null;
  error: string | null;
  nextAttemptAt: string | null;
}

export interface CleanupDeps {
  now(): Date;
  listCandidates(type: EntityType): Promise<string[]>;
  loadEntity(type: EntityType, id: string): Promise<EntityState | null>;
  planObjects(type: EntityType, id: string): Promise<PlannedObject[]>;
  beforeInventory?(type: EntityType, id: string, manual?: ManualRequest): Promise<void>;
  beforeDelete?(type: EntityType, id: string): Promise<void>;
  /** Manual deletion only: returns a reason when the customer still has active rights. */
  activeRightsBlock?(type: EntityType, id: string): Promise<string | null>;
  finalize(type: EntityType, id: string): Promise<void>;
  present(bucket: string, key: string): Promise<Presence>;
  remove(bucket: string, key: string, guard?: () => Promise<boolean>): Promise<RemoveResult>;
  referenceCount(bucket: string, key: string, type: EntityType, id: string): Promise<number>;
  store: {
    getOperation(type: EntityType, id: string): Promise<OperationRow | null>;
    createOperation(type: EntityType, entity: EntityState, manual?: ManualRequest): Promise<OperationRow>;
    resetOperation(opId: string, entity: EntityState, manual?: ManualRequest): Promise<void>;
    claim(opId: string, token: string): Promise<boolean>;
    finishOperation(opId: string, token: string, patch: OperationPatch): Promise<void>;
    upsertObjects(op: OperationRow, entity: EntityState, objects: PlannedObject[], eligibility: Record<string, unknown>): Promise<void>;
    listObjects(opId: string): Promise<ObjectRow[]>;
    updateObject(obj: ObjectRow, opId: string, update: ObjectUpdate): Promise<void>;
  };
  /** PVG only: whether the owner's new-cleanup switch is exactly on. Absent = off. */
  pvgR2CleanupEnabled?(): Promise<boolean>;
  /**
   * True for a run that may touch R2 and B2 only (a staff member's manual
   * removal of a video greeting): a file recorded anywhere else is never
   * requested for deletion and stops the item for review.
   */
  legacyExcluded?(type: EntityType): boolean;
  newToken(): string;
}
export interface OperationPatch {
  status: OperationStatus;
  nextAttemptAt: string | null;
  lastError: string | null;
  counts: { total: number; verified: number; absent: number; protected: number; unresolved: number };
  finalized: boolean;
}

export function isEligible(e: EntityState | null, now: Date): boolean {
  if (!e || !e.deletedAt || !e.purgeAfter || e.permanentlyDeleted) return false;
  const at = Date.parse(e.purgeAfter);
  return Number.isFinite(at) && at <= now.getTime();
}

/** Only the item's own owner folder inside its product's buckets may be cleaned. */
export function inScope(type: EntityType, owner: string | null, bucket: string, key: string, entityId?: string, projectIds?: string[]): boolean {
  if (key.includes("..") || key.startsWith("/")) return false;
  // Showcase: a platform file without a customer owner; only the folder of the
  // work that stopped using it (R2 with its B2 copy), never another section.
  if (type === "template_file") return bucket === "r2" && !!entityId && key.startsWith(`system/other/site/templates/${entityId}/`);
  if (type === "showcase_file") return bucket === "r2" && !!entityId && key.startsWith(`system/other/site/showcase/${entityId}/`);
  // PVG on R2 (with its B2 copy): only this project's own folder. Reached only
  // while the owner's new-cleanup switch is on (see processObject).
  if (bucket === "r2" && type === "pvg_project") return !!owner && !!entityId && key.startsWith(`users/${owner}/personal-video-greeting/${entityId}/`);
  if (!owner || !ALLOWED_BUCKETS[type].includes(bucket)) return false;
  // R2 (with its B2 copy): only this card's own folder in the owner's standard-card namespace.
  if (bucket === "r2" && type === "live_order") return (projectIds ?? []).some(p => key.startsWith(`users/${owner}/live-card/${p}/`));
  if (bucket === "r2" && type === "live_order_music") return !!entityId && key.startsWith(`users/${owner}/live-card/${entityId}/source/music-`);
  if (bucket === "r2") return (type === "card" || type === "card_draft" || type === "card_order_media") && !!entityId && key.startsWith(`users/${owner}/standard-card/${entityId}/`);
  return key.startsWith(`${owner}/`);
}

export function backoffMs(attempt: number): number {
  return Math.min(60_000 * 2 ** Math.max(0, attempt - 1), 6 * 3600_000);
}

export function classifyFailure(status: number | undefined): "transient" | "permanent" {
  if (status === undefined || status === 0 || status === 408 || status === 429 || status >= 500) return "transient";
  return "permanent";
}

export function sanitize(message: string | undefined | null): string | null {
  if (!message) return null;
  return message
    .replace(/(bearer|apikey|token|signature|key)[=:\s]+[\w.\-]+/gi, "$1=[redacted]")
    .replace(/eyJ[\w-]+\.[\w-]+\.[\w-]+/g, "[redacted]")
    .slice(0, 300);
}

export function sameInstant(a: string | null, b: string | null): boolean {
  return a === b || (!!a && !!b && Date.parse(a) === Date.parse(b));
}

function isDue(next: string | null, now: Date) {
  return !next || Date.parse(next) <= now.getTime();
}

/** Processes one object; returns its new state. Never deletes outside scope. */
export async function processObject(
  deps: CleanupDeps,
  type: EntityType,
  entity: EntityState,
  obj: ObjectRow,
): Promise<ObjectUpdate> {
  const now = deps.now();
  const attempt = obj.attempt + 1;
  const retry = (status: ObjectStatus, apiResult: string | null, verification: string | null, error: string | null): ObjectUpdate => {
    if (attempt >= MAX_ATTEMPTS) {
      return { status: status === "NOT_VERIFIED" ? "NOT_VERIFIED" : "FAILED", attempt, apiResult, verification, error, nextAttemptAt: null };
    }
    return { status, attempt, apiResult, verification, error, nextAttemptAt: new Date(now.getTime() + backoffMs(attempt)).toISOString() };
  };

  if (deps.legacyExcluded?.(type) === true && obj.bucket !== "r2") {
    return { status: "NEEDS_REVIEW", attempt, apiResult: "not_called", verification: "legacy_storage_excluded", error: null, nextAttemptAt: null };
  }
  // PVG files on R2 join cleanup only while the owner's switch is on; unreadable = off.
  const pvgR2 = type === "pvg_project" && obj.bucket === "r2";
  let pvgR2On = false;
  if (pvgR2) {
    try {
      pvgR2On = (await deps.pvgR2CleanupEnabled?.()) === true;
    } catch {
      pvgR2On = false;
    }
  }
  if (!ALLOWED_BUCKETS[type].includes(obj.bucket) && !pvgR2On) {
    // Libraries, templates and other products' buckets are never touched.
    return { status: "PROTECTED_RETAINED", attempt, apiResult: "not_called", verification: pvgR2 ? "pvg_r2_cleanup_switched_off" : "bucket_not_owned_by_product", error: null, nextAttemptAt: null };
  }
  if (pvgR2 && !inScope(type, entity.ownerUserId, obj.bucket, obj.key, entity.id)) {
    // An R2 file outside the project's own folder (a personal voice, a shared
    // library file) belongs to the customer's account, not to this project.
    return { status: "PROTECTED_RETAINED", attempt, apiResult: "not_called", verification: "outside_project_folder_retained", error: null, nextAttemptAt: null };
  }
  // Legacy draft files become eligible only through a completed order's own
  // deadline. Explicitly retired legacy drafts retain their existing protection.
  if (type === "card_draft" && obj.bucket !== "r2" && entity.retentionKind !== "order_completed") {
    return { status: "PROTECTED_RETAINED", attempt, apiResult: "not_called", verification: "legacy_explicit_draft_retained", error: null, nextAttemptAt: null };
  }
  if (!inScope(type, entity.ownerUserId, obj.bucket, obj.key, type === "card_draft" || type === "showcase_file" || type === "template_file" ? entity.storageProjectId ?? undefined : entity.id, entity.storageProjectIds)) {
    // A product bucket, but not this owner's folder: ambiguous, ask an administrator.
    return { status: "NEEDS_REVIEW", attempt, apiResult: "not_called", verification: "owner_folder_mismatch", error: null, nextAttemptAt: null };
  }
  let refs: number;
  try {
    refs = await deps.referenceCount(obj.bucket, obj.key, type, entity.id);
  } catch (e) {
    return retry("RETRY_REQUIRED", "not_called", "reference_check_failed", sanitize((e as Error).message));
  }
  if (refs > 0) {
    return { status: "PROTECTED_RETAINED", attempt, apiResult: "not_called", verification: `referenced_by_${refs}`, error: null, nextAttemptAt: null };
  }

  const before = await safePresent(deps, obj.bucket, obj.key);
  if (before === "unknown") return retry("NOT_VERIFIED", "not_called", "presence_unknown_before", null);
  if (before === "absent") {
    return { status: "ALREADY_ABSENT_VERIFIED", attempt, apiResult: "not_called", verification: "absent_before_delete", error: null, nextAttemptAt: null };
  }

  if (pvgR2) {
    // Last look before an irreversible R2/B2 removal: the project is still the
    // same expired, unrestored one, nothing active depends on it, and no other
    // record uses the file.
    try {
      const fresh = await deps.loadEntity(type, entity.id);
      const still = !!fresh && !fresh.permanentlyDeleted && !!fresh.deletedAt && sameInstant(fresh.deletedAt, entity.deletedAt)
        && (await deps.pvgR2CleanupEnabled?.()) === true
        && !(await rightsBlock(deps, type, entity.id))
        && (await deps.referenceCount(obj.bucket, obj.key, type, entity.id)) === 0;
      if (!still) return retry("RETRY_REQUIRED", "not_called", "eligibility_lost_before_delete", null);
    } catch (e) {
      return retry("RETRY_REQUIRED", "not_called", "eligibility_check_failed", sanitize((e as Error).message));
    }
  }

  if (type === "showcase_file" || type === "template_file") {
    // Last look before an irreversible R2/B2 removal: the file is still the
    // same retired, due one, removal is still authorized and nothing uses it.
    try {
      const fresh = await deps.loadEntity(type, entity.id);
      const still = isEligible(fresh, deps.now()) && sameInstant(fresh?.deletedAt ?? null, entity.deletedAt)
        && !(await rightsBlock(deps, type, entity.id))
        && (await deps.referenceCount(obj.bucket, obj.key, type, entity.id)) === 0;
      if (!still) return retry("RETRY_REQUIRED", "not_called", "eligibility_lost_before_delete", null);
    } catch (e) {
      return retry("RETRY_REQUIRED", "not_called", "eligibility_check_failed", sanitize((e as Error).message));
    }
  }

  let res: RemoveResult;
  try {
    const guard = type === "template_file" || type === "card_draft" || type === "card_order_media" || (type === "live_order_music" || type === "live_order") ? async () => {
      const fresh = await deps.loadEntity(type, entity.id);
      const due = type === "template_file" || type === "card_order_media" || type === "live_order_music" || type === "live_order" || fresh?.retentionKind === "order_completed" ? isEligible(fresh, deps.now()) : draftRetentionReached(fresh?.deletedAt ?? null, fresh?.purgeAfter ?? null, deps.now());
      return !!fresh && sameInstant(fresh.deletedAt, entity.deletedAt) && due && !(await rightsBlock(deps, type, entity.id)) && await deps.referenceCount(obj.bucket, obj.key, type, entity.id) === 0;
    } : undefined;
    res = await deps.remove(obj.bucket, obj.key, guard);
  } catch (e) {
    res = { ok: false, listed: false, message: (e as Error).message };
  }
  if (!res.ok) {
    const apiResult = `error_${res.status ?? "network"}`;
    if (classifyFailure(res.status) === "permanent") {
      return { status: "FAILED", attempt, apiResult, verification: "not_checked", error: sanitize(res.message), nextAttemptAt: null };
    }
    return retry("RETRY_REQUIRED", apiResult, "not_checked", sanitize(res.message));
  }
  const apiResult = res.listed ? "ok_listed" : "ok_not_listed";
  const after = await safePresent(deps, obj.bucket, obj.key);
  if (after === "absent") {
    return { status: "VERIFIED_DELETED", attempt, apiResult, verification: "absent_after_delete", error: null, nextAttemptAt: null };
  }
  if (after === "present") return retry("RETRY_REQUIRED", apiResult, "still_present_after_delete", null);
  return retry("NOT_VERIFIED", apiResult, "presence_unknown_after", null);
}

async function safePresent(deps: CleanupDeps, bucket: string, key: string): Promise<Presence> {
  try {
    return await deps.present(bucket, key);
  } catch {
    return "unknown";
  }
}

export interface RunSummary {
  completed: Record<EntityType, number>;
  retrying: number;
  failed: number;
  notVerified: number;
  skipped: number;
  cancelled: number;
}

/** Runs one cleanup pass over one item. Returns its resulting status, or null when skipped. */
export interface ManualRequest {
  actorUserId: string;
  /** Administrator explicitly confirmed removal before the retention date. */
  allowBeforeRetention: boolean;
}
export type RunResult = OperationStatus | "SKIPPED" | "REFUSED_NOT_IN_TRASH" | "REFUSED_RETENTION" | "REFUSED_ACTIVE" | "BUSY";

/** Manual eligibility: only items in the recycle bin; early removal needs explicit confirmation. */
export function manualEligibility(e: EntityState | null, now: Date, allowEarly: boolean): "ok" | "REFUSED_NOT_IN_TRASH" | "REFUSED_RETENTION" {
  if (!e || !e.deletedAt || e.permanentlyDeleted) return "REFUSED_NOT_IN_TRASH";
  if (isEligible(e, now)) return "ok";
  return allowEarly ? "ok" : "REFUSED_RETENTION";
}

export async function runEntity(deps: CleanupDeps, type: EntityType, id: string, manual?: ManualRequest): Promise<RunResult> {
  const now = deps.now();
  const entity = await deps.loadEntity(type, id);
  let op = await deps.store.getOperation(type, id);
  const draftDue = (e: EntityState | null, at: Date) => type !== "card_draft" || (!!e && (e.retentionKind === "order_completed" ? isEligible(e, at) : draftRetentionReached(e.deletedAt, e.purgeAfter, at)));
  const eligible = (e: EntityState | null, at: Date) =>
    draftDue(e, at) && (manual ? manualEligibility(e, at, manual.allowBeforeRetention) === "ok" : isEligible(e, at));
  if (type === "card_draft" && !draftDue(entity, now)) return manual ? "REFUSED_RETENTION" : "SKIPPED";
  if (manual) {
    const m = manualEligibility(entity, now, manual.allowBeforeRetention);
    if (m !== "ok") return m;
    if (await rightsBlock(deps, type, id)) return "REFUSED_ACTIVE";
  } else if (!isEligible(entity, now)) {
    return "SKIPPED";
  } else if (await rightsBlock(deps, type, id)) {
    return "REFUSED_ACTIVE";
  }
  if (!entity) return "SKIPPED";
  if (!op) {
    op = await deps.store.createOperation(type, entity, manual);
  } else if (op.status === "COMPLETED") {
    return "SKIPPED";
  } else if (op.status === "FAILED" || op.status === "NOT_VERIFIED") {
    // Terminal for the scheduler; only an administrator may retry it.
    if (!manual) return "SKIPPED";
    await deps.store.resetOperation(op.id, entity, manual);
  } else if (op.status === "CANCELLED" || !sameInstant(op.deletedAtSnapshot, entity.deletedAt)) {
    await deps.store.resetOperation(op.id, entity, manual);
  } else if (manual) {
    await deps.store.resetOperation(op.id, entity, manual);
  } else if (!isDue(op.nextAttemptAt, now)) {
    return "SKIPPED";
  }

  const token = deps.newToken();
  if (!(await deps.store.claim(op.id, token))) return manual ? "BUSY" : "SKIPPED";

  let lastError: string | null = null;
  try {
    // Persist intent for every planned file before anything destructive.
    await deps.beforeInventory?.(type, id, manual);
    const planned = await deps.planObjects(type, id);
    await deps.store.upsertObjects(op, entity, planned, {
      deleted_at: entity.deletedAt,
      purge_after: entity.purgeAfter,
      checked_at: now.toISOString(),
      rule: manual
        ? isEligible(entity, now)
          ? "manual: in recycle bin, purge_after reached"
          : "manual: in recycle bin, administrator confirmed removal before purge_after"
        : "deleted_at set and purge_after reached",
      trigger: manual ? "manual" : "automatic",
      initiated_by: manual?.actorUserId ?? null,
    });
    const objects = await deps.store.listObjects(op.id);
    const work = objects.filter(
      (o) =>
        !RESOLVED.includes(o.status) &&
        o.status !== "NEEDS_REVIEW" &&
        (manual || (o.status !== "FAILED" && !(o.status === "NOT_VERIFIED" && !o.nextAttemptAt) && isDue(o.nextAttemptAt, now))),
    );
    if (work.length > 0 && deps.beforeDelete) await deps.beforeDelete(type, id);

    for (const obj of work) {
      // Revalidate against fresh authoritative state before each destructive step.
      const fresh = await deps.loadEntity(type, id);
      const lost = !fresh || !eligible(fresh, deps.now()) || !sameInstant(fresh?.deletedAt ?? null, entity.deletedAt);
      const rights = lost ? null : await rightsBlock(deps, type, id);
      if (lost || rights || !fresh) {
        await deps.store.finishOperation(op.id, token, {
          status: "CANCELLED",
          nextAttemptAt: null,
          lastError: rights ? `active_rights: ${rights}` : "eligibility_lost",
          counts: count(await deps.store.listObjects(op.id)),
          finalized: false,
        });
        return "CANCELLED";
      }
      const update = await processObject(deps, type, fresh, obj);
      await deps.store.updateObject(obj, op.id, update);
    }

    const final = await deps.store.listObjects(op.id);
    const counts = count(final);
    let status: OperationStatus;
    let next: string | null = null;
    let finalized = false;
    const preFinal = final.every((o) => RESOLVED.includes(o.status)) ? await deps.loadEntity(type, id) : null;
    const finalRights = preFinal && eligible(preFinal, deps.now()) && sameInstant(preFinal.deletedAt, entity.deletedAt) ? await rightsBlock(deps, type, id) : "eligibility_lost";
    if (final.every((o) => RESOLVED.includes(o.status)) && finalRights) {
      status = "CANCELLED";
      lastError = finalRights === "eligibility_lost" ? finalRights : `active_rights: ${finalRights}`;
    } else if (final.every((o) => RESOLVED.includes(o.status))) {
      try {
        await deps.finalize(type, id);
        status = "COMPLETED";
        finalized = true;
      } catch (e) {
        status = "RETRY_REQUIRED";
        lastError = sanitize(`finalize: ${(e as Error).message}`);
        next = new Date(deps.now().getTime() + backoffMs(1)).toISOString();
      }
    } else if (final.some((o) => o.status === "NEEDS_REVIEW")) {
      status = "NOT_VERIFIED";
      lastError = "needs_admin_review: ambiguous file ownership";
    } else if (final.some((o) => o.status === "FAILED")) {
      status = "FAILED";
      lastError = "one or more files failed";
    } else if (final.some((o) => o.status === "NOT_VERIFIED" && !o.nextAttemptAt)) {
      status = "NOT_VERIFIED";
      lastError = "deletion could not be verified";
    } else {
      status = "RETRY_REQUIRED";
      const dues = final.map((o) => o.nextAttemptAt).filter((x): x is string => !!x).sort();
      next = dues[0] ?? new Date(deps.now().getTime() + backoffMs(1)).toISOString();
    }
    await deps.store.finishOperation(op.id, token, { status, nextAttemptAt: next, lastError, counts, finalized });
    return status;
  } catch (e) {
    await deps.store.finishOperation(op.id, token, {
      status: "RETRY_REQUIRED",
      nextAttemptAt: new Date(deps.now().getTime() + backoffMs(1)).toISOString(),
      lastError: sanitize((e as Error).message),
      counts: count(await deps.store.listObjects(op.id).catch(() => [])),
      finalized: false,
    });
    return "RETRY_REQUIRED";
  }
}

/** Fail closed: a missing or failing rights check blocks deletion. */
async function rightsBlock(deps: CleanupDeps, type: EntityType, id: string): Promise<string | null> {
  if (!deps.activeRightsBlock) return "rights_check_unavailable";
  try {
    return await deps.activeRightsBlock(type, id);
  } catch {
    return "rights_check_failed";
  }
}

function count(rows: ObjectRow[]) {
  return {
    total: rows.length,
    verified: rows.filter((r) => r.status === "VERIFIED_DELETED").length,
    absent: rows.filter((r) => r.status === "ALREADY_ABSENT_VERIFIED").length,
    protected: rows.filter((r) => r.status === "PROTECTED_RETAINED").length,
    unresolved: rows.filter((r) => !RESOLVED.includes(r.status)).length,
  };
}

export async function runCleanup(deps: CleanupDeps, types: EntityType[] = ENTITY_TYPES): Promise<RunSummary> {
  const summary: RunSummary = {
    completed: { card: 0, card_draft: 0, card_order_media: 0, live_order_music: 0, live_order: 0, live_card: 0, live_animation: 0, pvg_project: 0, showcase_file: 0, template_file: 0 },
    retrying: 0,
    failed: 0,
    notVerified: 0,
    skipped: 0,
    cancelled: 0,
  };
  for (const type of types) {
    for (const id of await deps.listCandidates(type)) {
      const s = await runEntity(deps, type, id);
      if (s === "COMPLETED") summary.completed[type] += 1;
      else if (s === "RETRY_REQUIRED") summary.retrying += 1;
      else if (s === "FAILED") summary.failed += 1;
      else if (s === "NOT_VERIFIED") summary.notVerified += 1;
      else if (s === "CANCELLED") summary.cancelled += 1;
      else summary.skipped += 1;
    }
  }
  return summary;
}
