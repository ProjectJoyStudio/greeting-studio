// The finished Live Greeting Cards of one person: everything that has been
// generated successfully is kept here, in storage and in the account.

import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { normalizeTextDesign } from "@/lib/greeting-card/types";
import { normalizeLiveCardMusic } from "./types";
import type { LiveGreetingRecord } from "./types";

const COLUMNS =
  "id, status, title, source_card_id, source_bucket, source_path, prompt, prompt_en, duration_seconds, aspect_ratio, storage_bucket, storage_path, final_bucket, final_path, final_mime, final_has_text, finalized_at, error_code, greeting_text, greeting_mode, greeting_keywords, text_design, music_settings, sound_enabled, is_shared, share_slug, scheduled_send_at, price_credits, created_at, completed_at";

type Row = {
  id: string;
  status: string;
  title: string | null;
  source_card_id: string | null;
  source_bucket: string | null;
  source_path: string | null;
  prompt: string | null;
  prompt_en: string | null;
  duration_seconds: number | null;
  aspect_ratio: string | null;
  storage_bucket: string | null;
  storage_path: string | null;
  final_bucket?: string | null;
  final_path?: string | null;
  final_mime?: string | null;
  final_has_text?: boolean | null;
  finalized_at?: string | null;
  error_code?: string | null;
  greeting_text?: string | null;
  greeting_mode?: string | null;
  greeting_keywords?: string[] | null;
  text_design?: unknown;
  music_settings?: unknown;
  sound_enabled: boolean | null;
  is_shared: boolean | null;
  share_slug: string | null;
  scheduled_send_at: string | null;
  price_credits: number | null;
  created_at: string;
  completed_at: string | null;
};

type SignedClient = {
  storage: {
    from: (bucket: string) => {
      createSignedUrl: (path: string, expires: number) => Promise<{ data: { signedUrl: string } | null }>;
    };
  };
};

export async function buildLiveGreeting(
  client: SignedClient,
  row: Row,
  imagePrompt: string | null,
): Promise<LiveGreetingRecord> {
  const sign = async (bucket: string | null, path: string | null) => {
    if (!bucket || !path) return null;
    // R2 files are signed at their recorded provider, legacy ones as before.
    if (bucket === "r2") return (await import("./storage.server")).signLiveFile(bucket, path, 60 * 60 * 12);
    const signed = await client.storage.from(bucket).createSignedUrl(path, 60 * 60 * 12);
    return signed.data?.signedUrl ?? null;
  };
  const finalized = Boolean(row.finalized_at && row.final_bucket && row.final_path);
  const rawVideoUrl = await sign(row.storage_bucket, row.storage_path);
  return {
    id: row.id,
    status: row.status,
    title: row.title,
    imagePrompt,
    motionPrompt: row.prompt ?? "",
    motionPromptEnglish: row.prompt_en,
    durationSeconds: row.duration_seconds ?? 5,
    aspectRatio: row.aspect_ratio,
    imageUrl: await sign(row.source_bucket, row.source_path),
    // A finished card always plays its own final file; the draft plays the
    // plain animation while it is still being edited.
    videoUrl: finalized
      ? await sign(row.final_bucket ?? null, row.final_path ?? null)
      : rawVideoUrl,
    sourceVideoUrl: rawVideoUrl,
    greetingText: row.greeting_text ?? "",
    greetingMode: row.greeting_mode === "keywords" ? "keywords" : "manual",
    greetingKeywords: row.greeting_keywords ?? [],
    textDesign: normalizeTextDesign(row.text_design),
    isFinalized: finalized,
    hasBurnedText: finalized && row.final_has_text === true,
    // Prepared for later phases — not offered in the interface yet.
    soundEnabled: row.sound_enabled ?? false,
    music: normalizeLiveCardMusic(row.music_settings),
    isShared: row.is_shared ?? false,
    shareSlug: row.share_slug,
    scheduledSendAt: row.scheduled_send_at,
    errorCode: row.error_code ?? null,
    priceCredits: row.price_credits,
    createdAt: row.completed_at ?? row.created_at,
  };
}

async function hydrate(
  context: { supabase: { from: (t: string) => any } },
  rows: Row[],
): Promise<LiveGreetingRecord[]> {
  const cardIds = [...new Set(rows.map((r) => r.source_card_id).filter(Boolean))] as string[];
    const prompts = new Map<string, string>();
    if (cardIds.length) {
      const { data: cards } = await context.supabase
        .from("live_greeting_cards")
        .select("id, prompt")
        .in("id", cardIds);
      for (const card of (cards ?? []) as { id: string; prompt: string | null }[]) {
        prompts.set(card.id, card.prompt ?? "");
      }
    }

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    return Promise.all(
      rows.map((row) =>
        buildLiveGreeting(
          supabaseAdmin as unknown as SignedClient,
          row,
          row.source_card_id ? prompts.get(row.source_card_id) ?? null : null,
        ),
      ),
    );
}

/** Completed live greeting cards of the signed-in person, newest first. */
export const listMyLiveGreetings = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<LiveGreetingRecord[]> => {
    const { data: rows, error } = await context.supabase
      .from("live_card_animations")
      .select(COLUMNS)
      .eq("user_id", context.userId)
      .eq("status", "ready")
      .not("finalized_at", "is", null)
      .is("deleted_at", null)
      .is("delivered_at", null)
      .order("created_at", { ascending: false })
      .limit(200);
    if (error || !rows) return [];
    return hydrate(context as never, rows as Row[]);
  });

/**
 * Unfinished live greeting projects. One project — one entry: the pictures
 * that were created before a choice was made, and the animation that follows
 * them, always belong to the same creation session and are shown once.
 */
export const listMyLiveDrafts = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<LiveGreetingRecord[]> => {
    const { data: rows } = await context.supabase
      .from("live_card_animations")
      .select(`${COLUMNS}, session_id`)
      .eq("user_id", context.userId)
      .in("status", ["preparing", "queued", "processing", "storing", "ready", "failed"])
      .is("finalized_at", null)
      .is("deleted_at", null)
      .order("created_at", { ascending: false })
      .limit(100);

    // Only the newest animation of a session represents its project; earlier
    // technical attempts of the same project never become a second entry.
    const animations: (Row & { session_id: string | null })[] = [];
    const seen = new Set<string>();
    for (const row of (rows ?? []) as (Row & { session_id: string | null })[]) {
      const key = row.session_id ?? `row:${row.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      animations.push(row);
    }

    const records = (await hydrate(context as never, animations as Row[])).map((record, index) => ({
      ...record,
      kind: "animation" as const,
      sessionId: animations[index]?.session_id ?? null,
    }));

    // Projects that stopped before the animation: every start-image variant of
    // the session stays, but the account shows one single unfinished project.
    const { data: cards } = await context.supabase
      .from("live_greeting_cards")
      .select("id, session_id, prompt, aspect_ratio, storage_bucket, storage_path, created_at")
      .eq("user_id", context.userId)
      .is("deleted_at", null)
      .order("created_at", { ascending: false })
      .limit(200);

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const imageProjects: LiveGreetingRecord[] = [];
    const covered = new Set(records.map((r) => r.sessionId).filter(Boolean) as string[]);
    // A project that already reached the animation — finished, delivered or
    // still running — is represented by that animation alone. Its start
    // pictures must never come back as a second, unfinished project.
    const { data: animatedSessions } = await context.supabase
      .from("live_card_animations")
      .select("session_id")
      .eq("user_id", context.userId)
      .not("session_id", "is", null)
      .limit(1000);
    for (const row of (animatedSessions ?? []) as { session_id: string | null }[]) {
      if (row.session_id) covered.add(row.session_id);
    }

    const grouped = new Map<
      string,
      { first: { id: string; prompt: string | null; aspect_ratio: string | null; storage_bucket: string; storage_path: string; created_at: string }; count: number }
    >();
    for (const card of (cards ?? []) as {
      id: string;
      session_id: string | null;
      prompt: string | null;
      aspect_ratio: string | null;
      storage_bucket: string;
      storage_path: string;
      created_at: string;
    }[]) {
      if (!card.session_id || covered.has(card.session_id)) continue;
      const entry = grouped.get(card.session_id);
      if (entry) {
        entry.count += 1;
        // The oldest picture of the project is its representative thumbnail.
        if (card.created_at < entry.first.created_at) entry.first = card;
      } else {
        grouped.set(card.session_id, { first: card, count: 1 });
      }
    }
    for (const [sessionId, entry] of grouped) {
      const signed = { data: { signedUrl: await (await import("./storage.server")).signLiveFile(entry.first.storage_bucket, entry.first.storage_path, 60 * 60 * 12) } };
      imageProjects.push({
        id: sessionId,
        status: "image_draft",
        title: null,
        imagePrompt: entry.first.prompt ?? "",
        motionPrompt: entry.first.prompt ?? "",
        motionPromptEnglish: null,
        durationSeconds: 0,
        aspectRatio: entry.first.aspect_ratio,
        imageUrl: signed.data?.signedUrl ?? null,
        videoUrl: null,
        sourceVideoUrl: null,
        greetingText: "",
        greetingMode: "manual",
        greetingKeywords: [],
        textDesign: normalizeTextDesign(null),
        isFinalized: false,
        hasBurnedText: false,
        soundEnabled: false,
        music: normalizeLiveCardMusic(null),
        isShared: false,
        shareSlug: null,
        scheduledSendAt: null,
        priceCredits: null,
        errorCode: null,
        kind: "image",
        sessionId,
        variantCount: entry.count,
        createdAt: entry.first.created_at,
      });
    }

    return [...records, ...imageProjects].sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  });


/** One draft, used by the text editor to restore the exact editing state. */
export const getLiveGreetingDraft = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { animationId: string }) => {
    const animationId = String(input?.animationId ?? "");
    if (!animationId) throw new Error("animation_required");
    return { animationId };
  })
  .handler(async ({ data, context }): Promise<LiveGreetingRecord | null> => {
    const { data: row } = await context.supabase
      .from("live_card_animations")
      .select(COLUMNS)
      .eq("id", data.animationId)
      .eq("user_id", context.userId)
      .is("deleted_at", null)
      .is("delivered_at", null)
      .maybeSingle();
    if (!row) return null;
    const [record] = await hydrate(context as never, [row as Row]);
    return record ?? null;
  });

/**
 * A finished live greeting card is completed the moment it was successfully
 * downloaded or shared. It then leaves the personal account for good: no
 * further download, sharing or reopening. Previewing changes nothing.
 */
export const markLiveGreetingDelivered = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { animationId: string; method?: string }) => {
    const animationId = String(input?.animationId ?? "");
    if (!animationId) throw new Error("animation_required");
    return { animationId, method: String(input?.method ?? "download").slice(0, 20) };
  })
  .handler(async ({ data, context }): Promise<{ ok: boolean }> => {
    const { error } = await context.supabase
      .from("live_card_animations")
      .update({ delivered_at: new Date().toISOString() })
      .eq("id", data.animationId)
      .eq("user_id", context.userId)
      .is("deleted_at", null)
      .is("delivered_at", null);
    if (error) throw new Error(error.message);
    const { logLiveCardEvent } = await import("./lifecycle.server");
    await logLiveCardEvent({
      actorUserId: context.userId,
      ownerUserId: context.userId,
      animationId: data.animationId,
      stage: "notification_sent",
      detail: { delivered_via: data.method },
    });
    return { ok: true };
  });

/**
 * Marks the live greeting card as completed: the rendered file — with the
 * greeting already part of its frames — becomes the version people download
 * and share. The draft stays untouched next to it.
 */
export const finalizeLiveGreeting = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: {
    animationId: string;
    storagePath: string;
    storageBucket?: string;
    mime?: string;
    hasText?: boolean;
    title?: string;
    greetingText?: string;
    textDesign?: unknown;
    music?: unknown;
  }) => {
    const animationId = String(input?.animationId ?? "");
    const storagePath = String(input?.storagePath ?? "");
    if (!animationId) throw new Error("animation_required");
    if (!storagePath) throw new Error("file_required");
    return {
      animationId,
      storagePath,
      storageBucket: input?.storageBucket === "r2" ? "r2" : "live-greeting-card-videos",
      mime: String(input?.mime ?? "video/mp4").slice(0, 80),
      hasText: input?.hasText === true,
      title: String(input?.title ?? "").slice(0, 160),
      greetingText: String(input?.greetingText ?? "").slice(0, 2000),
      textDesign: (input?.textDesign ?? {}) as Record<string, unknown>,
      music: normalizeLiveCardMusic(input?.music),
    };
  })
  .handler(async ({ data, context }): Promise<{ ok: boolean; videoUrl: string | null }> => {
    const { logLiveCardEvent } = await import("./lifecycle.server");
    const { supabaseAdmin: adminDb } = await import("@/integrations/supabase/client.server");
    if (data.storageBucket === "r2") {
      // R2 project: the uploaded file must be exactly this card's final key,
      // and it is verified (size + SHA-256) before it is ever linked.
      const { data: anim } = await adminDb
        .from("live_card_animations")
        .select("source_bucket, source_path")
        .eq("id", data.animationId)
        .eq("user_id", context.userId)
        .maybeSingle();
      const st = await import("./storage.server");
      const ext = data.storagePath.split(".").pop() ?? "mp4";
      if (!anim || anim.source_bucket !== "r2" || !anim.source_path || st.liveFinalKey(anim.source_path, data.animationId, ext) !== data.storagePath) {
        throw new Error("forbidden");
      }
      try {
        await (await import("@/lib/storage/customer-files.server")).adoptUploadedCustomerFile(data.storagePath, 1024);
      } catch (err) {
        await logLiveCardEvent({ actorUserId: context.userId, animationId: data.animationId, stage: "failed", ok: false, detail: { step: "storage_verify", error: err instanceof Error ? err.message : "unverified" } });
        throw new Error("upload_unverified");
      }
    } else if (!data.storagePath.startsWith(`${context.userId}/`)) {
      // Only the person's own folder may ever be linked to their card.
      throw new Error("forbidden");
    }
    await logLiveCardEvent({
      actorUserId: context.userId,
      ownerUserId: context.userId,
      animationId: data.animationId,
      stage: "upload_completed",
      detail: { path: data.storagePath, mime: data.mime, has_text: data.hasText },
    });
    // Server rights: final file fields are server-only for R2 projects.
    const { data: updated, error } = await adminDb
      .from("live_card_animations")
      .update({
        title: data.title || null,
        final_bucket: data.storageBucket,
        final_path: data.storagePath,
        final_mime: data.mime,
        final_has_text: data.hasText,
        // Persist the exact state used for this render in the same write that
        // links the final file. In particular, an intentionally empty greeting
        // clears any older autosaved draft text instead of restoring it later.
        greeting_text: data.greetingText,
        text_design: data.textDesign as never,
        music_settings: data.music as never,
        finalized_at: new Date().toISOString(),
      })
      .eq("id", data.animationId)
      .eq("user_id", context.userId)
      .is("deleted_at", null)
      // A card that was already delivered is closed: it can never receive a
      // new final file, so a stale editor cannot report a false success.
      .is("delivered_at", null)
      .select("id");
    if (error) {
      await logLiveCardEvent({
        actorUserId: context.userId,
        animationId: data.animationId,
        stage: "failed",
        ok: false,
        detail: { step: "database_save", error: error.message },
      });
      throw new Error(`database_save_failed: ${error.message}`);
    }
    if (!updated?.length) {
      await logLiveCardEvent({
        actorUserId: context.userId,
        animationId: data.animationId,
        stage: "failed",
        ok: false,
        detail: { step: "database_save", error: "card_closed" },
      });
      throw new Error("card_closed");
    }
    await logLiveCardEvent({
      actorUserId: context.userId,
      ownerUserId: context.userId,
      animationId: data.animationId,
      stage: "database_saved",
    });

    const signed = { data: { signedUrl: await (await import("./storage.server")).signLiveFile(data.storageBucket, data.storagePath, 60 * 60 * 12) } };

    // Only now — the chosen animation is safely finalized — the temporary
    // animation variants of exactly this project are cleaned up. They are the
    // other, unselected regenerations of the same start image, of the same
    // person, that never became a card of their own.
    await cleanUpUnselectedVariants(context, data.animationId);

    return { ok: true, videoUrl: signed.data?.signedUrl ?? null };
  });

/**
 * Frees the storage of the animation variants the customer did not choose.
 * Scoped to one owner, one start image and only rows that are not finalized,
 * not delivered and not the selected animation itself.
 */
async function cleanUpUnselectedVariants(
  context: { supabase: any; userId: string },
  keptAnimationId: string,
): Promise<void> {
  try {
    const { data: kept } = await context.supabase
      .from("live_card_animations")
      .select("id, source_card_id")
      .eq("id", keptAnimationId)
      .eq("user_id", context.userId)
      .maybeSingle();
    const sourceCardId = (kept as { source_card_id: string | null } | null)?.source_card_id;
    if (!sourceCardId) return;

    const { data: others } = await context.supabase
      .from("live_card_animations")
      .select("id, storage_bucket, storage_path")
      .eq("user_id", context.userId)
      .eq("source_card_id", sourceCardId)
      .neq("id", keptAnimationId)
      .is("finalized_at", null)
      .is("delivered_at", null)
      .is("deleted_at", null);
    const rows = (others ?? []) as { id: string; storage_bucket: string | null; storage_path: string | null }[];
    if (!rows.length) return;

    const now = new Date().toISOString();
    await context.supabase
      .from("live_card_animations")
      .update({ status: "discarded", deleted_at: now })
      .in("id", rows.map((row) => row.id))
      .eq("user_id", context.userId);

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const byBucket = new Map<string, string[]>();
    for (const row of rows) {
      if (!row.storage_bucket || !row.storage_path) continue;
      // Extra safety: never touch a file outside the person's own folder.
      if (!row.storage_path.startsWith(`${context.userId}/`)) continue;
      byBucket.set(row.storage_bucket, [...(byBucket.get(row.storage_bucket) ?? []), row.storage_path]);
    }
    for (const [bucket, paths] of byBucket) {
      await supabaseAdmin.storage.from(bucket).remove(paths);
    }
  } catch {
    /* cleanup is best effort — it must never endanger a finished card */
  }
}

/**
 * The editor reports every step of the final rendering, so a card that fails
 * at the last moment can always be traced and delivered by hand.
 */
export const recordLiveCardStage = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { animationId: string; stage: string; ok?: boolean; detail?: string }) => ({
    animationId: String(input?.animationId ?? ""),
    stage: String(input?.stage ?? "").slice(0, 40),
    ok: input?.ok !== false,
    detail: String(input?.detail ?? "").slice(0, 500),
  }))
  .handler(async ({ data, context }): Promise<{ ok: boolean }> => {
    const { logLiveCardEvent } = await import("./lifecycle.server");
    await logLiveCardEvent({
      actorUserId: context.userId,
      ownerUserId: context.userId,
      animationId: data.animationId || null,
      stage: data.stage as never,
      ok: data.ok,
      detail: data.detail ? { detail: data.detail } : undefined,
    });
    return { ok: true };
  });

/**
 * Deleting happens only in the personal account. The record is kept for the
 * configured retention period so administrators can still help.
 */
export const deleteMyLiveGreeting = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { animationId: string }) => {
    const animationId = String(input?.animationId ?? "");
    if (!animationId) throw new Error("animation_required");
    return { animationId };
  })
  .handler(async ({ data, context }): Promise<{ ok: boolean }> => {
    const { readRetentionDays } = await import("@/lib/admin/deleted-cards.server");
    const days = await readRetentionDays();
    const now = new Date();
    const { error } = await context.supabase
      .from("live_card_animations")
      .update({
        deleted_at: now.toISOString(),
        purge_after: new Date(now.getTime() + days * 86_400_000).toISOString(),
      })
      .eq("id", data.animationId)
      .eq("user_id", context.userId)
      .is("deleted_at", null);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

/**
 * The greeting text is added after the animation, exactly like the greeting
 * card module: same editor, same styling values, saved with the finished card.
 */
export const saveLiveGreetingText = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: {
    animationId: string;
    title?: string;
    greetingText?: string;
    greetingMode?: string;
    keywords?: string[];
    textDesign?: unknown;
    music?: unknown;
  }) => {
    const animationId = String(input?.animationId ?? "");
    if (!animationId) throw new Error("animation_required");
    return {
      animationId,
      title: String(input?.title ?? "").slice(0, 160),
      greetingText: String(input?.greetingText ?? "").slice(0, 2000),
      greetingMode: input?.greetingMode === "keywords" ? "keywords" : "manual",
      keywords: (Array.isArray(input?.keywords) ? input!.keywords : [])
        .map((k) => String(k).trim())
        .filter(Boolean)
        .slice(0, 20),
      textDesign: (input?.textDesign ?? {}) as Record<string, unknown>,
      music: normalizeLiveCardMusic(input?.music),
    };
  })
  .handler(async ({ data, context }): Promise<{ ok: boolean }> => {
    const { error } = await context.supabase
      .from("live_card_animations")
      .update({
        title: data.title || null,
        greeting_text: data.greetingText,
        greeting_mode: data.greetingMode,
        greeting_keywords: data.keywords,
        text_design: data.textDesign as never,
        music_settings: data.music as never,
        text_saved_at: new Date().toISOString(),
      })
      .eq("id", data.animationId)
      .eq("user_id", context.userId)
      .is("deleted_at", null);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

/**
 * Background generations of the signed-in person are finished here, so a card
 * whose creator left the page is completed and lands in the personal account
 * as an unfinished live greeting card.
 */
export const syncMyLiveCardAnimations = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ finished: number }> => {
    const { reconcileUserAnimations } = await import("./reconcile.server");
    return { finished: await reconcileUserAnimations(context.userId) };
  });

/**
 * Where the browser uploads a rendered final video. Legacy projects keep the
 * existing Lovable Cloud folder; R2 projects get a short-lived signed PUT for
 * exactly this card's final key (no credentials reach the browser).
 */
export const requestLiveFinalUpload = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { animationId: string; extension: string; mime: string }) => {
    const animationId = String(input?.animationId ?? "");
    if (!/^[0-9a-f-]{36}$/i.test(animationId)) throw new Error("animation_required");
    const extension = String(input?.extension ?? "mp4") === "webm" ? "webm" : "mp4";
    const mime = String(input?.mime ?? "video/mp4").slice(0, 80);
    return { animationId, extension, mime };
  })
  .handler(async ({ data, context }): Promise<{ mode: "legacy" } | { mode: "r2"; key: string; url: string }> => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: anim } = await supabaseAdmin
      .from("live_card_animations")
      .select("source_bucket, source_path, delivered_at, deleted_at")
      .eq("id", data.animationId)
      .eq("user_id", context.userId)
      .maybeSingle();
    if (!anim || anim.deleted_at || anim.delivered_at) throw new Error("card_closed");
    if (anim.source_bucket !== "r2" || !anim.source_path) return { mode: "legacy" };
    const st = await import("./storage.server");
    const cf = await import("@/lib/storage/customer-files.server");
    try {
      cf.requireR2();
      const key = st.liveFinalKey(anim.source_path, data.animationId, data.extension);
      const url = await cf.signedCustomerUpload(key, data.mime, 900);
      return { mode: "r2", key, url };
    } catch {
      throw new Error("storage_unavailable");
    }
  });
