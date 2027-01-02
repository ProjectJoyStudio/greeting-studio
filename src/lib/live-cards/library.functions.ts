// The finished Live Greeting Cards of one person: everything that has been
// generated successfully is kept here, in storage and in the account.

import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { normalizeTextDesign } from "@/lib/greeting-card/types";
import { normalizeLiveCardMusic } from "./types";
import type { LiveGreetingRecord } from "./types";

const COLUMNS =
  "id, session_id, status, title, source_card_id, source_bucket, source_path, prompt, prompt_en, duration_seconds, aspect_ratio, storage_bucket, storage_path, final_bucket, final_path, final_mime, final_has_text, finalized_at, error_code, greeting_text, greeting_mode, greeting_keywords, text_design, music_settings, sound_enabled, is_shared, share_slug, scheduled_send_at, price_credits, created_at, completed_at";

type Row = {
  id: string;
  session_id?: string | null;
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
  // Release check for AI content marking, opened once per list. Absent or inactive: unchanged.
  gate?: import("@/lib/content-marking/products.server").ReleaseGate,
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
  // The finished file is what people download and share: it leaves only through the release
  // check, as the marked copy when one is recorded. Lists never start marking themselves.
  let finalUrl: string | null = null;
  let finalHold: import("@/lib/content-marking/hold").HoldKind | null = null;
  if (finalized && row.final_bucket && row.final_path) {
    if (gate?.active) {
      const marking = await import("@/lib/content-marking/products.server");
      const release = await gate.release({ key: marking.contentKeys.liveAnimation(row.id), file: { bucket: row.final_bucket, path: row.final_path } }, { process: false });
      if (!release.allowed) finalHold = release.hold ?? "delayed";
      finalUrl = !release.allowed ? null : release.marked ? await marking.signMarkedCopy(release.file, 60 * 60 * 12) : await sign(row.final_bucket, row.final_path);
    } else {
      finalUrl = await sign(row.final_bucket, row.final_path);
    }
  }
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
    videoUrl: finalized ? finalUrl : rawVideoUrl,
    hold: finalHold,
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
    const gate = await (await import("@/lib/content-marking/products.server")).openReleaseGate();
    return Promise.all(
      rows.map((row) =>
        buildLiveGreeting(
          supabaseAdmin as unknown as SignedClient,
          row,
          row.source_card_id ? prompts.get(row.source_card_id) ?? null : null,
          gate,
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
      .is("permanently_deleted_at", null)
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
      .is("permanently_deleted_at", null)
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
      .is("permanently_deleted_at", null)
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

    // Projects that hold uploaded photographs but no start picture yet: the
    // same project record a first picture later continues, shown once.
    const { data: photoRows } = await context.supabase
      .from("live_card_photos")
      .select("id, order_id, storage_path, status, active, created_at")
      .eq("user_id", context.userId)
      .is("files_deleted_at", null)
      .order("created_at", { ascending: true })
      .limit(1000);
    const photos = (photoRows ?? []) as { id: string; order_id: string; storage_path: string; status: string; active: boolean; created_at: string }[];
    if (photos.length) {
      const { data: orders } = await context.supabase
        .from("live_card_attempt_sessions")
        .select("id, session_key")
        .eq("user_id", context.userId)
        .in("id", [...new Set(photos.map((p) => p.order_id))])
        .is("deleted_at", null)
        .is("purge_started_at", null)
        .is("permanently_deleted_at", null)
        .is("first_delivered_at", null);
      const { signedCustomerUrl, isOwnedCustomerKey } = await import("@/lib/storage/customer-files.server");
      for (const order of (orders ?? []) as { id: string; session_key: string }[]) {
        if (covered.has(order.session_key) || grouped.has(order.session_key)) continue;
        const own = photos.filter((p) => p.order_id === order.id);
        const usable = own.filter((p) => p.active && p.status === "ready");
        const cover = usable[0];
        imageProjects.push({
          id: order.session_key,
          status: "photo_draft",
          title: null,
          imagePrompt: "",
          motionPrompt: "",
          motionPromptEnglish: null,
          durationSeconds: 0,
          aspectRatio: null,
          imageUrl: cover && isOwnedCustomerKey(cover.storage_path, context.userId, "live_card", order.id)
            ? await signedCustomerUrl("r2", cover.storage_path, 60 * 60 * 12)
            : null,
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
          kind: "photos",
          sessionId: order.session_key,
          // Photographs still in use; removed ones stay stored with the project until it is deleted.
          variantCount: usable.length,
          createdAt: own[0]?.created_at ?? new Date(0).toISOString(),
        });
      }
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
      .is("permanently_deleted_at", null)
      .is("delivered_at", null)
      .maybeSingle();
    if (!row) return null;
    const [record] = await hydrate(context as never, [row as Row]);
    return record ?? null;
  });

/**
 * Records the first confirmed file handoff at order level. Repeat delivery
 * never replaces its immutable date; previews/finalization are not delivery.
 */
export const markLiveGreetingDelivered = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { animationId: string; method?: string }) => {
    const animationId = String(input?.animationId ?? "");
    if (!animationId) throw new Error("animation_required");
    return { animationId, method: String(input?.method ?? "download").slice(0, 20) };
  })
  .handler(async ({ data, context }): Promise<{ ok: boolean }> => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const result = await supabaseAdmin.rpc("confirm_live_order_delivery", {
      _user: context.userId, _animation: data.animationId, _channel: data.method,
    });
    if (result.error) throw new Error(result.error.message);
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
  .handler(async ({ data, context }): Promise<{ ok: boolean; videoUrl: string | null; hold?: import("@/lib/content-marking/hold").HoldKind | null }> => {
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
      .is("permanently_deleted_at", null)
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

    // AI content marking: the greeting was rendered into the animation (ordinary editing; the
    // animation's own origin is kept), and this exact file is the one to be released. While
    // marking is off the three calls below change nothing.
    const marking = await import("@/lib/content-marking/products.server");
    const finalItem = { key: marking.contentKeys.liveAnimation(data.animationId), file: { bucket: data.storageBucket, path: data.storagePath } };
    await marking.noteContentOperation({
      ...finalItem.key, media: "video", kind: "standard_edit", operationKey: `live_card:final:${data.animationId}:${data.storagePath}`.slice(0, 300),
      userId: context.userId, final: finalItem.file,
    });
    const release = await marking.releaseStoredFile(finalItem);
    const videoUrl = !release.allowed ? null
      : release.marked ? await marking.signMarkedCopy(release.file, 60 * 60 * 12)
      : await (await import("./storage.server")).signLiveFile(data.storageBucket, data.storagePath, 60 * 60 * 12);

    // Finalization retains all source and animation variants. It is not delivery.
    // `hold`: the card is saved, but its file waits for its AI content marking.
    return { ok: true, videoUrl, hold: release.allowed ? null : release.hold ?? "delayed" };
  });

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
    const { changeAnimationTrash } = await import("./retention.server");
    await changeAnimationTrash(data.animationId, context.userId, false, context.userId);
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
      .is("deleted_at", null)
      .is("permanently_deleted_at", null);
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
      .select("source_bucket, source_path, delivered_at, deleted_at, session_id")
      .eq("id", data.animationId)
      .eq("user_id", context.userId)
      .maybeSingle();
    if (!anim || anim.deleted_at || anim.delivered_at) throw new Error("card_closed");
    await (await import("./retention.server")).reserveLiveWrite(context.userId,anim.session_id);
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
