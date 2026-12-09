import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

import type { PvgVideoJob } from "./video-render";
import { pvgFinalPrice } from "@/lib/pricing/products";
import { clampDuration } from "./video-setup";
import { pvgPaymentInput } from "./payment-input";

interface ProjectRowLite {
  id: string;
  user_id: string;
  recipient_name: string | null;
  occasion: string | null;
  scene_description: string | null;
  action_description: string | null;
  video_duration_seconds: number | null;
  scene_sounds: boolean | null;
  selected_scene_id: string | null;
  credits_charged: number;
  speech_mode: string | null;
  single_speaker_person_id: string | null;
}

interface PersonLite {
  id: string;
  name: string | null;
  position: number;
  voice_id: string | null;
  role?: string | null;
}

export interface PvgVideoState {
  /** Every film of this order, newest first. */
  variants: PvgVideoJob[];
  /** The newest film — the one whose progress is followed. */
  video: PvgVideoJob | null;
  selectedId: string | null;
  balance: number;
  /** What the next film costs: full price at first, then the fixed price. */
  nextPrice: number;
  hasReady: boolean;
  previousVideoId: string | null;
  /** Length of the next film, in seconds, as the server prices it. */
  durationSeconds: number;
}

/** Every film of one order, finished in the background when needed. */
export const getPvgVideo = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { projectId: string }) => input)
  .handler(async ({ data, context }): Promise<PvgVideoState> => {
    const { supabase, userId } = context;
    const { VIDEO_COLUMNS, reconcileVideo, toVideoJob } = await import("./video-render.server");
    type Row = import("./video-render.server").VideoRow;

    const read = async (): Promise<Row[]> => {
      const { data: rows } = await supabase
        .from("pvg_videos")
        .select(VIDEO_COLUMNS)
        .eq("project_id", data.projectId)
        .eq("user_id", userId)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false });
      return (rows ?? []) as Row[];
    };

    let rows = await read();
    const running = rows.filter(
      (r) =>
        ["pending", "processing", "lipsync", "assets"].includes(r.status) ||
        (r.status === "failed" && r.credits_charged > 0),
    );
    if (running.length > 0) {
      await Promise.all(running.map((row) => reconcileVideo(row.id)));
      rows = await read();
    }

    const { data: wallet } = await supabase
      .from("credit_wallets")
      .select("balance")
      .eq("user_id", userId)
      .maybeSingle();

    // Films the customer already downloaded or shared are kept in the archive
    // but leave the active page. Pricing still counts them.
    const everReady = rows.some((r) => r.status === "ready");
    const active = rows.filter((r) => !r.delivered_at);
    const variants = await Promise.all(active.map((row) => toVideoJob(row)));
    const ready = variants.filter((v) => v.status === "ready");
    const project = await supabase
      .from("pvg_projects")
      .select("video_duration_seconds")
      .eq("id", data.projectId)
      .maybeSingle();
    const seconds = clampDuration(
      (project.data as { video_duration_seconds: number | null } | null)?.video_duration_seconds ??
        10,
    );
    return {
      variants,
      video: variants[0] ?? null,
      selectedId: (ready.find((v) => v.isSelected) ?? ready[0])?.id ?? null,
      balance: (wallet as { balance: number } | null)?.balance ?? 0,
      nextPrice: pvgFinalPrice((await (await import("@/lib/pricing/products.server")).productPrices()).pvg, seconds, everReady),
      hasReady: ready.length > 0,
      previousVideoId: rows[0]?.id ?? null,
      durationSeconds: seconds,
    };
  });

async function loadRow(supabase: unknown, id: string) {
  const { VIDEO_COLUMNS } = await import("./video-render.server");
  const client = supabase as {
    from: (t: string) => {
      select: (c: string) => {
        eq: (c: string, v: string) => { maybeSingle: () => Promise<{ data: unknown }> };
      };
    };
  };
  const { data } = await client.from("pvg_videos").select(VIDEO_COLUMNS).eq("id", id).maybeSingle();
  return data as import("./video-render.server").VideoRow | null;
}

/**
 * Confirms the order and starts one film. The first film costs one credit per
 * second; every further variant of the same order costs a fixed five credits.
 * Credits are taken exactly once, here, and returned whenever a film fails.
 */
export const startPvgVideo = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    (input: { projectId: string; previousVideoId: string | null; again?: boolean | undefined; expectedPrice?: number | undefined }) =>
      pvgPaymentInput.parse(input),
  )
  .handler(
    async ({
      data,
      context,
    }): Promise<{
      ok: boolean;
      error?: string;
      price?: number;
      video: PvgVideoJob | null;
      balance: number;
    }> => {
      const { supabase, userId } = context;
      const { VIDEO_COLUMNS, toVideoJob } = await import("./video-render.server");

      const { data: projectRow } = await supabase
        .from("pvg_projects")
        .select(
          "id, user_id, recipient_name, occasion, scene_description, action_description, video_duration_seconds, scene_sounds, selected_scene_id, credits_charged, speech_mode, single_speaker_person_id",
        )
        .eq("id", data.projectId)
        .maybeSingle();
      const project = projectRow as ProjectRowLite | null;
      if (!project || project.user_id !== userId)
        return { ok: false, error: "pvr_err_unauthorized", video: null, balance: 0 };
      // A delivered greeting is read-only: no new paid films.
      const { data: deliveredRow } = await supabase
        .from("pvg_projects")
        .select("delivered_at")
        .eq("id", project.id)
        .maybeSingle();
      if ((deliveredRow as { delivered_at: string | null } | null)?.delivered_at)
        return { ok: false, error: "pvd_read_only", video: null, balance: 0 };

      const balanceOf = async () => {
        const { data: wallet } = await supabase
          .from("credit_wallets")
          .select("balance")
          .eq("user_id", userId)
          .maybeSingle();
        return (wallet as { balance: number } | null)?.balance ?? 0;
      };

      type Row = import("./video-render.server").VideoRow;

      // Replay survives completion, failure, refresh and network response loss.
      const replay = await supabase
        .from("pvg_videos")
        .select(VIDEO_COLUMNS)
        .eq("project_id", project.id)
        .eq("payment_key", data.previousVideoId ?? "initial")
        .maybeSingle();
      if (replay.data) {
        return {
          ok: true,
          video: await toVideoJob(replay.data as Row),
          balance: await balanceOf(),
        };
      }

      // One film at a time: a second click never starts a second paid render.
      const { data: runningRow } = await supabase
        .from("pvg_videos")
        .select(VIDEO_COLUMNS)
        .eq("project_id", project.id)
        .in("status", ["pending", "processing", "lipsync", "assets"])
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      const running = runningRow as Row | null;
      if (running) {
        return { ok: true, video: await toVideoJob(running), balance: await balanceOf() };
      }

      const { data: readyRows } = await supabase
        .from("pvg_videos")
        .select(VIDEO_COLUMNS)
        .eq("project_id", project.id)
        .eq("status", "ready")
        .order("created_at", { ascending: false });
      const ready = (readyRows ?? []) as Row[];
      // Without an explicit wish for another film, the finished one is shown.
      if (ready[0] && !data.again) {
        return { ok: true, video: await toVideoJob(ready[0]), balance: await balanceOf() };
      }

      // The approved starting scene is the first frame of the film.
      const { data: sceneRow } = await supabase
        .from("pvg_scenes")
        .select("id, storage_bucket, storage_path, status")
        .eq("project_id", project.id)
        .eq("status", "ready")
        .order("variation_index", { ascending: false })
        .limit(20);
      const scenes = (sceneRow ?? []) as {
        id: string;
        storage_bucket: string | null;
        storage_path: string | null;
      }[];
      const chosen = scenes.find((s) => s.id === project.selected_scene_id) ?? scenes[0] ?? null;
      if (!chosen?.storage_bucket || !chosen.storage_path) {
        return { ok: false, error: "pvr_err_no_scene", video: null, balance: await balanceOf() };
      }
      const { signedUrl } = await import("./pvg.server");
      const imageUrl = await signedUrl(chosen.storage_bucket, chosen.storage_path);
      if (!imageUrl) {
        return { ok: false, error: "pvr_err_no_scene", video: null, balance: await balanceOf() };
      }

      // Who is in this order: the one specially added person, if any. People
      // that merely appear because the scene was described that way are not
      // stored here and never become speaking characters.
      const { data: peopleRows } = await supabase
        .from("pvg_people")
        .select("id, name, position, voice_id, role")
        .eq("project_id", project.id)
        .order("position", { ascending: true });
      const people = (peopleRows ?? []) as PersonLite[];
      const addedPersons = people.filter((p) => (p.role ?? "speaker") === "speaker");
      const speaker =
        addedPersons.find((p) => p.id === project.single_speaker_person_id) ??
        addedPersons[0] ??
        null;

      // Two supported routes. "person": the one added person speaks on screen.
      // "scene": the order's only participant is the narrator, so nobody is
      // shown speaking — the approved scene is animated and the greeting is
      // heard as voice-over. Anything else (no participant at all) is refused
      // before any credit is taken.
      const narratorOnly =
        !speaker && people.length > 0 && people.every((p) => p.role === "narrator");
      if (!speaker && !narratorOnly) {
        return {
          ok: false,
          error: "pvr_err_no_person_engine",
          video: null,
          balance: await balanceOf(),
        };
      }
      const route: "person" | "scene" = speaker ? "person" : "scene";

      const duration = clampDuration(project.video_duration_seconds ?? 10);
      // The finished greeting voice from page two is what the film is built
      // on. It is sent once, and never laid over the result again.
      const { readVoiceover } = await import("./voice/voice.server");
      const voiceover = await readVoiceover(project.id);
      const audioUrl = voiceover?.audioUrl ?? null;
      if (!audioUrl) {
        return { ok: false, error: "pvr_err_no_voice", video: null, balance: await balanceOf() };
      }
      // The greeting itself is never stretched or slowed: the chosen slider
      // length is the length of the finished film, and a greeting that is
      // shorter simply leaves a quiet, naturally animated ending.
      const spokenSeconds = Number(voiceover?.durationSeconds ?? 0);
      const audioSeconds = Math.max(spokenSeconds, duration);
      const { maxGreetingAudioSeconds } = await import("./generator/pipeline.server");
      const maxAudio = maxGreetingAudioSeconds(route);
      if (audioSeconds > maxAudio) {
        return {
          ok: false,
          error: "pvr_err_audio_too_long",
          video: null,
          balance: await balanceOf(),
        };
      }

      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const named = (p: PersonLite, i: number) =>
        p.name?.trim() ? p.name.trim() : `Person ${i + 1}`;

      // Kling's prompt field is positive-only and should contain English
      // motion direction, not untranslated prose or negative text concepts.
      const { translatePromptToEnglish } = await import("@/lib/ai/prompt-translate.server");
      const translatedAction = await translatePromptToEnglish(
        project.action_description ?? "",
        "animation",
      );
      const { buildVideoPrompt } = await import("./generator/video-prompt");
      const { buildSceneVideoPrompt } = await import("./generator/video-prompt");
      const prompt = speaker
        ? buildVideoPrompt({
            actionDescription: translatedAction.english,
            speakerName: named(speaker, addedPersons.indexOf(speaker)),
            speakerIndex: addedPersons.indexOf(speaker),
            totalPeople: addedPersons.length,
            silentNames: [],
          })
        : buildSceneVideoPrompt(translatedAction.english);

      const seed = Math.floor(Math.random() * 2_147_483_647);
      // Translation and audio validation are preparation, not a paid operation.
      // Generated RPC types mark UUID parameters non-null although PostgreSQL accepts NULL.
      const purchaseRpc = supabaseAdmin.rpc.bind(supabaseAdmin) as unknown as (
        name: string,
        args: Record<string, unknown>,
      ) => Promise<{ data: unknown; error: unknown }>;
      const { data: purchased, error: purchaseError } = await purchaseRpc(
        "purchase_pvg_final_video",
        {
          _user_id: userId,
          _project_id: project.id,
          _previous_video_id: data.previousVideoId,
          _snapshot: {
            prompt,
            imageUrl,
            audioUrl,
            audioSeconds,
            seed,
            duration,
            scene_id: chosen.id,
            speaker_id: speaker ? speaker.id : null,
            route,
          },
          _expected_price: data.expectedPrice ?? null,
        },
      );
      const payment = purchased as {
        ok?: boolean;
        created?: boolean;
        video_id?: string;
        error?: string;
        price?: number;
      } | null;
      if (purchaseError || !payment?.ok || !payment.video_id) {
        if (payment?.error === "price_changed") {
          return { ok: false, error: "pp_price_changed", price: payment.price ?? 0, video: null, balance: await balanceOf() };
        }
        const errors: Record<string, string> = {
          insufficient_credits: "pvr_err_credits",
          unauthorized: "pvr_err_unauthorized",
          stale_operation: "pvr_err_duplicate",
          invalid_operation: "pvr_err_duplicate",
          refund_pending: "pvr_err_refund_pending",
        };
        return {
          ok: false,
          error: errors[payment?.error ?? ""] ?? "pvr_err_generic",
          video: null,
          balance: await balanceOf(),
        };
      }
      const videoRow = await loadRow(supabase, payment.video_id);
      if (!videoRow)
        return { ok: false, error: "pvr_err_temporary", video: null, balance: await balanceOf() };
      if (!payment.created)
        return { ok: true, video: await toVideoJob(videoRow), balance: await balanceOf() };
      const claim = await supabaseAdmin.rpc("claim_pvg_video_submission", {
        _video_id: videoRow.id,
      });
      if (claim.error || !claim.data)
        return { ok: true, video: await toVideoJob(videoRow), balance: await balanceOf() };
      let submitted = false;

      try {
        // Picture + finished greeting voice in, speaking film out.
        // The sound handed over always lasts the full chosen length: the
        // greeting exactly as it was spoken, followed by silence. The engine
        // then keeps the same scene alive, calm and speechless, to the end.
        let renderAudioUrl = audioUrl;
        if (duration > spokenSeconds + 0.25) {
          const { padAudioToDuration } = await import("./generator/audio-tail.server");
          const { storeRenderAudio } = await import("./voice/voice.server");
          const padded = await padAudioToDuration(audioUrl, spokenSeconds, duration);
          if (padded) {
            const stored = await storeRenderAudio(project.id, userId, padded);
            if (stored) renderAudioUrl = stored;
          }
        }
        const { startFinalVideo } = await import("./generator/pipeline.server");
        // Signed provider callback for this exact operation (see pvg-provider-callback).
        const { data: dispatchCfg } = await supabaseAdmin
          .from("pvg_dispatch_config")
          .select("callback_base_url, enabled")
          .eq("id", true)
          .maybeSingle();
        const base = (dispatchCfg as { callback_base_url: string | null } | null)?.callback_base_url;
        const webhookUrl = base
          ? `${base.replace(/\/$/, "")}/api/public/pvg-provider-callback?op=${videoRow.id}`
          : null;
        const started = await startFinalVideo({
          jobId: videoRow.id,
          prompt,
          imageUrl,
          audioUrl: renderAudioUrl,
          audioSeconds,
          seed,
          route,
          webhookUrl,
          beforeSubmit: async (attempt) => {
            const write = await supabaseAdmin
              .from("pvg_videos")
              .update({
                submission_state: "dispatching",
                video_generator_key: attempt.engineKey,
                video_generator_model: attempt.model,
                video_prediction_id: attempt.predictionId,
                dispatch_fingerprint: attempt.fingerprint,
                dispatched_at: new Date().toISOString(),
              })
              .eq("id", videoRow.id)
              .eq("status", "pending");
            if (write.error) throw new Error("submission_checkpoint_failed");
            submitted = true;
          },
        });
        const accepted = await supabaseAdmin
          .from("pvg_videos")
          .update({
            submission_state: "accepted",
            status: "processing",
            prediction_id: started.predictionId,
            generator_key: started.engineKey,
            generator_model: started.model,
            video_prediction_id: started.predictionId,
            video_generator_key: started.engineKey,
            video_generator_model: started.model,
          } as never)
          .eq("id", videoRow.id)
          .eq("status", "pending");
        if (accepted.error) throw new Error("accepted_checkpoint_failed");
      } catch (err) {
        const { PvgSubmissionUncertain, PvgStageError } =
          await import("./generator/pipeline.server");
        if (
          err instanceof PvgSubmissionUncertain ||
          (submitted && !(err instanceof PvgStageError))
        ) {
          await supabaseAdmin
            .from("pvg_videos")
            .update({ submission_state: "uncertain", error_code: "submission_uncertain" })
            .eq("id", videoRow.id)
            .eq("status", "pending");
          return { ok: true, video: await toVideoJob(videoRow), balance: await balanceOf() };
        }
        await supabaseAdmin
          .from("pvg_videos")
          .update({
            status: "failed",
            submission_state: "rejected",
            error_code: "engine_error",
            error_message:
              err instanceof Error ? err.message.slice(0, 300) : "The engine refused the request.",
          } as never)
          .eq("id", videoRow.id);
        const { refundVideo } = await import("./video-render.server");
        // The customer is only told about a return that really happened.
        let refunded = 0;
        try {
          refunded = await refundVideo(videoRow, "engine_error");
        } catch {
          refunded = 0;
        }
        return {
          ok: false,
          error: refunded > 0 ? "pvr_err_generic" : "pvr_err_refund_pending",
          video: await toVideoJob({
            ...videoRow,
            status: "failed",
            credits_charged: refunded > 0 ? 0 : videoRow.credits_charged,
          }),
          balance: await balanceOf(),
        };
      }

      const fresh = await loadRow(supabase, videoRow.id);
      return {
        ok: true,
        video: fresh ? await toVideoJob(fresh) : await toVideoJob(videoRow),
        balance: await balanceOf(),
      };
    },
  );

/** Choosing between films that already exist never costs a credit. */
export const selectPvgVideoVariant = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { projectId: string; videoId: string }) => input)
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const { data: row } = await supabase
      .from("pvg_videos")
      .select("id, project_id, user_id, status")
      .eq("id", data.videoId)
      .maybeSingle();
    const video = row as {
      id: string;
      project_id: string;
      user_id: string;
      status: string;
    } | null;
    if (!video || video.user_id !== userId || video.project_id !== data.projectId) {
      throw new Error("video_not_found");
    }
    const { markSelectedVariant } = await import("./video-render.server");
    await markSelectedVariant(data.projectId, data.videoId);
    return { selected: true as const };
  });

/**
 * Everything the page needs to write the finished sound into the film: the
 * original speech-only film, and a place to put the mixed result. The mix is
 * always built from the untouched original, never from an earlier mix.
 */
export const preparePvgVideoMix = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { projectId: string; videoId: string }) => input)
  .handler(
    async ({
      data,
      context,
    }): Promise<{
      ok: boolean;
      sourceUrl: string | null;
      bucket: string | null;
      path: string | null;
      token: string | null;
      uploadUrl?: string | null;
    }> => {
      const { supabase, userId } = context;
      const { data: row } = await supabase
        .from("pvg_videos")
        .select("id, project_id, user_id, status, storage_bucket, storage_path")
        .eq("id", data.videoId)
        .maybeSingle();
      const video = row as {
        id: string;
        project_id: string;
        user_id: string;
        status: string;
        storage_bucket: string | null;
        storage_path: string | null;
      } | null;
      if (!video || video.user_id !== userId || video.project_id !== data.projectId) {
        throw new Error("video_not_found");
      }
      if (video.status !== "ready" || !video.storage_bucket || !video.storage_path) {
        return { ok: false, sourceUrl: null, bucket: null, path: null, token: null };
      }
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const { pvgSignedUrlTtl } = await import("./env.server");
      const { R2_BUCKET_MARKER, pvgSignedUrl, pvgSignedUpload } = await import("./storage.server");
      if (video.storage_bucket === R2_BUCKET_MARKER) {
        // R2 film: the mix goes to its own new completed key (the original is never overwritten).
        // The name must stay within the 80-character key segment limit, or ".mp4" is cut off.
        const sourceUrl = await pvgSignedUrl(video.storage_bucket, video.storage_path, pvgSignedUrlTtl(), { userId, projectId: video.project_id });
        try {
          const slot = await pvgSignedUpload(userId, video.project_id, "completed", `mix-${video.id}-${crypto.randomUUID().slice(0, 12)}.mp4`, "video/mp4");
          if (!sourceUrl) throw new Error("source_unavailable");
          return { ok: true, sourceUrl, bucket: R2_BUCKET_MARKER, path: slot.key, token: null, uploadUrl: slot.url };
        } catch {
          return { ok: false, sourceUrl: null, bucket: null, path: null, token: null };
        }
      }
      const source = await supabaseAdmin.storage
        .from(video.storage_bucket)
        .createSignedUrl(video.storage_path, pvgSignedUrlTtl());
      const path = `${userId}/${video.project_id}/mix-${video.id}.mp4`;
      // A new mix always replaces the previous one for this film.
      await supabaseAdmin.storage.from(video.storage_bucket).remove([path]);
      const upload = await supabaseAdmin.storage
        .from(video.storage_bucket)
        .createSignedUploadUrl(path);
      if (upload.error || !source.data?.signedUrl) {
        return { ok: false, sourceUrl: null, bucket: null, path: null, token: null };
      }
      return {
        ok: true,
        sourceUrl: source.data.signedUrl,
        bucket: video.storage_bucket,
        path,
        token: upload.data.token,
      };
    },
  );

/** Records the mixed film as the one the page and the download must use. */
export const attachPvgVideoMix = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    (input: { projectId: string; videoId: string; path: string; signature: string }) => input,
  )
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const { data: row } = await supabase
      .from("pvg_videos")
      .select("id, project_id, user_id, storage_bucket")
      .eq("id", data.videoId)
      .maybeSingle();
    const video = row as { id: string; project_id: string; user_id: string; storage_bucket: string | null } | null;
    if (!video || video.user_id !== userId || video.project_id !== data.projectId) {
      throw new Error("video_not_found");
    }
    const { R2_BUCKET_MARKER, adoptPvgUpload } = await import("./storage.server");
    if (video.storage_bucket === R2_BUCKET_MARKER) {
      // Only a server-issued key inside this owner's project, verified by size and SHA-256.
      if (!data.path.includes(`/completed/`) || !data.path.split("/").pop()?.startsWith(`mix-${video.id}-`)) throw new Error("invalid_storage_owner");
      await adoptPvgUpload(data.path, userId, video.project_id);
    }
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    await supabaseAdmin
      .from("pvg_videos")
      .update({ mix_storage_path: data.path, mix_signature: data.signature } as never)
      .eq("id", video.id);
    return { mixed: true as const };
  });

/**
 * Starts (once) or re-uses the 7-day access window and returns a short-lived
 * link to the delivered film. The window starts at the FIRST successful,
 * server-authorized download initiation: the database records the moment
 * before the link is handed out, and later calls never move it. An
 * interrupted download simply asks again inside the window — free.
 */
export const beginPvgDownload = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { projectId: string; videoId: string }) => input)
  .handler(async ({ data, context }) => {
    const { beginDownload } = await import("./delivery.server");
    return beginDownload(context.userId, data.projectId, data.videoId);
  });

/** The customer's finished, read-only video greetings and their access windows. */
export const listFinishedPvg = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { listFinished } = await import("./delivery.server");
    return listFinished(context.userId);
  });

/** After a failure the customer may try again; the failed film was refunded. */
export const retryPvgVideo = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { projectId: string }) => input)
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const { data: project } = await supabase
      .from("pvg_projects")
      .select("id, user_id")
      .eq("id", data.projectId)
      .maybeSingle();
    const p = project as { id: string; user_id: string } | null;
    if (!p || p.user_id !== userId) throw new Error("project_not_found");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    // Keep failed purchases and their linked ledger forever; the next click uses a successor key.
    const { reconcileVideo } = await import("./video-render.server");
    const failed = await supabaseAdmin
      .from("pvg_videos")
      .select("id")
      .eq("project_id", p.id)
      .eq("status", "failed")
      .gt("credits_charged", 0);
    for (const row of failed.data ?? []) await reconcileVideo(row.id);
    return { cleared: true as const };
  });
