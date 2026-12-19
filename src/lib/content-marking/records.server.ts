// Centralized AI content marking: the server side of provenance and marking records.
// Service rights only; the tables are closed to browsers. Products reach these functions only
// through products.server.ts (order 30); activation belongs to a later order.
import {
  MARKING_RULE_VERSION, UNKNOWN_ORIGIN, decideMarking, deriveOrigin, derivePurpose, readPurpose,
  type Channel, type ExistingMarks, type MarkingDecision, type MarkingProduct, type MarkingResults, type Media,
  type OperationKind, type Origin, type OriginState, type Purpose,
} from "./model";
import { REVIEW_REASON, productHasReview, ruleFor, type MarkingPolicy } from "./policy.server";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loose = any;
async function service(): Promise<Loose> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}
const fail = (what: string, error: unknown): never => {
  console.error(`Content marking: ${what} failed.`, error);
  throw new Error("content_marking_unavailable");
};

export interface ContentKey {
  product: MarkingProduct;
  // The product's own stable identifier of the item (a row ID or a storage key), never a file name from the customer.
  contentRef: string;
}

export interface ProvenanceRow extends OriginState {
  id: string;
  version: number;
  media: Media;
  provider: string | null;
  generator: string | null;
  existing: ExistingMarks;
  // The owner recorded with the item; null for shared library content.
  userId: string | null;
  // The documented purpose (order 32.2); null = not established.
  purpose: Purpose | null;
}

export async function readProvenance(key: ContentKey): Promise<ProvenanceRow | null> {
  const db = await service();
  const { data, error } = await db.from("content_provenance")
    .select("id, version, media, origin, uncertain, provider, generator, existing_marks, user_id, purpose")
    .eq("product", key.product).eq("content_ref", key.contentRef).maybeSingle();
  if (error) fail("reading provenance", error);
  if (!data) return null;
  return {
    id: data.id, version: data.version, media: data.media as Media, origin: data.origin as Origin, uncertain: data.uncertain,
    provider: data.provider, generator: data.generator, existing: (data.existing_marks ?? {}) as ExistingMarks,
    userId: data.user_id ?? null, purpose: readPurpose(data.purpose),
  };
}

// The origin records of many items at once. Keys of the answer are "product\ncontentRef".
export async function readProvenanceMany(keys: readonly ContentKey[]): Promise<Map<string, ProvenanceRow>> {
  const db = await service();
  const out = new Map<string, ProvenanceRow>();
  const byProduct = new Map<string, string[]>();
  for (const k of keys) byProduct.set(k.product, [...(byProduct.get(k.product) ?? []), k.contentRef]);
  for (const [product, refs] of byProduct) {
    const unique = [...new Set(refs)];
    for (let i = 0; i < unique.length; i += 50) {
      const { data, error } = await db.from("content_provenance")
        .select("id, content_ref, version, media, origin, uncertain, provider, generator, existing_marks, user_id, purpose")
        .eq("product", product).in("content_ref", unique.slice(i, i + 50));
      if (error) fail("reading origin records", error);
      for (const row of (data ?? []) as Loose[]) {
        out.set(`${product}\n${row.content_ref}`, {
          id: row.id, version: row.version, media: row.media as Media, origin: row.origin as Origin, uncertain: row.uncertain,
          provider: row.provider, generator: row.generator, existing: (row.existing_marks ?? {}) as ExistingMarks, userId: row.user_id ?? null, purpose: readPurpose(row.purpose),
        });
      }
    }
  }
  return out;
}

// Which of these operations are NOT in the operation history (order 30.2).
export async function missingOperations(operationKeys: readonly string[]): Promise<string[]> {
  if (operationKeys.length === 0) return [];
  const db = await service();
  const { data, error } = await db.from("content_provenance_operations").select("operation_key").in("operation_key", [...operationKeys]);
  if (error) fail("reading the operation history", error);
  const found = new Set(((data ?? []) as Array<{ operation_key: string }>).map((r) => r.operation_key));
  return operationKeys.filter((k) => !found.has(k));
}

// Which of these items have an origin record or a failed one. Keys are "product\ncontentRef".
export async function recordedContentRefs(keys: readonly ContentKey[]): Promise<Set<string>> {
  const db = await service();
  const out = new Set<string>();
  const byProduct = new Map<string, string[]>();
  for (const k of keys) byProduct.set(k.product, [...(byProduct.get(k.product) ?? []), k.contentRef]);
  for (const [product, refs] of byProduct) {
    for (let i = 0; i < refs.length; i += 50) {
      const part = refs.slice(i, i + 50);
      const [recorded, failed] = await Promise.all([
        db.from("content_provenance").select("content_ref").eq("product", product).in("content_ref", part),
        db.from("content_provenance_failures").select("content_ref").eq("product", product).eq("status", "pending").in("content_ref", part),
      ]);
      if (recorded.error || failed.error) fail("reading origin records", recorded.error ?? failed.error);
      for (const row of [...(recorded.data ?? []), ...(failed.data ?? [])] as Array<{ content_ref: string }>) out.add(`${product}\n${row.content_ref}`);
    }
  }
  return out;
}

export interface OperationInput extends ContentKey {
  media: Media;
  kind: OperationKind;
  // Unique per real operation (for example the generation job ID). A repeated key is recorded once.
  operationKey: string;
  userId?: string | null;
  projectId?: string | null;
  orderId?: string | null;
  provider?: string | null;
  generator?: string | null;
  // Items this operation used. One without a record counts as unknown origin.
  sources?: readonly ContentKey[];
  // user_content only: the human origin is proven (recorded or typed in the app, verified capture credentials).
  established?: boolean;
  // Technical facts only (sizes, formats). No prompts, names or other personal data.
  // `purpose: "decoration" | "content"` documents what the creating code knows the item is for
  // (order 32.2); leave it out when the code does not know.
  detail?: Record<string, string | number | boolean>;
  // Only for an operation recorded later than it happened (a replayed failure, an operation
  // found again through the product's own record): the moment it really happened. It tells
  // earlier content from new content; the date of the record itself would not (order 30.3).
  occurredAt?: string | null;
}

export interface OperationResult extends OriginState {
  id: string;
  version: number;
  duplicate: boolean;
}

// Records one server-side operation and the origin that follows from it.
export async function recordContentOperation(input: OperationInput): Promise<OperationResult> {
  const db = await service();
  const sources = await Promise.all((input.sources ?? []).map((s) => readProvenance(s)));
  const sourceStates = sources.map((s): OriginState => (s ? { origin: s.origin, uncertain: s.uncertain } : UNKNOWN_ORIGIN));
  const sourceIds = sources.flatMap((s) => (s ? [s.id] : []));

  for (let attempt = 0; attempt < 4; attempt++) {
    const current = await readProvenance(input);
    const next = deriveOrigin(current ? { origin: current.origin, uncertain: current.uncertain } : null, {
      kind: input.kind, sources: sourceStates, ...(input.established !== undefined ? { established: input.established } : {}),
    });
    const { data, error } = await db.rpc("content_provenance_apply", {
      p_product: input.product, p_content_ref: input.contentRef, p_media: input.media,
      p_user: input.userId ?? null, p_project: input.projectId ?? null, p_order: input.orderId ?? null,
      p_operation_key: input.operationKey, p_kind: input.kind,
      p_provider: input.provider ?? null, p_generator: input.generator ?? null, p_sources: sourceIds,
      p_origin: next.origin, p_uncertain: next.uncertain, p_expected_version: current?.version ?? 0,
      p_detail: { ...(input.detail ?? {}), ...(input.occurredAt ? { occurred_at: input.occurredAt } : {}), missing_sources: sources.length - sourceIds.length },
    });
    if (error) fail("recording an operation", error);
    if (data?.status === "conflict") continue;
    // The documented purpose after this operation. A repeated operation changes nothing.
    if (data?.status !== "duplicate") {
      const purpose = derivePurpose(current ? { purpose: current.purpose } : null, readPurpose(input.detail?.["purpose"]), sources.map((s) => s?.purpose ?? null));
      if (purpose !== (current?.purpose ?? null)) {
        const saved = await db.from("content_provenance").update({ purpose }).eq("id", data.id);
        if (saved.error) fail("recording the purpose", saved.error);
      }
    }
    return { id: data.id, version: data.version, origin: data.origin as Origin, uncertain: data.uncertain, duplicate: data.status === "duplicate" };
  }
  return fail("recording an operation", "the item kept changing");
}

// Stores markings the server itself verified on an item (for example a provider's content credentials).
export async function recordExistingMarks(key: ContentKey, marks: ExistingMarks): Promise<void> {
  const db = await service();
  const current = await readProvenance(key);
  if (!current) return fail("recording existing markings", "no provenance record");
  const { data, error } = await db.from("content_provenance")
    .update({ existing_marks: { ...current.existing, ...marks }, updated_at: new Date().toISOString() })
    .eq("id", current.id).eq("version", current.version).select("id");
  if (error || !data?.length) fail("recording existing markings", error ?? "the item changed");
}

// Stores what the server found when it inspected an item's file (stage 2). `marks` holds only what
// may count as an existing marking: verified ones, and claims that are kept as claims. Missing,
// incomplete, invalid and unverifiable markings stay visible in `inspection`.
export async function registerInspection(key: ContentKey, inspection: Record<string, unknown>, marks: ExistingMarks): Promise<void> {
  const db = await service();
  const current = await readProvenance(key);
  if (!current) return fail("recording an inspection", "no provenance record");
  const now = new Date().toISOString();
  const { data, error } = await db.from("content_provenance")
    .update({ inspection, inspected_at: now, existing_marks: marks, updated_at: now })
    .eq("id", current.id).eq("version", current.version).select("id");
  if (error || !data?.length) fail("recording an inspection", error ?? "the item changed");
}

export interface MarkingSettings {
  enforced: boolean;
  // Whether the marking engines may run. Locked off in the database until the owner authorizes it.
  processingEnabled: boolean;
  // Whether background marking jobs may be taken (order 30.1). Locked off as well.
  schedulingEnabled: boolean;
  // Origin recording began at this moment: an item created before it is earlier (legacy) content.
  recordingSince: string | null;
}
export async function readMarkingSettings(): Promise<MarkingSettings> {
  const db = await service();
  const { data, error } = await db.from("content_marking_settings").select("enforced, processing_enabled, scheduling_enabled, recording_since").maybeSingle();
  if (error) fail("reading the settings", error);
  return { enforced: !!data?.enforced, processingEnabled: !!data?.processing_enabled, schedulingEnabled: !!data?.scheduling_enabled, recordingSince: data?.recording_since ?? null };
}

export interface MarkingRecordRow extends OriginState {
  id: string;
  status: string;
  outcome: "mark" | "none" | "review";
  ruleVersion: string;
  provider: string | null;
  generator: string | null;
  visible: string;
  watermark: string;
  credentials: string;
  attempts: number;
  product: string;
  provenanceId: string;
  userId: string | null;
  projectId: string | null;
  orderId: string | null;
  failureReason: string | null;
}
export async function readMarkingRecord(recordId: string): Promise<MarkingRecordRow | null> {
  const db = await service();
  const { data, error } = await db.from("content_marking_records")
    .select("id, status, outcome, rule_version, provider, generator, origin, uncertain, visible, watermark, credentials, attempts, product, provenance_id, user_id, project_id, order_id, failure_reason")
    .eq("id", recordId).maybeSingle();
  if (error) fail("reading a marking record", error);
  if (!data) return null;
  return {
    id: data.id, status: data.status, outcome: data.outcome, ruleVersion: data.rule_version, provider: data.provider, generator: data.generator,
    origin: data.origin as Origin, uncertain: data.uncertain, visible: data.visible, watermark: data.watermark, credentials: data.credentials,
    attempts: Number(data.attempts ?? 0),
    product: String(data.product), provenanceId: String(data.provenance_id),
    userId: data.user_id ?? null, projectId: data.project_id ?? null, orderId: data.order_id ?? null,
    failureReason: data.failure_reason ?? null,
  };
}

// The marked copy of a released file: a separate object, the original is never replaced.
export interface MarkedCopy {
  bucket: string;
  path: string;
  // "sha256:<hex>" and size of the stored object, as storage reports them.
  sha256: string;
  size: number;
}
// Records where the marked copy is, while the record is still held. False = the lease is no longer ours.
export async function saveMarkedCopy(recordId: string, token: string, copy: MarkedCopy): Promise<boolean> {
  const db = await service();
  const { data, error } = await db.rpc("content_marking_set_output", {
    p_record_id: recordId, p_token: token, p_bucket: copy.bucket, p_path: copy.path, p_sha256: copy.sha256, p_size: copy.size,
  });
  if (error) fail("recording the marked copy", error);
  return !!data;
}

export interface ProcessingReport {
  durationMs: number;
  // Null unless an engine reported what it cost.
  cost: { amount: number; currency: string } | null;
  detail: Record<string, unknown>;
}
// Saves duration, cost and step results of a claimed record. False = the lease is no longer ours.
export async function reportProcessing(recordId: string, token: string, report: ProcessingReport): Promise<boolean> {
  const db = await service();
  const { data, error } = await db.rpc("content_marking_report", {
    p_record_id: recordId, p_token: token, p_duration_ms: Math.round(report.durationMs),
    p_cost: report.cost?.amount ?? null, p_currency: report.cost?.currency ?? null, p_processing: report.detail,
  });
  if (error) fail("reporting the processing", error);
  return !!data;
}

export interface DecisionRecord {
  status: "ok" | "duplicate" | "no_provenance";
  recordId: string | null;
  recordStatus: string | null;
  decision: MarkingDecision | null;
}

// What the engines reported the marking of a record cost, when they reported it.
export async function readRecordCost(recordId: string): Promise<{ amount: number; currency: string } | null> {
  const db = await service();
  const { data, error } = await db.from("content_marking_records").select("cost, cost_currency").eq("id", recordId).maybeSingle();
  if (error) fail("reading a marking record", error);
  const amount = Number(data?.cost ?? 0);
  return amount > 0 && data?.cost_currency ? { amount, currency: String(data.cost_currency) } : null;
}

// Decides and records what one file to be released needs. outputRef names that file (its storage key).
// Content without a provenance record gets no decision: unknown material is never labelled by default.
// `embedded` = the file is a part of a composed page that carries the visible disclosure itself
// (order 30.2); its output reference must then differ from the same file handed out by itself.
// `policy` = the saved administrative rules (order 32). Under an administrator's "review" rule
// the central decision is kept as the reason, but every channel waits for a person; such a
// decision has its own rule version, so it never replaces a finished one.
export async function decideAndRecord(key: ContentKey, outputRef: string, embedded = false, policy?: MarkingPolicy | null): Promise<DecisionRecord> {
  const db = await service();
  for (let attempt = 0; attempt < 4; attempt++) {
    const row = await readProvenance(key);
    if (!row) return { status: "no_provenance", recordId: null, recordStatus: null, decision: null };
    const central = decideMarking({ origin: row.origin, uncertain: row.uncertain, media: row.media, existing: row.existing, ...(embedded ? { embedded: true, purpose: row.purpose } : {}) });
    const rule = central.outcome === "mark"
      ? await ruleFor(policy, { provenanceId: row.id, version: row.version, product: key.product, media: row.media, origin: row.origin }, outputRef)
      : { version: MARKING_RULE_VERSION, review: false };
    const held = (c: MarkingDecision["visible"]): MarkingDecision["visible"] => (c === "required" ? "review" : c);
    const decision: MarkingDecision = rule.review
      ? { ...central, ruleVersion: rule.version, outcome: "review", visible: held(central.visible), watermark: held(central.watermark), credentials: held(central.credentials), reasons: [...central.reasons, REVIEW_REASON] }
      : central;
    const { data, error } = await db.rpc("content_marking_decide", {
      p_provenance_id: row.id, p_output_ref: outputRef, p_expected_version: row.version, p_rule_version: rule.version,
      p_outcome: decision.outcome, p_visible: decision.visible, p_watermark: decision.watermark, p_credentials: decision.credentials,
      p_reasons: decision.reasons,
    });
    if (error) fail("recording a decision", error);
    if (data?.status === "conflict") continue;
    if (data?.status === "missing") return { status: "no_provenance", recordId: null, recordStatus: null, decision: null };
    return { status: data.status, recordId: data.record_id, recordStatus: data.record_status, decision };
  }
  return fail("recording a decision", "the item kept changing");
}

// Takes a record for marking. Null = another worker holds it, or it needs no work.
export async function claimMarking(recordId: string, leaseSeconds = 300): Promise<string | null> {
  const db = await service();
  const { data, error } = await db.rpc("content_marking_claim", { p_record_id: recordId, p_lease_seconds: leaseSeconds });
  if (error) fail("claiming a marking", error);
  return (data as string | null) ?? null;
}

export type FinishStatus = "verified" | "applied" | "failed" | "stale";

// Reports the result. The database marks the record verified only when every required channel is verified.
export async function finishMarking(recordId: string, token: string, result: { ok: true; results: MarkingResults } | { ok: false; reason: string }): Promise<FinishStatus> {
  const db = await service();
  const { data, error } = await db.rpc("content_marking_finish", {
    p_record_id: recordId, p_token: token, p_ok: result.ok,
    p_verification: result.ok ? result.results : {}, p_failure: result.ok ? null : result.reason,
  });
  if (error) fail("finishing a marking", error);
  return data as FinishStatus;
}

export interface ReleaseCheck {
  // False while enforcement is switched off: the answer is informative and nothing is blocked.
  enforced: boolean;
  // The file has a current decision that is verified or needs no marking.
  complete: boolean;
  allowed: boolean;
  reason: string;
  recordId: string | null;
  // The recorded origin of the item, null when it has no origin record.
  origin: Origin | null;
  // The marked copy to hand out instead of the original, when one is recorded.
  marked: MarkedCopy | null;
}

// The guard a release path asks before a file leaves. On an error the answer is "not allowed".
// createdAt (when the product knows it) tells earlier content from new content without a record.
// `policy`: the saved administrative rules; the check then looks at the decision made under the
// rules that apply to this very file (the same choice decideAndRecord makes).
export async function checkRelease(key: ContentKey, outputRef: string, createdAt?: string | null, policy?: MarkingPolicy | null): Promise<ReleaseCheck> {
  const db = await service();
  let ruleVersion = MARKING_RULE_VERSION;
  if (productHasReview(policy, key.product)) {
    try {
      const row = await readProvenance(key);
      if (row) ruleVersion = (await ruleFor(policy, { provenanceId: row.id, version: row.version, product: key.product, media: row.media, origin: row.origin }, outputRef)).version;
    } catch (error) {
      console.error("Content marking: the rule of a release could not be read.", error);
      return { enforced: true, complete: false, allowed: false, reason: "check_failed", recordId: null, origin: null, marked: null };
    }
  }
  const { data, error } = await db.rpc("content_release_check", {
    p_product: key.product, p_content_ref: key.contentRef, p_output_ref: outputRef, p_rule_version: ruleVersion,
    p_created_at: createdAt ?? null,
  });
  if (error || !data) {
    console.error("Content marking: the release check failed.", error);
    return { enforced: true, complete: false, allowed: false, reason: "check_failed", recordId: null, origin: null, marked: null };
  }
  const marked: MarkedCopy | null = data.marked_bucket && data.marked_path && data.marked_sha256 && data.marked_size
    ? { bucket: String(data.marked_bucket), path: String(data.marked_path), sha256: String(data.marked_sha256), size: Number(data.marked_size) }
    : null;
  return { enforced: !!data.enforced, complete: !!data.complete, allowed: !!data.allowed, reason: String(data.reason), recordId: data.record_id ?? null, origin: (data.origin as Origin | null) ?? null, marked };
}

// A finished record whose marked copy storage reports as removed is opened for marking again.
export async function reopenMarkingRecord(recordId: string): Promise<boolean> {
  const db = await service();
  const { data, error } = await db.rpc("content_marking_reopen", { p_record_id: recordId });
  if (error) fail("reopening a marking record", error);
  return !!data;
}

// ---- Operations whose origin record could not be written (order 30.1) ----------------------------
// Such an item is never treated as ordinary unknown content: the release check answers
// "provenance_recording_failed" for it until the operation has been recorded again.

export async function noteProvenanceFailure(input: OperationInput, reason: string): Promise<void> {
  const db = await service();
  const { error } = await db.rpc("content_provenance_failure_note", {
    p_product: input.product, p_content_ref: input.contentRef, p_operation_key: input.operationKey, p_kind: input.kind,
    p_input: input, p_error: reason.slice(0, 500),
  });
  if (error) fail("recording a failed operation", error);
}

interface FailureRow { id: string; input: OperationInput; created_at?: string | null }
async function replayFailures(rows: FailureRow[]): Promise<{ recovered: number; pending: number }> {
  const db = await service();
  let recovered = 0;
  let pending = 0;
  for (const row of rows) {
    try {
      // The operation key makes this safe to repeat: an operation is recorded once.
      // The failure was kept when the operation happened: that moment is the operation's own.
      await recordContentOperation({ ...row.input, occurredAt: row.input.occurredAt ?? row.created_at ?? null });
      const now = new Date().toISOString();
      const { error } = await db.from("content_provenance_failures").update({ status: "recovered", recovered_at: now, updated_at: now }).eq("id", row.id).eq("status", "pending");
      if (error) fail("closing a recovered operation", error);
      recovered++;
    } catch (error) {
      pending++;
      await noteProvenanceFailure(row.input, error instanceof Error ? error.message : "error").catch(() => undefined);
    }
  }
  return { recovered, pending };
}

// Records again what could not be recorded for one item, oldest first.
export async function recoverProvenance(key: ContentKey): Promise<{ recovered: number; pending: number }> {
  const db = await service();
  const { data, error } = await db.from("content_provenance_failures").select("id, input, created_at")
    .eq("product", key.product).eq("content_ref", key.contentRef).eq("status", "pending").order("created_at", { ascending: true }).limit(20);
  if (error) fail("reading failed operations", error);
  return replayFailures((data ?? []) as FailureRow[]);
}

// The same for the oldest failed operations of any item (the background run).
export async function recoverProvenanceBacklog(limit = 20): Promise<{ recovered: number; pending: number }> {
  const db = await service();
  const { data, error } = await db.from("content_provenance_failures").select("id, input, created_at")
    .eq("status", "pending").order("updated_at", { ascending: true }).limit(Math.min(Math.max(limit, 1), 100));
  if (error) fail("reading failed operations", error);
  return replayFailures((data ?? []) as FailureRow[]);
}

export type { Channel };
