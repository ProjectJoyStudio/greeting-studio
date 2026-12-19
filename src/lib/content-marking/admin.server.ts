// AI Content Marking Management, server side (order 31). Every function here is reached only
// through admin.functions.ts after the caller's rights were checked; reads use server rights
// because the marking tables are closed to browsers. Lease tokens, storage paths, prompts and
// operation details are never selected: the pages show identifiers and states, not private files.
// Writes go through database functions that check the administrator again and write the audit log.
import {
  CONFIG_SCHEMAS, DEFAULT_APPEARANCE, DEFAULT_FINANCE, ENGINE_SLOTS, MARKING_VIEW_PERMISSION, MARK_PAGE_SIZE, NO_MARK_ADMIN_RIGHTS, RULE_MEDIA,
  appearanceSchema, engineFitsSlot, enginesSchema, financeSchema, groupState, ratesSchema, rulesSchema,
  type ActionResult, type BacklogLimitsData, type ExpenseWarning, type InfraItem, type MarkReadiness, type MarkState, type MarkWarnings, type BatchRow, type ConfigChange, type ConfigSection, type EngineRow, type EngineSelection,
  type MarkAdminRights, type MarkAppearance, type MarkRates, type MarkRatesData, type MarkEnginesData, type MarkExpenses, type MarkFinance, type MarkGrantRow, type MarkJobRow,
  type MarkMonitor, type MarkPage, type MarkQueueData, type MarkRecordDetail, type MarkRecordRow, type MarkRules, type MarkSecurity,
  type MarkSettingsData, type MarkStats, type MarkStep, type OriginFailureRow, type ProviderRow, type QueueView, type RecordFilters,
  type RuleMedia, type SaveResult, type Saved,
} from "./admin-model";
import { readSavedConfig } from "./config.server";
import { MARKING_PRODUCTS, MARKING_RULE_VERSION, decideMarking } from "./model";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loose = any;
async function service(): Promise<Loose> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}

const fail = (what: string, error: unknown): never => {
  console.error(`Content marking administration: ${what} could not be read.`, error);
  throw new Error("unavailable");
};

// ---- Rights ----
/** Super Admin and Admin: everything. An Editor: viewing only, and only with the one permission. Unreadable rights are no rights. */
export async function markAdminRights(userId: string): Promise<MarkAdminRights> {
  try {
    const { staffStanding } = await import("@/lib/admin/generators/permissions.server");
    const standing = await staffStanding(userId);
    if (standing.superAdmin) return { view: true, manage: true, superAdmin: true };
    if (standing.role === "admin") return { view: true, manage: true, superAdmin: false };
    return { view: standing.role !== null && standing.permissions.includes(MARKING_VIEW_PERMISSION), manage: false, superAdmin: false };
  } catch (err) {
    console.error("Content marking administration rights could not be read; nothing is allowed.", err);
    return NO_MARK_ADMIN_RIGHTS;
  }
}
export async function requireMarkView(userId: string): Promise<MarkAdminRights> {
  const rights = await markAdminRights(userId);
  if (!rights.view) throw new Error("forbidden");
  return rights;
}
/** Settings, engines, limits, retries, batches and expenses: Admin and Super Admin only. */
export async function requireMarkManage(userId: string): Promise<MarkAdminRights> {
  const rights = await markAdminRights(userId);
  if (!rights.manage) throw new Error("forbidden");
  return rights;
}

export async function listMarkGrants(): Promise<MarkGrantRow[]> {
  const { listStaffGrants } = await import("@/lib/admin/generators/permissions.server");
  const rows = await listStaffGrants([MARKING_VIEW_PERMISSION]);
  return rows.filter((r) => r.role === "editor").map((r) => ({ userId: r.userId, email: r.email, granted: r.permissions.length > 0 }));
}
export async function setMarkGrant(actor: string, userId: string, grant: boolean): Promise<void> {
  const { setStaffGrant } = await import("@/lib/admin/generators/permissions.server");
  await setStaffGrant(actor, userId, MARKING_VIEW_PERMISSION, grant, "ai_marking");
}

// ---- Lists ----
type Paged = { data: unknown[] | null; error: { code?: string } | null; count: number | null };
/** One screenful. A page past the end is an empty page, not an error. */
async function paged<T>(what: string, query: { range: (a: number, b: number) => PromiseLike<Paged> }, page: number): Promise<MarkPage<T>> {
  const start = (page - 1) * MARK_PAGE_SIZE;
  const { data, error, count } = await query.range(start, start + MARK_PAGE_SIZE - 1);
  if (error && error.code !== "PGRST103") fail(what, error);
  return { rows: (data ?? []) as T[], total: count ?? 0, page, pageSize: MARK_PAGE_SIZE };
}
const worker = async (): Promise<boolean> => (await import("./worker.server")).workerAvailability().available;

// ---- Statistics and monitoring ----
export async function markStats(from: string | null, to: string | null): Promise<MarkStats> {
  const db = await service();
  const { data, error } = await db.rpc("content_marking_admin_stats", { p_from: from, p_to: to });
  if (error || !data) fail("statistics", error);
  return { ...(data as MarkStats), groups: (data as MarkStats).groups ?? [] };
}
export async function markMonitor(): Promise<MarkMonitor> {
  const db = await service();
  const { data, error } = await db.rpc("content_marking_admin_monitor");
  if (error || !data?.settings || !data?.jobs || !data?.records) fail("monitoring", error);
  return { ...(data as Omit<MarkMonitor, "workerConfigured">), workerConfigured: await worker() };
}

// ---- Saved configuration ----
async function saved<T>(section: ConfigSection, parse: (value: unknown) => T | null, fallback: T): Promise<Saved<T>> {
  const row = await readSavedConfig(section).catch((error) => fail("settings", error));
  if (!row) return { value: fallback, version: 0, updatedAt: null, ruleVersion: null };
  // A stored value this version of the site cannot read is shown as the default, with its real
  // version, so a save replaces it instead of failing on a version conflict.
  return { ...row, value: parse(row.value) ?? fallback };
}
const parsed = <T,>(schema: { safeParse: (value: unknown) => { success: true; data: T } | { success: false } }) => (value: unknown): T | null => {
  const result = schema.safeParse(value);
  return result.success ? result.data : null;
};
const savedAppearance = (): Promise<Saved<MarkAppearance>> => saved("appearance", parsed<MarkAppearance>(appearanceSchema), DEFAULT_APPEARANCE);
const savedRules = (): Promise<Saved<MarkRules>> => saved("rules", parsed<MarkRules>(rulesSchema), {});
const savedEngines = (): Promise<Saved<EngineSelection>> => saved("engines", parsed<EngineSelection>(enginesSchema), {});
const savedFinance = (): Promise<Saved<MarkFinance>> => saved("finance", parsed<MarkFinance>(financeSchema), DEFAULT_FINANCE);
const savedRates = (): Promise<Saved<MarkRates>> => saved("rates", parsed<MarkRates>(ratesSchema), {});

export async function markSettings(): Promise<MarkSettingsData> {
  const db = await service();
  const [appearance, rules, history] = await Promise.all([
    savedAppearance(), savedRules(),
    db.from("content_marking_admin_config_history").select("section, version, rule_version, changed_by, changed_at")
      .order("changed_at", { ascending: false }).limit(20),
  ]);
  if (history.error) fail("settings history", history.error);
  const mandatory = Object.fromEntries(RULE_MEDIA.map((media) => {
    const d = decideMarking({ origin: "ai_generated", uncertain: false, media });
    return [media, { visible: d.visible, watermark: d.watermark, credentials: d.credentials }];
  })) as Record<RuleMedia, { visible: string; watermark: string; credentials: string }>;
  return {
    appearance, rules, ruleVersion: MARKING_RULE_VERSION, products: MARKING_PRODUCTS.filter((p) => p !== "other"), mandatory,
    history: ((history.data ?? []) as Array<Record<string, unknown>>).map((h): ConfigChange => ({
      section: String(h["section"]), version: Number(h["version"]), ruleVersion: typeof h["rule_version"] === "string" ? h["rule_version"] : null,
      changedBy: typeof h["changed_by"] === "string" ? h["changed_by"] : null, changedAt: String(h["changed_at"]),
    })),
  };
}

/** Saves one section. The database checks the administrator, the permitted ranges and the version, and writes history and audit. */
export async function saveMarkConfig(adminId: string, section: ConfigSection, value: unknown, expectedVersion: number): Promise<SaveResult> {
  const checked = CONFIG_SCHEMAS[section].safeParse(value);
  if (!checked.success) return { ok: false, code: "invalid" };
  if (section === "engines") {
    // Only engines that are registered and belong to the slot can be chosen.
    const { MARKING_ENGINES } = await import("./registry");
    const selection = checked.data as EngineSelection;
    for (const slot of ENGINE_SLOTS) {
      for (const id of [selection[slot]?.primary, selection[slot]?.backup]) {
        if (id && !MARKING_ENGINES.some((e) => e.id === id && e.source !== "provider" && engineFitsSlot(e, slot))) return { ok: false, code: "invalid" };
      }
      if (selection[slot]?.primary && selection[slot]?.primary === selection[slot]?.backup) return { ok: false, code: "invalid" };
    }
  }
  if (section === "rates") {
    // A rate can be saved only for an engine that is registered.
    const { MARKING_ENGINES } = await import("./registry");
    for (const id of Object.keys(checked.data as MarkRates)) {
      if (!MARKING_ENGINES.some((e) => e.id === id)) return { ok: false, code: "invalid" };
    }
  }
  const db = await service();
  const { data, error } = await db.rpc("content_marking_admin_config_save", {
    p_admin: adminId, p_section: section, p_value: checked.data, p_expected_version: expectedVersion, p_rule_version: MARKING_RULE_VERSION,
  });
  if (error || !data) return { ok: false, code: "failed" };
  if (data.ok === true) return { ok: true, version: Number(data.version) };
  const code = String(data.error);
  return { ok: false, code: code === "forbidden" || code === "invalid" || code === "conflict" ? code : "failed" };
}

// ---- Engines ----
async function engineRows(): Promise<EngineRow[]> {
  const db = await service();
  const { MARKING_ENGINES } = await import("./registry");
  const { data, error } = await db.rpc("content_marking_admin_engines");
  if (error) fail("engine records", error);
  const recorded = new Map<string, Record<string, unknown>>(((data ?? []) as Array<Record<string, unknown>>).map((r) => [String(r["engine"]), r]));
  return MARKING_ENGINES.map((e): EngineRow => {
    const a = e.availability();
    const r = recorded.get(e.id);
    return {
      id: e.id, source: e.source, channel: e.channel, media: [...e.media], formats: [...e.formats], role: e.role ?? "primary", paid: e.paid === true,
      available: a.available, reason: a.available ? null : a.reason,
      applied: Number(r?.["applied"] ?? 0), failures: Number(r?.["failures"] ?? 0), unavailable: Number(r?.["unavailable"] ?? 0),
      lastFailure: typeof r?.["last_failure"] === "string" ? r["last_failure"] : null, lastReason: typeof r?.["last_reason"] === "string" ? r["last_reason"] : null,
    };
  });
}

// What providers state about their own marking. Expectations only, shown as such: nothing is
// asked from a provider here and no key or account setting is read.
async function providerRows(): Promise<ProviderRow[]> {
  const { providerMarkingProfile } = await import("./providers");
  const cases = [
    ["Runware", null, "png"], ["Runware", null, "mp4"], ["Runware", null, "mp3"],
    ["Replicate", "openai/gpt-image", "png"], ["Replicate", "google/nano-banana", "png"], ["Replicate", "google/imagen", "png"], ["Replicate", "google/veo", "mp4"],
  ] as const;
  return cases.map(([provider, model, format]): ProviderRow => {
    const p = providerMarkingProfile(provider, model, format);
    return { provider, model, format, activation: p.activation, credentials: p.credentials, watermark: p.watermark, scheme: p.watermarkScheme, publicDetector: p.publicDetector };
  });
}

export async function markEngines(): Promise<MarkEnginesData> {
  const [engines, providers, selection, workerConfigured] = await Promise.all([engineRows(), providerRows(), savedEngines(), worker()]);
  return { engines, providers, selection, workerConfigured };
}

// Order 32: the state of every part of the infrastructure, from saved configuration, recorded
// work and the worker's last signed answer about itself. Nothing is contacted to build this page.
export async function markSecurity(): Promise<MarkSecurity> {
  const db = await service();
  const [monitor, engines, stored] = await Promise.all([
    markMonitor(), engineRows(),
    db.from("content_marking_infrastructure").select("worker_result, worker_error, worker_report, worker_checked_at").maybeSingle(),
  ]);
  if (stored.error) fail("infrastructure", stored.error);
  // Marked copies are written only next to files in the private R2 storage: a product whose new
  // files still go to the earlier storage could not have its files marked.
  const routing = await db.from("storage_product_routing").select("product, mode");
  if (routing.error) fail("storage routing", routing.error);
  const outsideR2 = ((routing.data ?? []) as Array<{ product: string; mode: string }>).some((r) => r.mode !== "r2");
  const of = (channel: string) => groupState(engines.filter((e) => e.channel === channel));
  const workerUsed = engines.some((e) => e.id.startsWith("pj.worker.") && e.applied > 0);
  const row = (stored.data ?? {}) as Record<string, unknown>;
  const answered = row["worker_result"] === "ok";
  const report = (answered && row["worker_report"] && typeof row["worker_report"] === "object" ? row["worker_report"] : {}) as Record<string, unknown>;
  const part = (name: string): Record<string, unknown> => (report[name] && typeof report[name] === "object" ? (report[name] as Record<string, unknown>) : {});
  const signing = part("signing"), trust = part("trust"), libraries = part("libraries");
  const certificate = (signing["certificate"] && typeof signing["certificate"] === "object" ? signing["certificate"] : {}) as Record<string, unknown>;
  const configured = monitor.workerConfigured;
  const item = (state: MarkState, ...facts: Array<string | false | null | undefined>): InfraItem => ({ state, facts: facts.filter((f): f is string => !!f) });

  const worker = !configured ? item("unavailable", "address_or_secret_missing")
    : answered || workerUsed ? item("configured", answered && "answered_signed_question", workerUsed && "recorded_work")
    : item("unverified", "saved_never_answered", row["worker_result"] === "failed" && "last_check_failed");
  // The same secret signs requests and answers: an accepted answer proves both sides hold it.
  const auth = !configured ? item("unavailable", "secret_missing")
    : answered || workerUsed ? item("configured", "signed_answer_accepted")
    : item("unverified", row["worker_error"] === "worker_secret_rejected" ? "secret_rejected_by_worker" : "secret_saved_not_proven");
  const hasCertificate = certificate["present"] === true && signing["private_key"] === true && libraries["c2pa"] === true;
  const cert = !configured ? item("unavailable", "worker_missing")
    : !answered ? item("unverified", "worker_not_asked")
    : !hasCertificate ? item("unavailable", certificate["present"] !== true && "certificate_missing", signing["private_key"] !== true && "private_key_missing", libraries["c2pa"] !== true && "library_missing")
    : certificate["expired"] === true ? item("unavailable", "certificate_expired")
    : of("credentials") === "configured" ? item("configured", "signature_recorded", certificate["expired"] === false && "validity_checked")
    : item("unverified", "installed_no_signature_yet", certificate["expired"] === null || certificate["expired"] === undefined ? "validity_not_readable" : "validity_checked");
  const trusted = !configured ? item("unavailable", "worker_missing")
    : !answered ? item("unverified", "worker_not_asked")
    : trust["anchors"] === true ? item("unverified", "trust_list_installed", trust["revocation_fetch"] === true ? "revocation_checked" : "revocation_not_checked")
    : item("unavailable", "no_trust_list");
  const scheduler = monitor.settings.scheduling_enabled ? item("unverified", "switched_on") : item("disabled", "locked_off", "no_schedule_created");

  const need = (...missing: Array<string | false>): MarkReadiness => {
    const list = missing.filter((m): m is string => !!m);
    return { ready: list.length === 0, missing: list };
  };
  const visible = of("visible"), watermark = of("watermark"), credentials = of("credentials");
  return {
    settings: monitor.settings, workerConfigured: configured, workerUsed,
    visible, watermark, credentials, engines,
    infra: { worker, auth, certificate: cert, trust: trusted, scheduler },
    workerCheck: {
      at: typeof row["worker_checked_at"] === "string" ? row["worker_checked_at"] : null,
      result: typeof row["worker_result"] === "string" ? row["worker_result"] : null,
      error: typeof row["worker_error"] === "string" ? row["worker_error"] : null,
    },
    readiness: {
      // Processing can start with the picture icon alone; the other markings need the worker.
      processing: need(visible === "unavailable" && "visible_engine", worker.state !== "configured" && "worker", "owner_authorization"),
      // Enforcement holds files until EVERY mandatory marking is verified: all three kinds must work.
      enforcement: need(worker.state !== "configured" && "worker", watermark === "unavailable" && "watermark_engine",
        (credentials === "unavailable" || cert.state === "unavailable" || cert.state === "unverified" && !hasCertificate) && "signing_certificate",
        outsideR2 && "r2_routing", !monitor.settings.processing_enabled && "processing_first", "owner_authorization"),
      scheduling: need(!monitor.settings.processing_enabled && "processing_first", "background_schedule", "owner_authorization"),
    },
  };
}

/** Asks the worker what it can do and stores its signed answer. One outside request, started by hand. */
export async function checkMarkWorker(adminId: string): Promise<ActionResult> {
  const { askWorkerStatus } = await import("./worker.server");
  const answer = await askWorkerStatus();
  const db = await service();
  const { data, error } = await db.rpc("content_marking_admin_infra_save", {
    p_admin: adminId, p_result: answer.ok ? "ok" : "failed", p_error: answer.ok ? null : answer.error, p_report: answer.ok ? answer.capabilities : {},
  });
  const saved = outcome(data, error);
  if (!saved.ok) return saved;
  return answer.ok ? { ok: true } : { ok: false, code: answer.error };
}

// ---- Expense warnings (order 32) ----
// Reached thresholds are kept until an administrator acknowledges them and are sent once to
// every full administrator through the site's existing in-app notifications. Looking at them
// also looks at the current amounts, so a threshold reached since the last marking is not missed.
export async function markWarnings(adminId: string): Promise<MarkWarnings> {
  const db = await service();
  const { data, error } = await db.rpc("content_marking_expense_warnings_refresh");
  if (error || !data) fail("expense warnings", error);
  const warnings = (Array.isArray(data.warnings) ? data.warnings : []) as ExpenseWarning[];
  const { count, error: unreadError } = await db.from("notification_jobs").select("id", { count: "exact", head: true })
    .eq("user_id", adminId).eq("notification_type", "content_marking.expense_warning").is("read_at", null);
  if (unreadError) fail("expense notifications", unreadError);
  return { warnings, open: warnings.filter((w) => !w.acknowledged_at).length, unread: count ?? 0 };
}

export async function acknowledgeMarkWarning(adminId: string, warningId: string): Promise<ActionResult> {
  const db = await service();
  const { data, error } = await db.rpc("content_marking_admin_warning_ack", { p_admin: adminId, p_warning_id: warningId });
  return outcome(data, error);
}

/** Confirms a file an administrator's stricter rule sent to review; it is then marked by the central rules. */
export async function confirmMarkReview(adminId: string, recordId: string): Promise<ActionResult> {
  const db = await service();
  const { data, error } = await db.rpc("content_marking_admin_review_clear", { p_admin: adminId, p_record_id: recordId });
  return outcome(data, error);
}

// ---- Expenses ----
/** The saved calculation rates and the engines they can be set for (order 32.1). Financial data. */
export async function markRates(): Promise<MarkRatesData> {
  const [{ MARKING_ENGINES }, rates, finance] = await Promise.all([import("./registry"), savedRates(), savedFinance()]);
  return {
    rates, currency: finance.value.currency,
    engines: MARKING_ENGINES.map((e) => ({ id: e.id, source: e.source, paid: e.paid === true })),
  };
}

// ---- Historical catalog pictures (order 32.1) ----
export async function markCatalogOrigins() {
  return (await import("./catalog-origins.server")).catalogOriginState().catch((error) => fail("catalog origins", error));
}
export async function recoverMarkCatalogOrigins(adminId: string) {
  return (await import("./catalog-origins.server")).recoverCatalogOrigins(adminId);
}

export async function markExpenses(from: string | null, to: string | null): Promise<MarkExpenses> {
  const db = await service();
  const [{ data, error }, finance] = await Promise.all([db.rpc("content_marking_admin_expenses", { p_from: from, p_to: to }), savedFinance()]);
  if (error || !data) fail("expenses", error);
  return { ...(data as Omit<MarkExpenses, "finance">), finance };
}

// ---- History ----
const RECORD_COLUMNS = "id, product, provider, generator, origin, uncertain, outcome, visible, watermark, credentials, status, rule_version, user_id, project_id, order_id, attempts, created_at, verified_at, cost, cost_currency, failure_reason";
const recordRow = (r: Record<string, unknown>): MarkRecordRow => {
  const provenance = r["content_provenance"] as { media?: string } | null | undefined;
  const { content_provenance: _joined, ...rest } = r;
  return { ...(rest as unknown as MarkRecordRow), media: provenance?.media ?? null };
};

export async function listMarkRecords(f: RecordFilters, page: number): Promise<MarkPage<MarkRecordRow>> {
  const db = await service();
  let q = db.from("content_marking_records").select(`${RECORD_COLUMNS}, content_provenance!inner(media)`, { count: "exact" });
  if (f.user) q = q.eq("user_id", f.user);
  // The reference shape is checked before it reaches here (no quotes, commas or brackets).
  if (f.ref) q = q.or(`project_id.eq."${f.ref}",order_id.eq."${f.ref}"`);
  if (f.product) q = q.eq("product", f.product);
  if (f.provider) q = q.eq("provider", f.provider);
  if (f.model) q = q.eq("generator", f.model);
  if (f.media) q = q.eq("content_provenance.media", f.media);
  if (f.status) q = q.eq("status", f.status);
  if (f.outcome) q = q.eq("outcome", f.outcome);
  if (f.from) q = q.gte("created_at", f.from);
  if (f.to) q = q.lt("created_at", f.to);
  const result = await paged<Record<string, unknown>>("history", q.order("created_at", { ascending: false }).order("id"), page);
  return { ...result, rows: result.rows.map(recordRow) };
}

const JOB_COLUMNS = "id, product, content_ref, status, attempts, max_attempts, outcome, last_error, usage, user_id, project_id, enqueued_at, updated_at, finished_at, requested_at, backlog_batch_id, content_created_at, history";
const jobRow = (j: Record<string, unknown>): MarkJobRow => ({ ...(j as unknown as MarkJobRow), history: Array.isArray(j["history"]) ? (j["history"] as MarkJobRow["history"]) : [] });

export async function markRecord(recordId: string): Promise<MarkRecordDetail | null> {
  const db = await service();
  const { data: r, error } = await db.from("content_marking_records")
    .select(`${RECORD_COLUMNS}, provenance_id, output_ref, provenance_version, reasons, applied_at, updated_at, duration_ms, verification, processing, marked_sha256, marked_size, marked_path`)
    .eq("id", recordId).maybeSingle();
  if (error) fail("record", error);
  if (!r) return null;
  const [provenance, operations, copies] = await Promise.all([
    db.from("content_provenance").select("id, content_ref, media, origin, uncertain, version, provider, generator, created_at, inspected_at, existing_marks").eq("id", r.provenance_id).maybeSingle(),
    db.from("content_provenance_operations").select("id, kind, provider, generator, origin_after, uncertain_after, created_at, detail").eq("provenance_id", r.provenance_id).order("created_at").limit(200),
    db.from("content_marked_copies").select("id, state, sha256, size, created_at, activated_at").eq("record_id", recordId).order("created_at").limit(50),
  ]);
  if (provenance.error || operations.error || copies.error) fail("record history", provenance.error ?? operations.error ?? copies.error);
  const p = provenance.data as Record<string, unknown> | null;
  const jobs = p
    ? await db.from("content_marking_jobs").select(JOB_COLUMNS).eq("product", r.product).eq("content_ref", p["content_ref"]).order("enqueued_at", { ascending: false }).limit(20)
    : { data: [], error: null };
  if (jobs.error) fail("record jobs", jobs.error);
  const processing = (r.processing && typeof r.processing === "object" ? r.processing : {}) as Record<string, unknown>;
  const object = <T,>(value: unknown): Record<string, T> => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, T>) : {});
  const { provenance_id: _p, processing: _raw, marked_sha256, marked_size, marked_path, existing_marks: _e, ...row } = r as Record<string, unknown>;
  return {
    record: {
      ...(row as unknown as MarkRecordDetail["record"]), media: typeof p?.["media"] === "string" ? p["media"] : null,
      marked: marked_path ? { sha256: (marked_sha256 as string | null) ?? null, size: marked_size === null || marked_size === undefined ? null : Number(marked_size) } : null,
      verification: object(r.verification),
      steps: Array.isArray(processing["steps"]) ? (processing["steps"] as MarkStep[]) : [],
      errors: Array.isArray(processing["errors"]) ? (processing["errors"] as unknown[]).map(String) : [],
      mode: typeof processing["mode"] === "string" ? processing["mode"] : null,
      providerMarking: typeof processing["provider_marking"] === "string" ? processing["provider_marking"] : null,
      appearanceVersion: typeof processing["appearance_version"] === "number" ? processing["appearance_version"] : null,
      reviewByRule: r.status === "needs_review" && Array.isArray(r.reasons) && (r.reasons as unknown[]).includes("administrator_rule_review"),
    },
    provenance: p ? {
      id: String(p["id"]), content_ref: String(p["content_ref"]), media: String(p["media"]), origin: String(p["origin"]), uncertain: p["uncertain"] === true,
      version: Number(p["version"]), provider: (p["provider"] as string | null) ?? null, generator: (p["generator"] as string | null) ?? null,
      created_at: String(p["created_at"]), inspected_at: (p["inspected_at"] as string | null) ?? null, existing: object(p["existing_marks"]),
    } : null,
    operations: ((operations.data ?? []) as Array<Record<string, unknown>>).map((o) => {
      const { detail, ...rest } = o;
      return { ...(rest as unknown as Omit<MarkRecordDetail["operations"][number], "sourceUnestablished">), sourceUnestablished: !!detail && typeof detail === "object" && (detail as Record<string, unknown>)["source_unestablished"] === true };
    }),
    jobs: ((jobs.data ?? []) as Array<Record<string, unknown>>).map(jobRow),
    copies: ((copies.data ?? []) as Array<Record<string, unknown>>).map((c) => ({
      id: String(c["id"]), state: String(c["state"]), sha256: (c["sha256"] as string | null) ?? null,
      size: c["size"] === null || c["size"] === undefined ? null : Number(c["size"]), created_at: String(c["created_at"]), activated_at: (c["activated_at"] as string | null) ?? null,
    })),
  };
}

// ---- Failures and queue ----
export async function markQueue(view: QueueView, page: number): Promise<MarkQueueData> {
  const db = await service();
  const { readBacklogLimits, readBacklogSummary } = await import("./backlog.server");
  const count = async (table: string, status: string): Promise<number> => {
    const { count: n, error } = await db.from(table).select("id", { count: "exact", head: true }).eq("status", status);
    if (error) fail("queue counters", error);
    return n ?? 0;
  };
  const [failedJobs, originPending, summary, limits] = await Promise.all([
    count("content_marking_jobs", "failed"), count("content_provenance_failures", "pending"),
    readBacklogSummary().catch((e) => fail("backlog", e)), readBacklogLimits().catch((e) => fail("backlog limits", e)),
  ]);
  const jobs = view === "jobs"
    ? await paged<Record<string, unknown>>("failed jobs", db.from("content_marking_jobs").select(JOB_COLUMNS, { count: "exact" }).eq("status", "failed")
      .order("updated_at", { ascending: false }).order("id"), page)
    : null;
  const origin = view === "origin"
    ? await paged<OriginFailureRow>("origin failures", db.from("content_provenance_failures")
      .select("id, product, content_ref, kind, error, attempts, status, created_at, updated_at", { count: "exact" }).eq("status", "pending")
      .order("created_at", { ascending: false }).order("id"), page)
    : null;
  const batches = view === "batches" || view === "backlog"
    ? await paged<BatchRow>("batches", db.from("content_marking_backlog_batches")
      .select("id, status, approved_by, approved_at, note, product, job_count, max_concurrency, cost_limit, cost_currency, cost_spent, pause_reason, finished_at", { count: "exact" })
      .order("approved_at", { ascending: false }).order("id"), page)
    : null;
  return {
    failedJobs, originPending, backlogTotal: summary.total, backlog: summary.products, limits,
    jobs: jobs ? { ...jobs, rows: jobs.rows.map(jobRow) } : null, origin, batches,
  };
}

function outcome(data: Loose, error: unknown): ActionResult {
  if (error || !data) return { ok: false, code: "failed" };
  return data.ok === true ? { ok: true } : { ok: false, code: String(data.error ?? "failed") };
}

/** A new bounded run of attempts for a failed job. The existing restart rule applies; no customer credits are involved. */
export async function retryMarkJob(adminId: string, jobId: string): Promise<ActionResult> {
  const db = await service();
  const { data, error } = await db.rpc("content_marking_admin_job_retry", { p_admin: adminId, p_job_id: jobId });
  return outcome(data, error);
}

export async function approveMarkBatch(adminId: string, input: { product: string | null; limit: number; concurrency: number; costLimit: number; note: string | null }): Promise<ActionResult> {
  const { approveBacklogBatch } = await import("./backlog.server");
  const result = await approveBacklogBatch(adminId, input);
  return result.ok ? { ok: true } : { ok: false, code: result.error };
}

export async function pauseMarkBatch(adminId: string, batchId: string, paused: boolean): Promise<ActionResult> {
  const db = await service();
  const { data, error } = await db.rpc("content_marking_backlog_set_paused", {
    p_admin: adminId, p_batch_id: batchId, p_paused: paused, p_reason: paused ? "stopped_by_administrator" : null,
  });
  return outcome(data, error);
}

export async function saveMarkBacklogLimits(adminId: string, limits: Omit<BacklogLimitsData, "costCurrency">): Promise<ActionResult> {
  const db = await service();
  const { data, error } = await db.rpc("content_marking_admin_backlog_limits", {
    p_admin: adminId, p_batch_max: limits.batchMax, p_concurrency: limits.concurrency, p_cost_limit: limits.costLimit,
  });
  return outcome(data, error);
}
