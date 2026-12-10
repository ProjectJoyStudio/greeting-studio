// Server-only helpers of the single Personal Video Greeting order: retention
// window, permanent removal and the administrator recycle bin.

import { PVG_DEFAULT_RETENTION_DAYS, clampRetentionDays } from "./order";

export const PVG_RETENTION_KEY = "pvg_retention_days";

type Admin = Awaited<typeof import("@/integrations/supabase/client.server")>["supabaseAdmin"];

export async function getAdmin(): Promise<Admin> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin as Admin;
}

export async function readRetentionDays(): Promise<number> {
  const supabaseAdmin = await getAdmin();
  const { data } = await supabaseAdmin
    .from("app_settings")
    .select("value")
    .eq("key", PVG_RETENTION_KEY)
    .maybeSingle();
  const raw = (data?.value ?? {}) as { days?: unknown };
  return raw.days === undefined ? PVG_DEFAULT_RETENTION_DAYS : clampRetentionDays(raw.days);
}

export async function writeRetentionDays(days: number, actorUserId: string): Promise<number> {
  const supabaseAdmin = await getAdmin();
  const value = clampRetentionDays(days);
  await supabaseAdmin
    .from("app_settings")
    .upsert(
      { key: PVG_RETENTION_KEY, value: { days: value } as never, updated_by: actorUserId },
      { onConflict: "key" },
    );
  return value;
}


/**
 * Removes the order's records once its files are gone. Financial history is
 * never touched; the order id stays as a permanently deleted marker.
 */
export async function finalizePvgProjectRecord(projectId: string): Promise<void> {
  const supabaseAdmin = await getAdmin();
  // Payment rows (pvg_videos) are kept as financial history; only their file pointers are cleared.
  {
    const { error } = await supabaseAdmin
      .from("pvg_videos")
      .update({ storage_path: null, mix_storage_path: null, silent_path: null } as never)
      .eq("project_id", projectId);
    if (error) throw new Error(error.message);
  }
  for (const table of ["pvg_voiceovers", "pvg_voice_recordings", "pvg_scenes", "pvg_people", "pvg_project_versions"] as const) {
    const { error } = await supabaseAdmin.from(table).delete().eq("project_id", projectId);
    if (error) throw new Error(error.message);
  }
  const { error } = await supabaseAdmin
    .from("pvg_projects")
    .update({
      permanently_deleted: true,
      status: "permanently_deleted",
      selected_scene_id: null,
      purge_after: null,
      scene_description: "",
      greeting_text: "",
      greeting_keywords: "",
    })
    .eq("id", projectId);
  if (error) throw new Error(error.message);
}


/**
 * Every successful automatic save keeps a numbered snapshot, so a failed or
 * damaged save can always fall back to the last healthy version.
 */
export async function recordVersion(projectId: string): Promise<number> {
  const supabaseAdmin = await getAdmin();
  const { data: project } = await supabaseAdmin
    .from("pvg_projects")
    .select("*")
    .eq("id", projectId)
    .maybeSingle();
  if (!project) return 0;

  const version = Number((project as { version?: number }).version ?? 0) + 1;
  const [{ data: people }, { data: scenes }] = await Promise.all([
    supabaseAdmin.from("pvg_people").select("*").eq("project_id", projectId).order("position"),
    supabaseAdmin
      .from("pvg_scenes")
      .select("*")
      .eq("project_id", projectId)
      .order("variation_index"),
  ]);

  await supabaseAdmin.from("pvg_project_versions").insert({
    project_id: projectId,
    user_id: (project as { user_id: string }).user_id,
    version,
    snapshot: { project, people: people ?? [], scenes: scenes ?? [] } as never,
  });
  await supabaseAdmin
    .from("pvg_projects")
    .update({ version, last_saved_at: new Date().toISOString() })
    .eq("id", projectId);

  // Keep the recovery history compact: the twenty latest versions are enough.
  const { data: old } = await supabaseAdmin
    .from("pvg_project_versions")
    .select("id")
    .eq("project_id", projectId)
    .order("version", { ascending: false })
    .range(20, 200);
  const ids = (old ?? []).map((r) => r.id);
  if (ids.length > 0) await supabaseAdmin.from("pvg_project_versions").delete().in("id", ids);
  return version;
}

/** Adds one entry to the permanent credit history stored inside the order. */
export async function appendCreditHistory(
  projectId: string,
  entry: { amount: number; reason: string; balanceAfter?: number },
): Promise<void> {
  const supabaseAdmin = await getAdmin();
  const { data } = await supabaseAdmin
    .from("pvg_projects")
    .select("credit_history")
    .eq("id", projectId)
    .maybeSingle();
  const history = Array.isArray((data as { credit_history?: unknown } | null)?.credit_history)
    ? ((data as { credit_history: unknown[] }).credit_history as unknown[])
    : [];
  await supabaseAdmin
    .from("pvg_projects")
    .update({ credit_history: [...history, { at: new Date().toISOString(), ...entry }] as never })
    .eq("id", projectId);
}

/**
 * Gives a project back to its owner: same project ID, same records and files,
 * nothing generated or charged. The one restore used by every staff screen;
 * the caller checks the permission first. The database function
 * admin_restore_pvg_project decides eligibility and makes the change in one
 * step, so an expired deadline is refused whoever asks:
 * - a project in the owner's recycle bin returns with the status it had
 *   before deletion, only before its recycle-bin deadline;
 * - a finished, downloaded film whose customer access has ended is opened
 *   for its owner again, only before the retention deadline recorded at the
 *   first download; that deadline and the download time are not changed.
 * A project without a recorded deadline is refused ("needs_review").
 */
export async function restoreDeletedPvgProject(
  actorUserId: string,
  projectId: string,
): Promise<{ ok: true; kind: "deleted" | "downloaded" } | { ok: false; reason: string }> {
  const { recordAdminAction } = await import("@/lib/admin/deleted-cards.server");
  const supabaseAdmin = await getAdmin();
  const { data, error } = await supabaseAdmin.rpc("admin_restore_pvg_project" as never, {
    _actor: actorUserId,
    _project: projectId,
  } as never);
  if (error) throw new Error(error.message);
  const res = (data ?? {}) as {
    ok?: boolean; reason?: string; kind?: string; user_id?: string; status?: string;
    previous?: Record<string, unknown>; deadline?: string | null;
  };
  if (res.ok !== true) return { ok: false, reason: res.reason ?? "unavailable" };
  const kind = res.kind === "downloaded" ? "downloaded" : "deleted";

  await recordAdminAction({
    actorUserId,
    action: kind === "deleted" ? "pvg_draft.restored" : "pvg_project.access_restored",
    entityType: "pvg_project",
    entityId: projectId,
    affectedUserId: res.user_id ?? null,
    previous: res.previous ?? {},
    next: { status: res.status ?? null, kind, deadline: res.deadline ?? null },
  });
  return { ok: true, kind };
}
