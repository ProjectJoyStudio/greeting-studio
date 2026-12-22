// Server-only: sends one recorded starting scene to its generator through the
// shared generator queue. The scene row exists before this runs
// (claim_pvg_scene_attempt). Used by the customer's own request and by the
// scheduled sweep, which sends scenes that had to wait for a free generator.
//
// The row's error_code carries the submission step while the scene is
// "pending" without a provider job:
//   null / waiting_for_generator — not sent; may be taken by one runner;
//   dispatching — one runner holds it, nothing sent yet;
//   submitting  — a place is held and the request is going out (counts as
//                 occupied capacity; never sent a second time).

import { isQueueSignal } from "@/lib/admin/generators/failover";

export type SceneSubmission = "accepted" | "queued" | "failed" | "not_owner";

const SCENE_JOB = (id: string) => `personal_video.start_scene:${id}`;
const DEFAULT_WAIT_SECONDS = 6 * 60 * 60;

type Db = { from: (t: string) => any };

async function db(): Promise<Db> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin as unknown as Db;
}

/** The configured waiting limit of starting scenes (generation-queue/wait-limits.ts). */
async function waitSeconds(): Promise<number> {
  const { waitSecondsFor } = await import("@/lib/generation-queue/wait-limits.server");
  return waitSecondsFor("personal_video.start_scene", DEFAULT_WAIT_SECONDS);
}

type SceneClock = { created_at: string; wait_deadline?: string | null };

/**
 * Until when a scene may wait for a generator. New scenes carry the deadline
 * fixed when the attempt was created; a later change of the setting never
 * moves it. Scenes created before that keep the earlier rule (creation time
 * plus the configured limit).
 */
async function sceneDeadline(row: SceneClock): Promise<number> {
  const fixed = row.wait_deadline ? Date.parse(row.wait_deadline) : NaN;
  return Number.isFinite(fixed) ? fixed : Date.parse(row.created_at) + (await waitSeconds()) * 1000;
}

export async function submitScene(input: {
  sceneId: string;
  prompt: string;
  referenceUrls: string[];
  /** The background sweep only looks for a free place and moves on. */
  waitMs?: number;
}): Promise<SceneSubmission> {
  const store = await db();
  const now = () => new Date().toISOString();
  // One runner per scene: only a scene nobody has started to send is taken.
  const { data: held } = await store
    .from("pvg_scenes")
    .update({ error_code: "dispatching", updated_at: now() })
    .eq("id", input.sceneId)
    .eq("status", "pending")
    .is("prediction_id", null)
    .or("error_code.is.null,error_code.eq.waiting_for_generator")
    .select("id, created_at, wait_deadline")
    .maybeSingle();
  if (!held) return "not_owner";
  const left = Math.floor((await sceneDeadline(held as SceneClock) - Date.now()) / 1000);

  try {
    const { startSceneRender } = await import("./generator/image-engine.server");
    const started = await startSceneRender({
      prompt: input.prompt,
      referenceUrls: input.referenceUrls,
      job: {
        sceneId: input.sceneId,
        ...(input.waitMs !== undefined ? { waitMs: input.waitMs } : {}),
        // Past its waiting limit the scene no longer queues: a busy generator then refuses it.
        ...(left >= 60 ? { holdSeconds: left } : {}),
        // The exact generator of this attempt is on record before anything is
        // sent: its key and model, and for an administrator-added model also the
        // provider, version and adapter settings the request is built from.
        beforeSubmit: async (engine) => {
          const { data: marked, error } = await store
            .from("pvg_scenes")
            .update({
              error_code: "submitting", generator_key: engine.key, generator_model: engine.model,
              ...(engine.adapter ? { generator_adapter: engine.adapter } : {}),
              submitted_at: now(), updated_at: now(),
            })
            .eq("id", input.sceneId)
            .eq("status", "pending")
            .eq("error_code", "dispatching")
            .select("id")
            .maybeSingle();
          if (error || !marked) {
            // Nothing has been sent yet.
            throw Object.assign(new Error("The scene submission could not be recorded."), {
              notSent: true,
              code: "checkpoint_failed",
            });
          }
        },
      },
    });
    await store
      .from("pvg_scenes")
      .update({
        status: "processing",
        prediction_id: started.predictionId,
        generator_key: started.engineKey,
        generator_model: started.model,
        error_code: null,
        updated_at: now(),
      })
      .eq("id", input.sceneId);
    return "accepted";
  } catch (err) {
    if (isQueueSignal(err)) {
      // Every permitted generator is busy and nothing was sent: the scene
      // keeps its turn and the scheduled sweep sends it when a place is free.
      await store
        .from("pvg_scenes")
        .update({ error_code: "waiting_for_generator", updated_at: now() })
        .eq("id", input.sceneId)
        .eq("status", "pending")
        .eq("error_code", "dispatching");
      return "queued";
    }
    await store
      .from("pvg_scenes")
      .update({
        status: "failed",
        error_code: "engine_error",
        error_message: err instanceof Error ? err.message.slice(0, 300) : "The engine refused the request.",
        updated_at: now(),
      })
      .eq("id", input.sceneId)
      .eq("status", "pending");
    await (await import("@/lib/admin/generators/runtime.server")).leaveGeneratorQueue(SCENE_JOB(input.sceneId));
    return "failed";
  }
}

/**
 * The durable waiting line of starting scenes, run by the scheduled personal
 * video sweep with no customer page open: sends the oldest waiting scenes as
 * places free up, and closes scenes that can no longer be sent. A starting
 * scene is not charged when it is requested, so closing one returns nothing
 * and uses up no attempt.
 */
export async function dispatchQueuedScenes(limit = 10): Promise<{ sceneQueue: number; scenesSent: number; scenesClosed: number }> {
  const store = await db();
  const runtime = await import("@/lib/admin/generators/runtime.server");
  const now = Date.now();
  const iso = (ms: number) => new Date(ms).toISOString();
  let closed = 0;

  // A runner that stopped before the request went out sent nothing: the scene waits again.
  await store
    .from("pvg_scenes")
    .update({ error_code: "waiting_for_generator", updated_at: iso(now) })
    .eq("status", "pending")
    .is("prediction_id", null)
    .eq("error_code", "dispatching")
    .lt("updated_at", iso(now - 5 * 60 * 1000));
  // A runner that stopped while the request was going out: the provider may or
  // may not have it. It is never sent again; the scene is closed without using
  // an attempt so the project is not blocked.
  const { data: lost } = await store
    .from("pvg_scenes")
    .update({
      status: "failed",
      error_code: "submission_uncertain",
      error_message: "The request to the scene generator was interrupted; it was not repeated.",
      updated_at: iso(now),
    })
    .eq("status", "pending")
    .is("prediction_id", null)
    .eq("error_code", "submitting")
    .lt("updated_at", iso(now - 30 * 60 * 1000))
    .select("id");
  closed += ((lost ?? []) as unknown[]).length;

  const { data } = await store
    .from("pvg_scenes")
    .select("id, project_id, prompt, created_at, wait_deadline")
    .eq("status", "pending")
    .is("prediction_id", null)
    .eq("error_code", "waiting_for_generator")
    .order("created_at", { ascending: true })
    .limit(limit);
  const rows = (data ?? []) as Array<{ id: string; project_id: string; prompt: string | null; created_at: string; wait_deadline: string | null }>;
  // Attended scenes keep their place in line ahead of newer requests.
  await runtime.touchQueuedJobs(rows.map((r) => SCENE_JOB(r.id))).catch(() => undefined);

  let sent = 0;
  for (const row of rows) {
    const expired = now > (await sceneDeadline(row));
    if (expired || !row.prompt) {
      const { data: done } = await store
        .from("pvg_scenes")
        .update({
          status: "failed",
          error_code: expired ? "queue_expired" : "engine_error",
          error_message: expired ? "No generator became free in time; nothing was sent." : "The scene description is missing.",
          updated_at: iso(Date.now()),
        })
        .eq("id", row.id)
        .eq("status", "pending")
        .eq("error_code", "waiting_for_generator")
        .select("id")
        .maybeSingle();
      await runtime.leaveGeneratorQueue(SCENE_JOB(row.id));
      if (done) closed += 1;
      continue;
    }
    // The portraits of the specially added people, signed afresh for this send.
    const { PERSON_COLUMNS, toPerson } = await import("./pvg.server");
    const { addedPeople } = await import("./types");
    const { data: peopleData } = await store.from("pvg_people").select(PERSON_COLUMNS).eq("project_id", row.project_id).order("position");
    const people = await Promise.all(((peopleData ?? []) as Parameters<typeof toPerson>[0][]).map(toPerson));
    const outcome = await submitScene({
      sceneId: row.id,
      prompt: row.prompt,
      referenceUrls: addedPeople(people).map((p) => p.photoUrl).filter((url): url is string => Boolean(url)),
      waitMs: 0,
    });
    if (outcome === "accepted") sent += 1;
    else if (outcome === "failed") closed += 1;
  }
  return { sceneQueue: rows.length, scenesSent: sent, scenesClosed: closed };
}
