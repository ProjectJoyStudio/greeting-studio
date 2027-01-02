import { z } from "zod";
import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { CardTextDesign, GreetingMode } from "./types";
import { validateImageRequestId } from "@/lib/image-attempt-policy";

export const USER_CARD_BUCKET = "user-greeting-cards";
export const USER_DRAFT_BUCKET = "user-card-drafts";

/** Every column the account UI needs to render and re-edit a card. */
const CARD_COLUMNS =
  "id, status, prompt, keywords, greeting_mode, greeting_text, storage_bucket, storage_path, text_design, created_at, title, language, share_slug, is_shared, final_storage_path, view_count, attempt_session_key, generation_package_id, reference_photo_ids, reference_session_key";

export type GenerateCardResult =
  | { ok: true; cardId: string; imageUrl: string; storagePath: string }
  /** `queued` comes with errorCode "generation_queued": the paid attempt is stored and waits for a free generator. */
  | { ok: false; errorCode: string; errorMessage: string; queued?: { jobId: string } };

/**
 * Generates the artwork with the existing image engine, stores it in the
 * user's own private folder and creates the card record straight away, so the
 * person never has to save anything by hand.
 */
export const generateCardImage = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    (input: {
      prompt: string;
      requestId: string;
      keywords?: string[];
      greetingText?: string;
      greetingMode?: GreetingMode;
      sessionKey?: string;
      replaceCardId?: string;
      language?: string;
      photoIds?: string[];
    }) => {
      const prompt = String(input?.prompt ?? "").trim();
      if (prompt.length < 3) throw new Error("prompt_too_short");
      return {
        prompt: String(input?.prompt ?? ""),
        photoIds: z.array(z.string().uuid()).max(8).refine(ids => new Set(ids).size === ids.length).parse(input?.photoIds ?? []),
        requestId: validateImageRequestId(String(input?.requestId ?? "")),
        keywords: Array.isArray(input?.keywords)
          ? input.keywords
              .filter((k) => typeof k === "string")
              .slice(0, 30)
              .map((k) => k.slice(0, 60))
          : [],
        greetingText: String(input?.greetingText ?? "").slice(0, 4000),
        greetingMode:
          input?.greetingMode === "keywords" ? ("keywords" as const) : ("manual" as const),
        sessionKey: String(input?.sessionKey ?? "").slice(0, 64),
        replaceCardId: "", // Generations never archive or replace another card.
        language: ["en", "ru", "uk", "pl", "de", "fr"].includes(input?.language ?? "") ? input.language! : "en",
      };
    },
  )
  .handler(async ({ data, context }): Promise<GenerateCardResult> => {
    if (!data.sessionKey) return { ok: false, errorCode: "session_required", errorMessage: "No creation session." };
    const { runQueuedJob } = await import("@/lib/generation-queue/queue.server");
    const { cardImageFromJob } = await import("./card-image.server");
    const input = { ...data, email: (context.claims as { email?: string } | null)?.email ?? null };
    let view;
    try {
      // The request id of this paid attempt is the job's identity: a retry
      // repeats it, a new attempt has a new one.
      view = await runQueuedJob({
        functionId: "greeting_cards.image",
        ownerId: context.userId,
        product: "create_card",
        subject: data.sessionKey,
        attemptId: data.requestId,
        input,
        // The attempt reservation refuses a second provider request for this id.
        resumable: true,
      });
    } catch {
      return { ok: false, errorCode: "generation_queue_unavailable", errorMessage: "The request could not be stored; nothing was sent." };
    }
    return cardImageFromJob(view, input, context.userId);
  });

/**
 * The person downloaded or sent the finished card: the order is complete. The
 * card leaves the workflow and the personal account for good, while the public
 * link the recipient received keeps working.
 */
export const markCardDelivered = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { cardId: string; channel?: string; sessionKey?: string }) => {
    if (!input?.cardId) throw new Error("cardId is required");
    return {
      cardId: String(input.cardId).slice(0, 60),
      channel: String(input?.channel ?? "").slice(0, 40) || null,
      sessionKey: String(input?.sessionKey ?? "").slice(0, 64),
    };
  })
  .handler(async ({ data, context }) => {
    const { completeCardOrder } = await import("./order-completion.server");
    return completeCardOrder({ cardId: data.cardId, userId: context.userId, sessionKey: data.sessionKey || undefined, channel: data.channel || "download" });
  });

/**
 * Saves (or re-saves) the whole editable project of one card: greeting, all
 * design settings, title, language and the rendered final picture. Always an
 * update of the same record, so repeated clicks can never create duplicates.
 */
export const saveCardProject = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    (input: {
      cardId: string;
      title?: string;
      language?: string;
      greetingText: string;
      greetingMode: GreetingMode;
      keywords: string[];
      prompt: string;
      textDesign: CardTextDesign;
      finalStoragePath?: string | null;
      enableShare?: boolean;
    }) => {
      if (!input?.cardId) throw new Error("cardId is required");
      return {
        cardId: input.cardId,
        title: String(input.title ?? "").slice(0, 160),
        language: String(input.language ?? "en").slice(0, 5),
        greetingText: String(input.greetingText ?? "").slice(0, 4000),
        greetingMode:
          input.greetingMode === "keywords" ? ("keywords" as const) : ("manual" as const),
        keywords: Array.isArray(input.keywords) ? input.keywords.slice(0, 30) : [],
        prompt: String(input.prompt ?? ""),
        textDesign: input.textDesign,
        finalStoragePath: input.finalStoragePath
          ? String(input.finalStoragePath).slice(0, 400)
          : null,
        enableShare: input.enableShare !== false,
      };
    },
  )
  .handler(async ({ data, context }) => {
    const { data: existing, error: readError } = await context.supabase
      .from("user_greeting_cards")
      .select("id, share_slug, final_storage_path, attempt_session_key, delivered_at, permanently_deleted_at, prompt")
      .eq("id", data.cardId)
      .eq("user_id", context.userId)
      .maybeSingle();
    if (readError) throw new Error(readError.message);
    if (!existing || existing.delivered_at || existing.permanently_deleted_at) throw new Error("card_not_found");
    if (existing.attempt_session_key) {
      const { data: session } = await context.supabase.from("user_card_attempt_sessions").select("closed_at").eq("user_id", context.userId).eq("session_key", existing.attempt_session_key).maybeSingle();
      if (session?.closed_at) throw new Error("order_already_completed");
    }

    // Create Card shares the image file itself: no new links are created.
    // Links made before this change keep working until the card is deleted.
    const { validateCardDescription } = await import("./prompt");
    const { readGeneratorSettings } = await import("@/lib/admin/generators/settings.server");
    const { cardPromptSettings } = await import("./prompt");
    if (data.prompt !== existing.prompt) validateCardDescription(data.prompt, cardPromptSettings((await readGeneratorSettings()).createCardPrompt).customerMax);

    const shareSlug = existing.share_slug ?? null;

    const { error } = await context.supabase
      .from("user_greeting_cards")
      .update({
        title: data.title || null,
        language: data.language,
        greeting_text: data.greetingText,
        greeting_mode: data.greetingMode,
        keywords: data.keywords,
        prompt: data.prompt,
        text_design: JSON.parse(JSON.stringify(data.textDesign)),
        status: "saved",
        // final_storage_bucket/path are written only by storeFinalCardImage.
      })
      .eq("id", data.cardId)
      .eq("user_id", context.userId);
    if (error) throw new Error(error.message);

    return { ok: true as const, cardId: data.cardId, shareSlug };
  });

/**
 * First successful share of the image file completes the order and starts the
 * original order-wide keep period once, like the first download.
 */
export const startCardShareRetention = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { cardId: string }) => {
    if (!input?.cardId) throw new Error("cardId is required");
    return { cardId: String(input.cardId).slice(0, 60) };
  })
  .handler(async ({ data, context }) => {
    // A successful image-file share is the one delivery of this order, just
    // like Download. The exact shared final and original time are preserved.
    const { completeCardOrder } = await import("./order-completion.server");
    return completeCardOrder({ cardId: data.cardId, userId: context.userId, channel: "share" });
  });

/** Records a share, view or download for future history and statistics. */
export const logCardEvent = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { cardId: string; eventType: string; channel?: string }) => ({
    cardId: String(input?.cardId ?? ""),
    eventType: String(input?.eventType ?? "").slice(0, 40) || "unknown",
    channel: input?.channel ? String(input.channel).slice(0, 40) : null,
  }))
  .handler(async ({ data, context }) => {
    if (!data.cardId) return { ok: false as const };
    await context.supabase.from("user_card_events").insert({
      card_id: data.cardId,
      owner_user_id: context.userId,
      event_type: data.eventType,
      channel: data.channel,
    });
    return { ok: true as const };
  });

/** Loads one of the person's own cards for re-editing. */
export const getOwnCard = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { cardId: string }) => ({ cardId: String(input?.cardId ?? "") }))
  .handler(async ({ data, context }): Promise<OwnCardRow | null> => {
    if (!data.cardId) return null;
    const { data: row, error } = await context.supabase
      .from("user_greeting_cards")
      .select(CARD_COLUMNS)
      .eq("id", data.cardId)
      .eq("user_id", context.userId)
      .is("deleted_at", null)
      .is("delivered_at", null)
      .is("permanently_deleted_at", null)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!row) return null;
    if (row.attempt_session_key) {
      const { data: session } = await context.supabase.from("user_card_attempt_sessions").select("closed_at").eq("user_id", context.userId).eq("session_key", row.attempt_session_key).maybeSingle();
      if (session?.closed_at) return null;
    }
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const signed = { data: { signedUrl: await (await import("./storage-routing.server")).signCardFile(row.storage_bucket, row.storage_path, context.userId, 60 * 60 * 12) } };
    return {
      ...row,
      keywords: row.keywords ?? [],
      text_design: (row.text_design ?? {}) as OwnCardRow["text_design"],
      image_url: signed.data?.signedUrl ?? null,
    } as OwnCardRow;
  });

/** Public read of a shared card by its link code. No sign-in required. */
export const getSharedCard = createServerFn({ method: "POST" })
  .inputValidator((input: { slug: string }) => ({ slug: String(input?.slug ?? "").slice(0, 40) }))
  .handler(async ({ data }) => {
    if (!data.slug) return null;
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: row } = await supabaseAdmin
      .from("user_greeting_cards")
      .select(
        "id, user_id, title, greeting_text, text_design, language, storage_bucket, storage_path, final_storage_bucket, final_storage_path, view_count",
      )
      .eq("share_slug", data.slug)
      .eq("is_shared", true)
      .is("deleted_at", null)
      .maybeSingle();
    if (!row) return null;

    const bucket = row.final_storage_path
      ? (row.final_storage_bucket ?? USER_CARD_BUCKET)
      : row.storage_bucket;
    const path = row.final_storage_path ?? row.storage_path;
    const signed = { data: { signedUrl: await (await import("./storage-routing.server")).signCardFile(bucket, path, row.user_id, 60 * 60 * 24) } };

    await supabaseAdmin
      .from("user_greeting_cards")
      .update({ view_count: (row.view_count ?? 0) + 1, last_viewed_at: new Date().toISOString() })
      .eq("id", row.id);

    return {
      id: row.id,
      title: row.title,
      greetingText: row.greeting_text ?? "",
      textDesign: (row.text_design ?? {}) as OwnCardRow["text_design"],
      language: row.language,
      /** Already-composed picture when available, otherwise the raw artwork. */
      isComposed: Boolean(row.final_storage_path),
      imageUrl: signed.data?.signedUrl ?? null,
    };
  });

/** Writes the greeting, styling and final status onto an existing card. */
export const saveCardDetails = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    (input: {
      cardId: string;
      greetingText: string;
      greetingMode: GreetingMode;
      keywords: string[];
      prompt: string;
      textDesign: CardTextDesign;
      finalize?: boolean;
      title?: string;
      language?: string;
    }) => {
      if (!input?.cardId) throw new Error("cardId is required");
      return {
        cardId: input.cardId,
        greetingText: String(input.greetingText ?? "").slice(0, 4000),
        greetingMode:
          input.greetingMode === "keywords" ? ("keywords" as const) : ("manual" as const),
        keywords: Array.isArray(input.keywords) ? input.keywords.slice(0, 30) : [],
        prompt: String(input.prompt ?? ""),
        textDesign: input.textDesign,
        finalize: input.finalize !== false,
        ...(input.title !== undefined ? { title: String(input.title).slice(0, 160) } : {}),
        ...(input.language !== undefined ? { language: String(input.language).slice(0, 5) } : {}),
      };
    },
  )
  .handler(async ({ data, context }) => {
    const { data: card } = await context.supabase.from("user_greeting_cards").select("id, attempt_session_key, delivered_at, permanently_deleted_at, prompt").eq("id", data.cardId).eq("user_id", context.userId).is("deleted_at", null).maybeSingle();
    if (!card || card.delivered_at || card.permanently_deleted_at) throw new Error("card_not_found");
    if (card.attempt_session_key) {
      const { data: session } = await context.supabase.from("user_card_attempt_sessions").select("closed_at").eq("user_id", context.userId).eq("session_key", card.attempt_session_key).maybeSingle();
      if (session?.closed_at) throw new Error("order_already_completed");
    }
    const { validateCardDescription, cardPromptSettings } = await import("./prompt");
    const { readGeneratorSettings } = await import("@/lib/admin/generators/settings.server");
    if (data.prompt !== card.prompt) validateCardDescription(data.prompt, cardPromptSettings((await readGeneratorSettings()).createCardPrompt).customerMax);
    const { error } = await context.supabase
      .from("user_greeting_cards")
      .update({
        greeting_text: data.greetingText,
        greeting_mode: data.greetingMode,
        keywords: data.keywords,
        prompt: data.prompt,
        text_design: JSON.parse(JSON.stringify(data.textDesign)),
        ...(data.title !== undefined ? { title: data.title || null } : {}),
        ...(data.language !== undefined ? { language: data.language } : {}),
        // A background draft save never changes the card's status.
        ...(data.finalize ? { status: "saved" } : {}),
      })
      .eq("id", data.cardId)
      .eq("user_id", context.userId);
    if (error) throw new Error(error.message);
    return { ok: true as const };
  });

/**
 * The person rejected the card: it leaves their account for good and is moved
 * into the administrator-only "User Drafts" area, in its own storage folder.
 */
export const rejectCard = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { cardId: string }) => {
    if (!input?.cardId) throw new Error("cardId is required");
    return { cardId: input.cardId };
  })
  .handler(async ({ data, context }) => {
    const { data: card, error } = await context.supabase
      .from("user_greeting_cards")
      .select("id, user_id, prompt, keywords, greeting_text, storage_bucket, storage_path")
      .eq("id", data.cardId)
      .eq("user_id", context.userId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!card) return { ok: true as const };

    const { moveCardToDrafts } = await import("./reject.server");
    await moveCardToDrafts(card.id, context.userId, (context.claims as { email?: string } | null)?.email ?? null);

    return { ok: true as const };
  });

/** Deletes one of the person's own saved cards, image included. */
export const deleteOwnCard = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { cardId: string }) => {
    if (!input?.cardId) throw new Error("cardId is required");
    return { cardId: input.cardId };
  })
  .handler(async ({ data, context }) => {
    const { data: card } = await context.supabase
      .from("user_greeting_cards")
      .select("id, storage_path, purge_after, retention_started_at, attempt_session_key")
      .eq("id", data.cardId)
      .eq("user_id", context.userId)
      .maybeSingle();
    if (!card) return { ok: true as const };

    // Deleting moves the card into the recycle bin for the Create Card
    // retention period (recoverable until then). A countdown that already
    // started (download, or a recovered card) is kept, never restarted.
    const { getAdmin, readCardRetentionHours } = await import("@/lib/admin/deleted-cards.server");
    const { startDeletedRetention } = await import("./retention");
    const now = new Date();
    const window = startDeletedRetention(card, now, await readCardRetentionHours("deleted"));
    const admin = await getAdmin();

    // Deleting the selected variant must not leave an open order pointing at
    // a missing image. Select another surviving variant, or clear the choice.
    if (card.attempt_session_key) {
      const { data: session } = await admin.from("user_card_attempt_sessions").select("id, card_id, closed_at").eq("user_id", context.userId).eq("session_key", card.attempt_session_key).maybeSingle();
      if (session && !session.closed_at && session.card_id === card.id) {
        const { data: alternatives } = await admin.from("user_greeting_cards").select("id").eq("user_id", context.userId).eq("attempt_session_key", card.attempt_session_key).neq("id", card.id).is("deleted_at", null).is("delivered_at", null).is("permanently_deleted_at", null).order("created_at", { ascending: false }).limit(1);
        const { data: changed, error: selectError } = await admin.from("user_card_attempt_sessions").update({ card_id: alternatives?.[0]?.id ?? null, selected_at_ms: Date.now(), updated_at: now.toISOString() }).eq("id", session.id).is("closed_at", null).eq("card_id", card.id).select("id");
        if (selectError) throw new Error(selectError.message);
        if (!changed?.length) throw new Error("active_variant_changed_retry");
      }
    }

    const { error } = await admin
      .from("user_greeting_cards")
      .update({
        deleted_at: now.toISOString(),
        ...window,
        deleted_by: context.userId,
        is_shared: false,
      })
      .eq("id", card.id)
      .eq("user_id", context.userId);
    if (error) throw new Error(error.message);
    return { ok: true as const };
  });

export type OwnCardRow = {
  id: string;
  status: string;
  prompt: string;
  keywords: string[];
  greeting_mode: string;
  greeting_text: string;
  storage_bucket: string;
  storage_path: string;
  text_design: Record<string, number | string | boolean | null>;
  created_at: string;
  title: string | null;
  language: string;
  share_slug: string | null;
  is_shared: boolean;
  final_storage_path: string | null;
  view_count: number;
  attempt_session_key: string | null;
  generation_package_id: string | null;
  reference_photo_ids: string[] | null;
  reference_session_key: string | null;
  image_url: string | null;
};

/** Lists the person's own cards with fresh signed image links. */
export const listOwnCards = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { status?: string; page?: number } | undefined) => ({ status: input?.status, page: Math.max(0, Math.floor(Number(input?.page) || 0)) }))
  .handler(async ({ data, context }): Promise<OwnCardRow[]> => {
    const { data: rows, error } = await context.supabase.rpc("list_customer_greeting_cards", { _status: data.status ?? undefined, _offset: data.page * 25 }).select(CARD_COLUMNS);
    if (error) throw new Error("card_session_load_failed");

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    return Promise.all(
      (rows ?? []).map(async (r) => {
        const signed = { data: { signedUrl: await (await import("./storage-routing.server")).signCardFile(r.storage_bucket, r.storage_path, context.userId, 60 * 60 * 12) } };
        return {
          ...r,
          keywords: r.keywords ?? [],
          text_design: (r.text_design ?? {}) as OwnCardRow["text_design"],
          image_url: signed.data?.signedUrl ?? null,
        } satisfies OwnCardRow;
      }),
    );
  });

/** Why a greeting could not be written; the screen turns each into its own message. */
export type GreetingComposeError =
  | "no_keywords"
  | "not_configured"
  | "model_unavailable"
  | "rate_limited"
  | "credits"
  | "rejected"
  | "provider_error"
  | "network"
  | "empty_result";

export type GreetingComposeResult = {
  ok: boolean;
  text: string;
  errorMessage?: GreetingComposeError;
  /** Set when every writing engine was busy: the request is stored and waits its turn. */
  queued?: { jobId: string };
  /** The stored request this text came from, so the screen can confirm it was shown. */
  jobId?: string;
};

/** Writes a greeting from the person's keywords. Always editable afterwards. */
export const composeGreetingFromKeywords = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { keywords: string[]; language: string; occasion?: string; product?: string; orderRef?: string; attemptId?: string }) => {
    let budget = 600;
    const keywords: string[] = [];
    for (const raw of Array.isArray(input?.keywords) ? input.keywords : []) {
      if (typeof raw !== "string" || keywords.length >= 20 || budget <= 0) continue;
      const k = raw.trim().slice(0, Math.min(200, budget));
      if (!k) continue;
      budget -= k.length;
      keywords.push(k);
    }
    return {
      keywords,
      language: String(input?.language ?? "en").slice(0, 5),
      occasion: String(input?.occasion ?? "").slice(0, 120),
      product: input?.product === "live_cards" ? "live_cards" : "create_card",
      // The order, draft or editing session the text belongs to (a reference only).
      orderRef: /^[A-Za-z0-9_-]{8,80}$/.test(String(input?.orderRef ?? "")) ? String(input.orderRef) : null,
      // One id per click; a network retry of the same click repeats it.
      attemptId: /^[0-9a-f-]{36}$/i.test(String(input?.attemptId ?? "")) ? String(input.attemptId) : crypto.randomUUID(),
    };
  })
  .handler(async ({ data, context }): Promise<GreetingComposeResult> => {
    const { attemptId, ...input } = data;
    const { runQueuedJob } = await import("@/lib/generation-queue/queue.server");
    const { greetingFromJob } = await import("./greeting-compose.server");
    try {
      return greetingFromJob(await runQueuedJob({
        functionId: "greeting_cards.greeting_text",
        ownerId: context.userId,
        product: data.product === "live_cards" ? "live_card" : "create_card",
        subject: data.orderRef,
        attemptId,
        input,
      }));
    } catch {
      return { ok: false, text: "", errorMessage: "provider_error" };
    }
  });

export type CardVariantRow = {
  id: string;
  created_at: string;
  image_url: string | null;
};

/**
 * All picture variants that belong to one paid attempt package. The person paid
 * to compare them, so every successful generation stays selectable until the
 * card order is finished.
 */
export const listCardVariants = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { sessionKey: string }) => ({
    sessionKey: String(input?.sessionKey ?? "").slice(0, 64),
  }))
  .handler(async ({ data, context }): Promise<CardVariantRow[]> => {
    if (!data.sessionKey) return [];
    const { data: session, error: sessionError } = await context.supabase.from("user_card_attempt_sessions").select("id, closed_at").eq("user_id", context.userId).eq("session_key", data.sessionKey).single();
    if (sessionError) throw new Error("card_session_load_failed");
    if (session.closed_at) return [];
    const { data: rows, error } = await context.supabase
      .from("user_greeting_cards")
      .select("id, created_at, storage_bucket, storage_path")
      .eq("user_id", context.userId)
      .or(`generation_package_id.eq.${session.id},attempt_session_key.eq.${data.sessionKey}`)
      .is("deleted_at", null)
      .is("delivered_at", null)
      .is("permanently_deleted_at", null)
      .order("created_at", { ascending: true });
    if (error) throw new Error(error.message);

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    return Promise.all(
      (rows ?? []).map(async (r) => {
        const signed = { data: { signedUrl: await (await import("./storage-routing.server")).signCardFile(r.storage_bucket, r.storage_path, context.userId, 60 * 60 * 12) } };
        return {
          id: r.id,
          created_at: r.created_at,
          image_url: signed.data?.signedUrl ?? null,
        } satisfies CardVariantRow;
      }),
    );
  });

/**
 * Stores the composed final card (artwork + greeting) at the provider the
 * card is pinned to and records both its provider and path on the card.
 * R2 cards get a new completed/ object per save (never overwritten); legacy
 * cards keep their single overwritten object in the legacy bucket.
 */
export const storeFinalCardImage = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { cardId: string; pngBase64: string }) => {
    const cardId = String(input?.cardId ?? "");
    if (!/^[0-9a-f-]{36}$/i.test(cardId)) throw new Error("cardId is required");
    const pngBase64 = String(input?.pngBase64 ?? "");
    if (!pngBase64 || pngBase64.length > 20_000_000) throw new Error("invalid_image");
    return { cardId, pngBase64 };
  })
  .handler(async ({ data, context }): Promise<{ ok: true; bucket: string; path: string } | { ok: false; errorCode: string }> => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: card } = await supabaseAdmin
      .from("user_greeting_cards")
      .select("id, user_id, storage_bucket, storage_routing, attempt_session_key, delivered_at, permanently_deleted_at")
      .eq("id", data.cardId)
      .eq("user_id", context.userId)
      .is("deleted_at", null)
      .maybeSingle();
    if (!card || card.delivered_at || card.permanently_deleted_at) return { ok: false, errorCode: "card_not_found" };
    if (card.attempt_session_key) {
      const { data: session } = await supabaseAdmin.from("user_card_attempt_sessions").select("closed_at").eq("user_id", context.userId).eq("session_key", card.attempt_session_key).maybeSingle();
      if (session?.closed_at) return { ok: false, errorCode: "order_already_completed" };
    }
    const bytes = Uint8Array.from(Buffer.from(data.pngBase64, "base64"));
    const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    if (bytes.byteLength < 16 || PNG.some((b, i) => bytes[i] !== b)) return { ok: false, errorCode: "invalid_image" };
    const { routingOfCard } = await import("./storage-routing.server");
    const cf = await import("@/lib/storage/customer-files.server");
    let stored: { bucket: string; path: string };
    if (routingOfCard(card) === "r2") {
      try {
        cf.requireR2();
        stored = await cf.storeCustomerFileInR2({ userId: context.userId, product: "create_card", projectId: card.id, stage: "completed", fileName: "final.png", bytes, contentType: "image/png" });
      } catch {
        return { ok: false, errorCode: "storage_failed" };
      }
    } else {
      const path = `${context.userId}/final/${card.id}.png`;
      const up = await supabaseAdmin.storage.from(USER_CARD_BUCKET).upload(path, bytes, { contentType: "image/png", upsert: true });
      if (up.error) return { ok: false, errorCode: "storage_failed" };
      stored = { bucket: USER_CARD_BUCKET, path };
    }
    const { error } = await supabaseAdmin
      .from("user_greeting_cards")
      .update({ final_storage_bucket: stored.bucket, final_storage_path: stored.path })
      .eq("id", card.id)
      .eq("user_id", context.userId);
    if (error) return { ok: false, errorCode: "db_failed" };
    // Origin record: the greeting was placed on the card's picture (ordinary editing; the picture's
    // own origin is kept). Never interrupts the save.
    {
      const marking = await import("@/lib/content-marking/products.server");
      // The picture's own checksum is part of the operation: a picture saved again under the
      // same name with other content is a new operation, so an earlier marked copy is not reused for it.
      const digest = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as unknown as BufferSource)), (b) => b.toString(16).padStart(2, "0")).join("").slice(0, 32);
      await marking.noteContentOperation({
        ...marking.contentKeys.card(card.id), media: "image", kind: "standard_edit", operationKey: `create_card:final:${digest}:${stored.path}`.slice(0, 300),
        userId: context.userId, projectId: card.id, orderId: card.attempt_session_key ?? null,
        // The finished picture: its background marking job is written now.
        final: stored,
      });
    }
    return { ok: true, ...stored };
  });

export type RecoveredCardRow = {
  /** Why the stored file is not offered yet, when its AI content marking is still missing. */
  hold: import("@/lib/content-marking/hold").HoldKind | null;
  id: string;
  title: string | null;
  greeting_text: string;
  text_design: Record<string, number | string | boolean | null>;
  purge_after: string | null;
  /** Ready picture with greeting when stored, otherwise null. */
  final_url: string | null;
  media_type: "image/png" | "video/mp4";
  final_sha256: string | null;
  final_size_bytes: number | null;
  /** Artwork used to compose the picture when no final file is stored. */
  image_url: string | null;
};

/**
 * Downloaded cards that staff recovered for the owner. They can be
 * downloaded again for free until the original deadline; nothing restarts it.
 */
export const listRecoveredCards = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input?: { page?: number }) => ({ page: Math.max(0, Math.floor(Number(input?.page) || 0)) }))
  .handler(async ({ data, context }): Promise<RecoveredCardRow[]> => {
    const { data: rows, error } = await context.supabase
      .from("user_greeting_cards")
      .select("id, title, greeting_text, text_design, purge_after, storage_bucket, storage_path, final_storage_bucket, final_storage_path, delivered_final_storage_bucket, delivered_final_storage_path, delivered_media_type")
      .eq("user_id", context.userId)
      .is("deleted_at", null)
      .is("permanently_deleted_at", null)
      .not("delivered_at", "is", null)
      .not("delivered_final_storage_path", "is", null)
      .gt("purge_after", new Date().toISOString())
      .order("purge_after", { ascending: true }).order("id")
      .range(data.page * 25, data.page * 25 + 24);
    if (error) throw new Error(error.message);
    const { signCardFile } = await import("./storage-routing.server");
    // Release check for AI content marking; passes everything unchanged while marking is off.
    const marking = await import("@/lib/content-marking/products.server");
    const gate = await marking.openReleaseGate();
    return Promise.all(
      (rows ?? []).map(async (r) => {
        const mp4 = r.delivered_media_type === "video/mp4" ? await context.supabase.from("create_card_mp4_jobs").select("sha256,size_bytes").eq("owner_user_id", context.userId).eq("card_id", r.id).eq("output_key", r.delivered_final_storage_path ?? "").eq("status", "delivered").is("files_deleted_at", null).maybeSingle() : { data: null, error: null };
        if (mp4.error) throw new Error("card_delivery_unavailable");
        const finalFile = r.delivered_final_storage_path ? { bucket: r.delivered_final_storage_bucket ?? USER_CARD_BUCKET, path: r.delivered_final_storage_path } : null;
        // A recovered film is named by its own job; a recovered picture by its card.
        const release = finalFile && gate.active
          ? await gate.release({ key: r.delivered_media_type === "video/mp4" ? marking.contentKeys.cardFilm(finalFile.path) : marking.contentKeys.card(r.id), file: finalFile }, { process: false })
          : null;
        const finalUrl = !finalFile || (release && !release.allowed) ? null
          : release?.marked ? await marking.signMarkedCopy(release.file, 3600)
          : await signCardFile(finalFile.bucket, finalFile.path, context.userId, 3600);
        return {
        id: r.id,
        title: r.title,
        greeting_text: r.greeting_text ?? "",
        text_design: (r.text_design ?? {}) as RecoveredCardRow["text_design"],
        purge_after: r.purge_after,
        final_url: finalUrl,
        hold: release && !release.allowed ? release.hold ?? "delayed" : null,
        image_url: null,
        media_type: r.delivered_media_type === "video/mp4" ? "video/mp4" as const : "image/png" as const,
        final_sha256: release?.marked ? release.sha256 : mp4.data?.sha256 ?? null,
        final_size_bytes: release?.marked ? release.size : mp4.data?.size_bytes ?? null,
      }; }),
    );
  });

/**
 * Saves which generated variant of this order the person has chosen. Fenced
 * by the client's selection time, so a delayed, older request can never
 * replace a newer choice. Choosing never generates or charges anything.
 */
export const selectCardVariant = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { sessionKey: string; cardId: string; selectedAtMs: number }) => ({
    sessionKey: String(input?.sessionKey ?? "").slice(0, 64),
    cardId: String(input?.cardId ?? "").slice(0, 60),
    selectedAtMs: Math.floor(Number(input?.selectedAtMs) || 0),
  }))
  .handler(async ({ data, context }) => {
    if (!data.sessionKey || !data.cardId || data.selectedAtMs <= 0) return { ok: false as const };
    const { data: session, error: sessionError } = await context.supabase.from("user_card_attempt_sessions").select("id,closed_at").eq("user_id",context.userId).eq("session_key",data.sessionKey).single();
    if (sessionError || session.closed_at) return { ok: false as const };
    const { data: card } = await context.supabase
      .from("user_greeting_cards")
      .select("id")
      .eq("id", data.cardId)
      .eq("user_id", context.userId)
      .or(`generation_package_id.eq.${session.id},attempt_session_key.eq.${data.sessionKey}`)
      .is("deleted_at", null)
      .is("delivered_at", null)
      .is("permanently_deleted_at", null)
      .maybeSingle();
    if (!card) return { ok: false as const };
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: updated } = await supabaseAdmin
      .from("user_card_attempt_sessions")
      .update({ card_id: data.cardId, selected_at_ms: data.selectedAtMs })
      .eq("user_id", context.userId)
      .eq("session_key", data.sessionKey)
      .is("closed_at", null)
      .or(`selected_at_ms.is.null,selected_at_ms.lt.${data.selectedAtMs}`)
      .select("id");
    return { ok: (updated ?? []).length > 0 };
  });
