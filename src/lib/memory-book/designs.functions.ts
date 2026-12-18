import { customerBookAccess } from "./admin-extension";
import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

import {
  MEMORY_BOOK_DESIGN_BUCKET,
  MEMORY_BOOK_LIBRARY_BUCKET,
  MEMORY_BOOK_PACK_GENERATIONS,
  type MemoryBookDesignState,
  type MemoryBookDesignVariant,
  type MemoryBookStage,
  type MemoryBookStageState,
} from "./designs";

type Row = Record<string, unknown>;

function toStage(value: unknown): MemoryBookStage {
  return value === "leaf" ? "leaf" : "cover";
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

async function admin() {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}

/** The book, only when it belongs to the signed-in customer and was paid for. */
async function ownedBook(context: { supabase: unknown; userId: string }, bookId: string) {
  const db = context.supabase as unknown as {
    from: (table: string) => {
      select: (cols: string) => {
        eq: (a: string, b: string) => {
          eq: (a: string, b: string) => { maybeSingle: () => Promise<{ data: Row | null }> };
        };
      };
    };
  };
  const { data } = await db
    .from("memory_book_projects")
    .select(
      "id, status, expires_at, retention_expires_at, credits_spent, cover_prompt, leaf_prompt, design_stage, selected_cover_id, selected_leaf_id, cover_generations_used, cover_generations_allowed, leaf_generations_used, leaf_generations_allowed, back_cover_design_id, back_cover_overridden",
    )
    .eq("user_id", context.userId)
    .eq("id", bookId)
    .maybeSingle();
  const { lifecycleAccess } = await import("./recovery-access.server");
  if (!data || Number(data.credits_spent ?? 0) <= 0 || !(await lifecycleAccess(bookId)).allowed) return null;
  return data;
}


/** Typed-safe patch of one Memory Book row (dynamic column names). */
async function patchBook(bookId: string, patch: Record<string, unknown>) {
  const db = await admin();
  await db
    .from("memory_book_projects")
    .update({ ...patch, updated_at: new Date().toISOString() } as never)
    .eq("id", bookId);
}

/** A short-lived read address for a design file, wherever it is stored. */
async function signed(bucket: string, path: string, bookId?: string): Promise<string | null> {
  if (!bucket || !path) return null;
  const { memoryBookFileUrl } = await import("./storage.server");
  return await memoryBookFileUrl(bucket, path, 60 * 60, bookId);
}

async function variantsOf(bookId: string, stage: MemoryBookStage): Promise<MemoryBookDesignVariant[]> {
  const db = await admin();
  const { data } = await db
    .from("memory_book_designs")
    .select("id, stage, source, bucket, path, created_at")
    .eq("book_id", bookId)
    .eq("stage", stage)
    .order("created_at", { ascending: true });
  const rows = (data ?? []) as unknown as Row[];
  const out: MemoryBookDesignVariant[] = [];
  for (const row of rows) {
    const url = await signed(text(row.bucket), text(row.path), bookId);
    if (!url) continue;
    out.push({
      id: String(row.id),
      stage: toStage(row.stage),
      source: row.source === "library" ? "library" : "generated",
      url,
      createdAt: text(row.created_at),
    });
  }
  return out;
}

function stageState(
  book: Row,
  stage: MemoryBookStage,
  variants: MemoryBookDesignVariant[],
): MemoryBookStageState {
  const used = Number(book[`${stage}_generations_used`] ?? 0);
  const allowed = Number(book[`${stage}_generations_allowed`] ?? 3);
  const selected = book[stage === "cover" ? "selected_cover_id" : "selected_leaf_id"];
  return {
    prompt: text(book[`${stage}_prompt`]),
    variants,
    selectedId: typeof selected === "string" ? selected : null,
    used,
    allowed,
    remaining: Math.max(allowed - used, 0),
  };
}

async function buildState(book: Row): Promise<MemoryBookDesignState> {
  const bookId = String(book.id);
  const [cover, leaf] = await Promise.all([
    variantsOf(bookId, "cover"),
    variantsOf(bookId, "leaf"),
  ]);
  const coverState = stageState(book, "cover", cover);
  const frontUrl = cover.find((v) => v.id === coverState.selectedId)?.url ?? null;
  const overridden = book.back_cover_overridden === true;
  const backId = typeof book.back_cover_design_id === "string" ? book.back_cover_design_id : null;
  // Until the customer chooses otherwise, the back simply follows the front.
  const backUrl =
    overridden && backId
      ? ([...cover, ...leaf].find((v) => v.id === backId)?.url ?? frontUrl)
      : frontUrl;
  return {
    bookId,
    stage: toStage(book.design_stage),
    cover: coverState,
    leaf: stageState(book, "leaf", leaf),
    backCover: { designId: overridden ? backId : null, overridden, url: backUrl },
    creditsSpent: Number(book.credits_spent ?? 0),
  };
}

/** Everything already created for this exact Memory Book. */
export const loadMemoryBookDesigns = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { bookId: string }) => ({ bookId: String(input?.bookId ?? "").slice(0, 64) }))
  .handler(async ({ data, context }): Promise<{ ok: boolean; state: MemoryBookDesignState | null }> => {
    const book = await ownedBook(context, data.bookId);
    if (!book) return { ok: false, state: null };
    return { ok: true, state: await buildState(book) };
  });

/** Stores the description the customer wrote for one stage. */
export const saveMemoryBookDescription = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { bookId: string; stage: string; prompt: string }) => ({
    bookId: String(input?.bookId ?? "").slice(0, 64),
    stage: toStage(input?.stage),
    prompt: String(input?.prompt ?? "").slice(0, 1000),
  }))
  .handler(async ({ data, context }): Promise<{ ok: boolean }> => {
    const book = await ownedBook(context, data.bookId);
    if (!book) return { ok: false };
    await patchBook(data.bookId, { [`${data.stage}_prompt`]: data.prompt });
    return { ok: true };
  });

/**
 * Creates ONE design picture for this Memory Book. A successful picture uses
 * one included creation; a technical failure gives the creation straight back.
 */
export const generateMemoryBookDesign = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { bookId: string; stage: string; prompt: string; attemptId?: string }) => ({
    bookId: String(input?.bookId ?? "").slice(0, 64),
    stage: toStage(input?.stage),
    prompt: String(input?.prompt ?? "").slice(0, 1000),
    // One id per click; a network retry of the same click repeats it.
    attemptId: /^[0-9a-f-]{36}$/i.test(String(input?.attemptId ?? "")) ? String(input.attemptId) : crypto.randomUUID(),
  }))
  .handler(async ({ data, context }): Promise<DesignGenerationResult> => {
    const book = await ownedBook(context, data.bookId);
    if (!book) return { ok: false, error: "not_found" };
    if (!data.prompt.trim()) return { ok: false, error: "empty_prompt" };
    const { attemptId, ...input } = data;
    let stored: { ok?: unknown; error?: unknown } | null = null;
    try {
      const { runQueuedJob } = await import("@/lib/generation-queue/queue.server");
      const view = await runQueuedJob({
        functionId: data.stage === "cover" ? "memory_book.cover" : "memory_book.leaf_design",
        ownerId: context.userId,
        product: "memory_book",
        subject: data.bookId,
        attemptId,
        input: { kind: "design", ...input },
      });
      // Every generator is busy: the request is stored and keeps its turn.
      if (view.status === "waiting" || view.status === "submitting") return { ok: false, queued: { jobId: view.jobId } };
      stored = view.result as { ok?: unknown; error?: unknown } | null;
    } catch {
      stored = null;
    }
    const fresh = await ownedBook(context, data.bookId);
    const state = fresh ? await buildState(fresh) : undefined;
    if (stored?.ok === true) return { ok: true, ...(state ? { state } : {}) };
    return {
      ok: false,
      error: stored?.error === "no_generations" || stored?.error === "not_found" || stored?.error === "empty_prompt" ? stored.error : "failed",
      ...(state ? { state } : {}),
    };
  });

export interface DesignGenerationResult {
  ok: boolean;
  error?: "not_found" | "empty_prompt" | "no_generations" | "failed";
  state?: MemoryBookDesignState;
  /** Set when every generator was busy: the creation is stored and waits its turn. */
  queued?: { jobId: string };
}

/**
 * One run of a queued design creation (the customer's own request or the
 * background dispatcher). The included creation is claimed once per job; a
 * job that merely waits for a generator keeps it and gives nothing back.
 */
export async function memoryBookDesignJob(run: {
  jobId: string;
  ownerId: string;
  input: unknown;
  state: Record<string, unknown>;
  saveState: (patch: Record<string, unknown>) => Promise<void>;
}): Promise<{ ok: boolean; error?: "not_found" | "empty_prompt" | "no_generations" | "failed" }> {
  const data = run.input as { bookId: string; stage: MemoryBookStage; prompt: string };
  const db = await admin();
  // The owner is named explicitly in every query, so server rights never widen access.
  const context = { supabase: db, userId: run.ownerId };
  const book = await ownedBook(context, data.bookId);
  if (!book) return { ok: false, error: "not_found" };
  if (!data.prompt.trim()) return { ok: false, error: "empty_prompt" };
  await patchBook(data.bookId, { [`${data.stage}_prompt`]: data.prompt });

  if (run.state["claimed"] !== true) {
    // Noted first: a repeated run can then never take a second creation.
    await run.saveState({ claimed: true });
    const { data: claim } = await db.rpc("claim_memory_book_generation", {
      _user_id: run.ownerId,
      _book_id: data.bookId,
      _stage: data.stage,
    });
    if (!(claim as { ok?: boolean } | null)?.ok) return { ok: false, error: "no_generations" };
  }

  try {
    const { renderMemoryBookDesign } = await import("./designs.server");
    const rendered = await renderMemoryBookDesign(data.stage, data.prompt, run.jobId);
    const name = `${data.stage}-${crypto.randomUUID()}.${rendered.fileExtension}`;
    const { storeMemoryBookFile } = await import("./generated-storage.server");
    const stored = await storeMemoryBookFile({
      userId: run.ownerId,
      bookId: data.bookId,
      parts: ["designs", name],
      bytes: rendered.bytes,
      contentType: rendered.contentType,
      legacyBucket: MEMORY_BOOK_DESIGN_BUCKET,
      legacyPath: `${run.ownerId}/${data.bookId}/${name}`,
    });

    // Origin record for AI content marking: this design was made by a generator.
    {
      const marking = await import("@/lib/content-marking/products.server");
      await marking.noteContentOperation({
        ...marking.contentKeys.bookFile(stored.path), media: "image", kind: "ai_generate", operationKey: `memory_book:design:${stored.path}`.slice(0, 300),
        userId: run.ownerId, projectId: data.bookId,
      });
    }
    await db.from("memory_book_designs").insert({
      book_id: data.bookId,
      user_id: run.ownerId,
      stage: data.stage,
      source: "generated",
      bucket: stored.bucket,
      path: stored.path,
      prompt: data.prompt,
    });
  } catch (err) {
    // Waiting for a generator is not a failure: nothing was sent, the creation stays claimed.
    const { isQueueSignal } = await import("@/lib/admin/generators/failover");
    if (isQueueSignal(err)) throw err;
    await db.rpc("release_memory_book_generation", {
      _user_id: run.ownerId,
      _book_id: data.bookId,
      _stage: data.stage,
    });
    return { ok: false, error: "failed" };
  }
  return { ok: true };
}

/** Buys three more successful creations for one stage of THIS book. */
export const purchaseMemoryBookGenerations = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { bookId: string; stage: string; purchaseKey: string }) => ({
    bookId: String(input?.bookId ?? "").slice(0, 64),
    stage: toStage(input?.stage),
    purchaseKey: String(input?.purchaseKey ?? "").slice(0, 64),
  }))
  .handler(
    async ({
      data,
      context,
    }): Promise<{
      ok: boolean;
      error?: "not_found" | "insufficient_credits" | "failed";
      state?: MemoryBookDesignState;
    }> => {
      const book = await ownedBook(context, data.bookId);
      if (!book || !data.purchaseKey) return { ok: false, error: "not_found" };

      const db = await admin();
      const { memoryBookTariffs } = await import("@/lib/pricing/tariffs.server");
      const price = (await memoryBookTariffs()).generation_pack;
      const { data: result, error } = await db.rpc("purchase_memory_book_generations", {
        _user_id: context.userId,
        _book_id: data.bookId,
        _stage: data.stage,
        _price: price,
        _generations: MEMORY_BOOK_PACK_GENERATIONS,
        _purchase_key: data.purchaseKey,
      });
      const payload = (result ?? {}) as { ok?: boolean; error?: string };
      if (error || !payload.ok) {
        return {
          ok: false,
          error: payload.error === "insufficient_credits" ? "insufficient_credits" : "failed",
        };
      }
      const fresh = await ownedBook(context, data.bookId);
      return { ok: true, state: fresh ? await buildState(fresh) : undefined };
    },
  );

/** Confirms one saved variant as the cover or the leaf of this book. */
export const selectMemoryBookDesign = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { bookId: string; designId: string }) => ({
    bookId: String(input?.bookId ?? "").slice(0, 64),
    designId: String(input?.designId ?? "").slice(0, 64),
  }))
  .handler(
    async ({ data, context }): Promise<{ ok: boolean; state?: MemoryBookDesignState }> => {
      const book = await ownedBook(context, data.bookId);
      if (!book) return { ok: false };
      const db = await admin();
      const { data: design } = await db
        .from("memory_book_designs")
        .select("id, stage")
        .eq("id", data.designId)
        .eq("book_id", data.bookId)
        .eq("user_id", context.userId)
        .maybeSingle();
      if (!design) return { ok: false };
      const stage = toStage((design as unknown as Row).stage);
      await patchBook(data.bookId, {
        [stage === "cover" ? "selected_cover_id" : "selected_leaf_id"]: data.designId,
      });
      const fresh = await ownedBook(context, data.bookId);
      return { ok: true, state: fresh ? await buildState(fresh) : undefined };
    },
  );

/** Moves this book between the cover stage and the leaf stage. */
export const setMemoryBookStage = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { bookId: string; stage: string }) => ({
    bookId: String(input?.bookId ?? "").slice(0, 64),
    stage: toStage(input?.stage),
  }))
  .handler(async ({ data, context }): Promise<{ ok: boolean; state?: MemoryBookDesignState }> => {
    const book = await ownedBook(context, data.bookId);
    if (!book) return { ok: false };
    await patchBook(data.bookId, { design_stage: data.stage });
    const fresh = await ownedBook(context, data.bookId);
    return { ok: true, state: fresh ? await buildState(fresh) : undefined };
  });

export interface MemoryBookLibraryItem {
  path: string;
  url: string;
}

/**
 * The ready-made designs Project Joy offers for this stage: the ones kept in
 * the new shared area first, plus anything still stored in the older area.
 */
export const listMemoryBookLibrary = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { stage: string }) => ({ stage: toStage(input?.stage) }))
  .handler(async ({ data }): Promise<{ items: MemoryBookLibraryItem[] }> => {
    const db = await admin();
    const items: MemoryBookLibraryItem[] = [];

    // ---- new shared area ----
    const { readyDesignPrefix, hiddenReadyDesignPaths } = await import("./ready-designs.functions");
    // Designs taken out of the library are no longer offered as a new choice.
    const hidden = await hiddenReadyDesignPaths(data.stage);
    const { MEMORY_BOOK_R2_BUCKET } = await import("./storage.server");
    const { data: placed } = await db
      .from("storage_placements")
      .select("object_key, created_at")
      .eq("role", "primary")
      .eq("status", "present")
      .like("object_key", `${readyDesignPrefix(data.stage)}%`)
      .order("created_at", { ascending: false })
      .limit(100);
    for (const raw of ((placed ?? []) as unknown as Row[])) {
      const key = text(raw.object_key);
      if (!key || hidden.has(key)) continue;
      const url = await signed(MEMORY_BOOK_R2_BUCKET, key);
      if (url) items.push({ path: key, url });
    }

    // ---- older area, kept readable ----
    const { data: files } = await db.storage
      .from(MEMORY_BOOK_LIBRARY_BUCKET)
      .list(data.stage, { limit: 100, sortBy: { column: "created_at", order: "desc" } });
    for (const file of files ?? []) {
      if (!file?.name) continue;
      const path = `${data.stage}/${file.name}`;
      if (hidden.has(path)) continue;
      const url = await signed(MEMORY_BOOK_LIBRARY_BUCKET, path);
      if (url) items.push({ path, url });
    }
    return { items };
  });

/** Attaches a chosen ready-made design to THIS Memory Book and selects it. */
export const chooseMemoryBookLibraryDesign = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { bookId: string; stage: string; path: string; target?: string }) => ({
    bookId: String(input?.bookId ?? "").slice(0, 64),
    stage: toStage(input?.stage),
    path: String(input?.path ?? "").slice(0, 400),
    target: input?.target === "back" ? ("back" as const) : ("front" as const),
  }))
  .handler(async ({ data, context }): Promise<{ ok: boolean; state?: MemoryBookDesignState }> => {
    const book = await ownedBook(context, data.bookId);
    if (!book) return { ok: false };
    // The chosen picture stays one single shared file; the book only points
    // at it. New library designs live in the shared area, older ones stay put.
    const { readyDesignPrefix, hiddenReadyDesignPaths } = await import("./ready-designs.functions");
    const { MEMORY_BOOK_R2_BUCKET } = await import("./storage.server");
    const shared = data.path.startsWith(readyDesignPrefix(data.stage));
    if (!shared && !data.path.startsWith(`${data.stage}/`)) return { ok: false };
    // A design taken out of the library cannot be chosen anew.
    const hidden = await hiddenReadyDesignPaths(data.stage);
    if (hidden.has(data.path)) return { ok: false };

    const db = await admin();
    const { data: inserted } = await db
      .from("memory_book_designs")
      .insert({
        book_id: data.bookId,
        user_id: context.userId,
        stage: data.stage,
        source: "library",
        bucket: shared ? MEMORY_BOOK_R2_BUCKET : MEMORY_BOOK_LIBRARY_BUCKET,
        path: data.path,
      })
      .select("id")
      .maybeSingle();
    const designId = inserted ? String((inserted as unknown as Row).id) : null;
    if (designId) {
      // A back-cover choice never touches the front cover selection.
      await patchBook(
        data.bookId,
        data.target === "back"
          ? { back_cover_design_id: designId, back_cover_overridden: true }
          : { [data.stage === "cover" ? "selected_cover_id" : "selected_leaf_id"]: designId },
      );
    }
    const fresh = await ownedBook(context, data.bookId);
    return { ok: Boolean(designId), state: fresh ? await buildState(fresh) : undefined };
  });

/**
 * Chooses the background of the BACK cover. An empty design id gives the back
 * cover back to the front cover, so it follows every later front change again.
 */
export const setMemoryBookBackCoverDesign = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { bookId: string; designId?: string | null }) => ({
    bookId: String(input?.bookId ?? "").slice(0, 64),
    designId: input?.designId ? String(input.designId).slice(0, 64) : null,
  }))
  .handler(async ({ data, context }): Promise<{ ok: boolean; state?: MemoryBookDesignState }> => {
    const book = await ownedBook(context, data.bookId);
    if (!book) return { ok: false };

    if (data.designId) {
      const db = await admin();
      const { data: design } = await db
        .from("memory_book_designs")
        .select("id")
        .eq("id", data.designId)
        .eq("book_id", data.bookId)
        .eq("user_id", context.userId)
        .maybeSingle();
      if (!design) return { ok: false };
      await patchBook(data.bookId, {
        back_cover_design_id: data.designId,
        back_cover_overridden: true,
      });
    } else {
      await patchBook(data.bookId, {
        back_cover_design_id: null,
        back_cover_overridden: false,
      });
    }
    const fresh = await ownedBook(context, data.bookId);
    return { ok: true, state: fresh ? await buildState(fresh) : undefined };
  });
