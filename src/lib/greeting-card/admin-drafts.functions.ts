import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const DRAFT_BUCKET = "user-card-drafts";
const CATALOG_BUCKET = "catalog-images";

export type UserDraftRow = {
  id: string;
  user_id: string | null;
  user_email: string | null;
  prompt: string;
  greeting_text: string;
  keywords: string[];
  created_at: string;
  image_url: string | null;
  deleted_at: string | null;
  purge_after: string | null;
};

/**
 * Copies ONLY the image of a user draft into the catalogue drafts area
 * (a draft catalog background). No prompt, email, date or other user
 * metadata is carried over. The original draft stays untouched.
 */
export const addUserDraftToCatalog = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { draftId: string }) => {
    if (!input?.draftId) throw new Error("draftId is required");
    return { draftId: input.draftId };
  })
  .handler(async ({ data, context }) => {
    await assertAdmin(context as never);
    const { data: row, error } = await context.supabase
      .from("user_card_drafts")
      .select("id, storage_bucket, storage_path, source_card_id")
      .eq("id", data.draftId)
      .is("deleted_at", null)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!row) throw new Error("draft_not_found");

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    // Reads the draft at its recorded provider (legacy bucket or R2).
    const cf = await import("@/lib/storage/customer-files.server");
    const bytes = await cf.readCustomerFile(row.storage_bucket ?? DRAFT_BUCKET, row.storage_path);
    if (!bytes) throw new Error("download_failed");

    const ext = (row.storage_path.split(".").pop() || "png").toLowerCase().replace(/[^a-z0-9]/g, "");
    const targetPath = `${crypto.randomUUID()}.${ext}`;
    const contentType = `image/${ext === "jpg" ? "jpeg" : ext}`;

    const upload = await supabaseAdmin.storage
      .from(CATALOG_BUCKET)
      .upload(targetPath, bytes, { contentType, upsert: false });
    if (upload.error) throw new Error(upload.error.message);

    const { data: asset, error: assetErr } = await supabaseAdmin
      .from("media_assets")
      .insert({
        asset_type: "image",
        purpose: "catalog_background",
        storage_bucket: CATALOG_BUCKET,
        storage_path: targetPath,
        mime_type: contentType,
        file_size: bytes.byteLength,
        visibility: "public",
        processing_status: "ready",
        moderation_status: "approved",
        // Which card this picture was copied from (an identifier only, no customer data): the
        // durable proof of its origin for AI content marking, should the origin record be lost.
        ...(row.source_card_id ? { metadata: { source_card_id: String(row.source_card_id) } } : {}),
      })
      .select("id")
      .single();
    if (assetErr) {
      await supabaseAdmin.storage.from(CATALOG_BUCKET).remove([targetPath]);
      throw new Error(assetErr.message);
    }
    // Origin record for AI content marking: an unchanged copy of a card's picture. It takes the
    // origin recorded for that card; without such a record it stays unknown.
    {
      const marking = await import("@/lib/content-marking/library.server");
      const { contentKeys } = await import("@/lib/content-marking/products.server");
      await marking.noteLibraryItem(contentKeys.catalogAsset(String(asset.id)), {
        how: "copy", operationKey: `catalog:asset:${asset.id}`, media: "image", actor: context.userId,
        source: row.source_card_id ? contentKeys.card(String(row.source_card_id)) : null,
      });
    }

    const { data: bg, error: bgErr } = await supabaseAdmin
      .from("catalog_backgrounds")
      .insert({
        internal_name: `Imported background ${targetPath.slice(0, 8)}`,
        status: "draft",
        primary_media_asset_id: asset.id,
        thumbnail_media_asset_id: asset.id,
      })
      .select("id")
      .single();
    if (bgErr) throw new Error(bgErr.message);

    return { ok: true as const, backgroundId: bg.id };
  });

/** Administrator-only list of cards users rejected. Never public. */
export const listUserDrafts = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { deleted?: boolean } | undefined) => ({ deleted: input?.deleted === true }))
  .handler(async ({ context, data }): Promise<UserDraftRow[]> => {
    await assertAdmin(context as never);
    let query = context.supabase
      .from("user_card_drafts")
      .select("id, user_id, user_email, prompt, greeting_text, keywords, created_at, storage_bucket, storage_path, deleted_at, purge_after")
      .is("permanently_deleted_at", null)
      .is("restored_to_card_id", null)
      .order("created_at", { ascending: false })
      .limit(300);
    query = data.deleted ? query.not("deleted_at", "is", null) : query.is("deleted_at", null);
    const { data: rows, error } = await query;
    if (error) throw new Error(error.message);

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    return Promise.all(
      (rows ?? []).map(async (r) => {
        const cf = await import("@/lib/storage/customer-files.server");
        const signed = { data: { signedUrl: await cf.signedCustomerUrl(r.storage_bucket ?? DRAFT_BUCKET, r.storage_path, 60 * 60 * 6) } };
        return {
          id: r.id,
          user_id: r.user_id,
          user_email: r.user_email,
          prompt: r.prompt,
          greeting_text: r.greeting_text,
          keywords: r.keywords ?? [],
          created_at: r.created_at,
          image_url: signed.data?.signedUrl ?? null,
          deleted_at: r.deleted_at,
          purge_after: r.purge_after,
        } satisfies UserDraftRow;
      }),
    );
  });

async function assertAdmin(context: { supabase: { rpc: (fn: never, args: never) => Promise<{ data: unknown }> }; userId: string }) {
  const { data } = await (context.supabase as unknown as {
    rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown }>;
  }).rpc("staff_section", { _section: "user_drafts", _user_id: context.userId });
  if (data !== true) throw new Error("forbidden");
}

/** Explicit retirement only. Physical deletion belongs to verified cleanup. */
export const deleteUserDraft = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { draftId: string }) => {
    if (!input?.draftId) throw new Error("draftId is required");
    return { draftId: input.draftId };
  })
  .handler(async ({ data, context }) => {
    await assertAdmin(context as never);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: count, error } = await supabaseAdmin.rpc("retire_card_drafts", { _ids: [data.draftId], _actor: context.userId });
    if (error) throw new Error(error.message);
    return { ok: true as const, deleted: count };
  });

/**
 * Bulk delete scoped strictly to the User Drafts section: only rows in
 * user_card_drafts and only files inside the user-card-drafts bucket.
 * No other catalogue, draft, or media storage is touched.
 */
export const deleteAllUserDrafts = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context as never);
    const { data: rows, error } = await context.supabase
      .from("user_card_drafts")
      .select("id").is("deleted_at", null);
    if (error) throw new Error(error.message);
    if (!rows || rows.length === 0) return { ok: true as const, deleted: 0 };

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: count, error: retireError } = await supabaseAdmin.rpc("retire_card_drafts", { _ids: rows.map((r) => r.id), _actor: context.userId });
    if (retireError) throw new Error(retireError.message);
    return { ok: true as const, deleted: count };
  });

export const purgeUserDraft = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { draftId: string; confirm: string }) => {
    if (!input?.draftId || input.confirm !== "DELETE") throw new Error("confirmation_required");
    return input;
  })
  .handler(async ({ data, context }) => {
    await assertAdmin(context as never);
    const { data: row, error } = await context.supabase.from("user_card_drafts").select("user_id").eq("id", data.draftId).maybeSingle();
    if (error) throw new Error(error.message);
    if (!row) throw new Error("draft_not_found");
    const { adminManualPurge } = await import("@/lib/cleanup/manual.server");
    return adminManualPurge({ type: "card_draft", id: data.draftId, actorUserId: context.userId, affectedUserId: row.user_id, allowBeforeRetention: false, auditAction: "purge_card_draft", auditEntityType: "user_card_draft" });
  });