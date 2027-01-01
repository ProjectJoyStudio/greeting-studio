// Server-only: reads and staff actions of the "Generator incidents" page.
// Everything here runs with the server's own access after the caller's rights
// were checked; the incident tables are closed to browser sessions.

import {
  INCIDENT_PERMISSIONS,
  NO_INCIDENT_RIGHTS,
  type IncidentBoard,
  type IncidentDetail,
  type IncidentEventRow,
  type IncidentGrantRow,
  type IncidentJobRow,
  type IncidentPermission,
  type IncidentRights,
  type IncidentRow,
  type RestrictionRow,
  type StaffIncidentState,
} from "./incidents";

async function service() {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}

const known = (value: string): value is IncidentPermission =>
  (INCIDENT_PERMISSIONS as readonly string[]).includes(value);

/** Rights of one signed-in user, read fresh on every request. Unreadable rights are no rights. */
export async function incidentRights(userId: string): Promise<IncidentRights> {
  try {
    const { staffStanding } = await import("@/lib/admin/generators/permissions.server");
    const standing = await staffStanding(userId);
    if (standing.superAdmin) return { superAdmin: true, role: "super_admin", permissions: [...INCIDENT_PERMISSIONS] };
    if (!standing.role) return NO_INCIDENT_RIGHTS;
    // An Editor views incidents only with the section grant (or an incident permission).
    const viewGranted = standing.permissions.includes("section_generator_incidents");
    return { superAdmin: false, role: standing.role, permissions: standing.permissions.filter(known), ...(viewGranted ? { viewGranted } : {}) };
  } catch (err) {
    console.error("Incident rights could not be read; nothing is allowed.", err);
    return NO_INCIDENT_RIGHTS;
  }
}

async function registeredGenerators(): Promise<Array<{ key: string; provider: string; model: string }>> {
  const [{ readCustomGenerators }, { generatorsWith }] = await Promise.all([
    import("@/lib/admin/generators/custom.server"),
    import("@/lib/admin/generators/custom"),
  ]);
  return generatorsWith(await readCustomGenerators()).map((g) => ({ key: g.key, provider: g.provider, model: g.model }));
}

const restrictionOf = (r: {
  id: string; scope: string; target: string; source: string; reason: string | null; restricted_at: string;
}): RestrictionRow => ({
  id: r.id,
  scope: r.scope === "provider" ? "provider" : "model",
  target: r.target,
  source: r.source === "staff" ? "staff" : "auto",
  reason: r.reason,
  restrictedAt: r.restricted_at,
});

/**
 * The page's data. Opening or refreshing the page also runs the bounded
 * incident check (at most once in 45 seconds): it reads the site's own job
 * records, records attempts that have had no final outcome for the review
 * time and updates recorded ones — so a late result shows up without anyone
 * marking it. It never contacts a provider and changes no job.
 */
export async function readIncidentBoard(rights: IncidentRights): Promise<IncidentBoard> {
  const db = await service();
  try {
    await db.rpc("detect_generator_incidents", { p_limit: 50, p_force: false });
  } catch (err) {
    console.error("Generator incidents could not be refreshed; showing what is stored.", err);
  }
  const [incidents, restrictions, config, generators] = await Promise.all([
    db.from("generator_incidents")
      .select("id, kind, generator_key, provider, function_id, state, detected_at, last_response, last_response_at, resolved_at")
      .order("detected_at", { ascending: false }).limit(200),
    db.from("generator_restrictions")
      .select("id, scope, target, source, reason, restricted_at")
      .is("lifted_at", null).order("restricted_at", { ascending: false }),
    db.from("generator_queue_config").select("auto_restriction_enabled, review_seconds, incidents_checked_at").eq("id", true).maybeSingle(),
    registeredGenerators(),
  ]);
  if (incidents.error || restrictions.error || config.error) throw new Error("incidents_unavailable");
  const ids = (incidents.data ?? []).map((i) => i.id);
  const jobs = ids.length
    ? await db.from("generator_incident_jobs").select("incident_id, state").in("incident_id", ids)
    : { data: [], error: null };
  if (jobs.error) throw new Error("incidents_unavailable");
  const count = (incidentId: string, state: string) =>
    (jobs.data ?? []).filter((j) => j.incident_id === incidentId && j.state === state).length;
  // Every restriction that was not lifted by a staff member is still in force.
  const active = (restrictions.data ?? []).map(restrictionOf);
  const byKey = new Map(generators.map((g) => [g.key, g]));
  const rows: IncidentRow[] = (incidents.data ?? []).map((i) => {
    const generator = i.generator_key ? byKey.get(i.generator_key) : undefined;
    const provider = i.provider ?? generator?.provider ?? null;
    return {
      id: i.id,
      kind: i.kind as IncidentRow["kind"],
      generatorKey: i.generator_key,
      model: generator?.model ?? null,
      provider,
      functionId: i.function_id,
      state: i.state as IncidentRow["state"],
      detectedAt: i.detected_at,
      lastResponse: i.last_response,
      lastResponseAt: i.last_response_at,
      resolvedAt: i.resolved_at,
      unresolved: count(i.id, "unresolved"),
      deliveredLate: count(i.id, "delivered_late"),
      failed: count(i.id, "failed"),
      closed: count(i.id, "closed"),
      restriction:
        active.find((r) => r.scope === "model" && r.target === i.generator_key) ??
        active.find((r) => r.scope === "provider" && r.target === provider) ?? null,
    };
  });
  return {
    ok: true,
    rights,
    incidents: rows,
    restrictions: active,
    generators,
    autoRestriction: config.data?.auto_restriction_enabled === true,
    reviewMinutes: Math.round((config.data?.review_seconds ?? 3600) / 60),
    checkedAt: config.data?.incidents_checked_at ?? null,
  };
}

/**
 * The jobs and the history of one incident. Only what resolving it needs:
 * identifiers, times and states — never a prompt, a file, a link to a file,
 * a customer's name or address, or an amount.
 */
export async function readIncidentDetail(incidentId: string): Promise<IncidentDetail> {
  const db = await service();
  const [jobs, events] = await Promise.all([
    db.from("generator_incident_jobs")
      .select("job_key, product, function_id, order_ref, external_id, submitted_at, detected_at, state, nature, source_status, status_at, output_stored, refunded, review_required, resolved_at")
      .eq("incident_id", incidentId).order("submitted_at", { ascending: true }).limit(200),
    db.from("generator_incident_events")
      .select("created_at, action, reason, actor")
      .eq("incident_id", incidentId).order("created_at", { ascending: false }).limit(100),
  ]);
  if (jobs.error || events.error) throw new Error("incidents_unavailable");
  const jobRows: IncidentJobRow[] = (jobs.data ?? []).map((j) => ({
    jobKey: j.job_key,
    product: j.product,
    functionId: j.function_id,
    orderRef: j.order_ref,
    externalId: j.external_id,
    submittedAt: j.submitted_at,
    detectedAt: j.detected_at,
    state: j.state as IncidentJobRow["state"],
    nature: j.nature,
    sourceStatus: j.source_status,
    statusAt: j.status_at,
    outputStored: j.output_stored,
    refunded: j.refunded,
    reviewRequired: j.review_required,
    resolvedAt: j.resolved_at,
  }));
  const eventRows: IncidentEventRow[] = (events.data ?? []).map((e) => ({
    at: e.created_at, action: e.action, reason: e.reason, byStaff: e.actor !== null,
  }));
  return { ok: true, jobs: jobRows, events: eventRows };
}

/** One audited state change; false when the incident already had that state. */
export async function changeIncidentState(actor: string, incidentId: string, state: StaffIncidentState, reason: string): Promise<boolean> {
  const { data, error } = await (await service()).rpc("set_generator_incident_state", {
    p_incident: incidentId, p_state: state, p_actor: actor, p_reason: reason,
  });
  if (error) throw new Error("incident_change_failed");
  return data === true;
}

/**
 * Stops new jobs for one model or one provider account until a staff member
 * restores it. Model settings, assignments and the participation ticks are
 * not touched, and jobs a provider already took stay where they are.
 */
export async function restrictAvailability(
  actor: string, scope: "model" | "provider", target: string, reason: string, incidentId: string | null,
): Promise<void> {
  const generators = await registeredGenerators();
  const exists = scope === "model" ? generators.some((g) => g.key === target) : generators.some((g) => g.provider === target);
  if (!exists) throw new Error("unknown_generator");
  const { error } = await (await service()).rpc("restrict_generator", {
    p_scope: scope, p_target: target, p_actor: actor, p_reason: reason,
    // A restriction need not belong to an incident; the database accepts null here.
    p_incident: incidentId as unknown as string,
  });
  if (error) throw new Error("incident_change_failed");
  (await import("@/lib/admin/generators/runtime.server")).invalidateGeneratorSettings();
}

/** Lets a restricted generator take new jobs again; false when it was not restricted any more. */
export async function restoreAvailability(actor: string, restrictionId: string, reason: string): Promise<boolean> {
  const { data, error } = await (await service()).rpc("restore_generator", {
    p_restriction: restrictionId, p_actor: actor, p_reason: reason,
  });
  if (error) throw new Error("incident_change_failed");
  (await import("@/lib/admin/generators/runtime.server")).invalidateGeneratorSettings();
  return data === true;
}

/** Every Admin and Editor with the incident permissions they hold. Super Admin view only. */
export async function listIncidentGrants(): Promise<IncidentGrantRow[]> {
  const { listStaffGrants } = await import("@/lib/admin/generators/permissions.server");
  return listStaffGrants(INCIDENT_PERMISSIONS);
}

export async function setIncidentGrant(actor: string, userId: string, permission: IncidentPermission, grant: boolean): Promise<void> {
  const { setStaffGrant } = await import("@/lib/admin/generators/permissions.server");
  await setStaffGrant(actor, userId, permission, grant, "incident");
}
