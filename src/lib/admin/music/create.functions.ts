// ---------------------------------------------------------------------------
// Admin — creating music for the EXISTING Project Joy Music Library.
//
// A created composition is only a draft. It becomes a normal library track
// exclusively when an administrator explicitly publishes it. Nothing here
// touches customer credits or any Memory Book.
// ---------------------------------------------------------------------------

import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { MEMORY_BOOK_R2_BUCKET } from "@/lib/memory-book/materials";
import { musicBriefSchema } from "@/lib/music/operations";

type Row = Record<string, unknown>;

async function admin() {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}

async function isEditor(userId: string): Promise<boolean> {
  const db = await admin();
  const { data } = await db.rpc("staff_section", { _section: "music", _user_id: userId });
  return data === true;
}

async function signed(bucket: string, path: string): Promise<string | null> {
  const { memoryBookFileUrl } = await import("@/lib/memory-book/storage.server");
  return await memoryBookFileUrl(bucket, path, 60 * 60 * 6);
}

/** The track identity carried inside a working-area music address. */
function trackIdFromKey(path: string): string | null {
  const name = path.split("/").pop() ?? "";
  const id = name.split(".")[0] ?? "";
  return /^[0-9a-f-]{36}$/i.test(id) ? id : null;
}

export interface AdminMusicDraft {
  id: string;
  title: string;
  prompt: string;
  category: string;
  durationSeconds: number;
  url: string | null;
  createdAt: string;
  kind: string;
  language: string | null;
  generated: boolean;
}

async function listDrafts(): Promise<AdminMusicDraft[]> {
  const db = await admin();
  const { data, error } = await db
    .from("admin_music_drafts")
    .select("id, title, prompt, category, duration_seconds, bucket, path, created_at, kind, language, music_operation_id")
    .is("published_track_id", null)
    .is("discarded_at", null)
    .order("created_at", { ascending: false });
  if (error) throw new Error("music_drafts_unavailable");
  const out: AdminMusicDraft[] = [];
  for (const raw of (data ?? []) as unknown as Row[]) {
    out.push({
      id: String(raw.id),
      title: String(raw.title ?? ""),
      prompt: String(raw.prompt ?? ""),
      category: String(raw.category ?? "background"),
      durationSeconds: Number(raw.duration_seconds ?? 0),
      url: await signed(String(raw.bucket ?? ""), String(raw.path ?? "")),
      createdAt: String(raw.created_at ?? ""),
      kind: String(raw.kind ?? "instrumental"),
      language: typeof raw.language === "string" ? raw.language : null,
      generated: Boolean(raw.music_operation_id),
    });
  }
  return out;
}

/** Every created composition still waiting for an administrator's decision. */
export const listAdminMusicDrafts = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ ok: boolean; drafts: AdminMusicDraft[] }> => {
    if (!(await isEditor(context.userId))) return { ok: false, drafts: [] };
    return { ok: true, drafts: await listDrafts() };
  });

/** Compatibility entry point: new Admin generations use the durable four-model chain. */
export const createAdminMusic = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => {
    const parsed = input as { requestKey?: string; brief?: unknown };
    if (!parsed.requestKey || !/^[0-9a-f-]{36}$/i.test(parsed.requestKey)) throw new Error("music_request_key_required");
    return { requestKey: parsed.requestKey, brief: musicBriefSchema.parse(parsed.brief) };
  })
  .handler(async ({ data, context }) => {
    const { data: permitted } = await context.supabase.rpc("staff_section", { _section: "music", _user_id: context.userId });
    if (permitted !== true) throw new Error("forbidden");
    const { beginMusic } = await import("@/lib/music/operations.server");
    return { ok: true, operationId: await beginMusic(context.userId, "admin", null, data.requestKey, data.brief, null), drafts: await listDrafts() };
  });

/**
 * Publishes one approved draft into the EXISTING Project Joy Music Library.
 * The same shared `music_tracks` library is used; no second library exists.
 */
export const publishAdminMusicDraft = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { draftId: string; title?: string; category?: string; distributionRightsConfirmed?: boolean }) => ({
    draftId: String(input?.draftId ?? "").slice(0, 64),
    title: String(input?.title ?? "").slice(0, 120),
    category: String(input?.category ?? "").slice(0, 40),
    distributionRightsConfirmed: input?.distributionRightsConfirmed === true,
  }))
  .handler(
    async ({
      data,
      context,
    }): Promise<{ ok: boolean; error?: "forbidden" | "failed"; drafts: AdminMusicDraft[] }> => {
      if (!(await isEditor(context.userId))) return { ok: false, error: "forbidden", drafts: [] };
      const db = await admin();
      const { data: draftRow } = await db
        .from("admin_music_drafts")
        .select("id, title, category, bucket, path, duration_seconds, published_track_id, music_operation_id, discarded_at")
        .eq("id", data.draftId)
        .maybeSingle();
      const draft = (draftRow ?? null) as Row | null;
      if (!draft || draft.published_track_id || draft.discarded_at || (draft.music_operation_id && !data.distributionRightsConfirmed)) {
        return { ok: false, error: "failed", drafts: await listDrafts() };
      }

      if (draft.music_operation_id) {
        const published = await db.rpc("publish_music_operation_draft", { _actor: context.userId, _draft_id: data.draftId, _title: data.title, _category: data.category, _rights: data.distributionRightsConfirmed });
        if (published.error || !published.data) throw new Error(published.error?.message ?? "music_publish_failed");
        await (await import("@/lib/music/library-origin.server")).noteLibraryTrack(String(published.data), { operationId: String(draft.music_operation_id), actor: context.userId });
        return { ok: true, drafts: await listDrafts() };
      }

      const { data: last } = await db
        .from("music_tracks")
        .select("sort_order")
        .order("sort_order", { ascending: false })
        .limit(1);
      const nextOrder =
        Number((last?.[0] as { sort_order?: number } | undefined)?.sort_order ?? 0) + 1;

      // A file already stored under its permanent shared address keeps that
      // address: the track simply takes the identity written in it.
      const keptId =
        String(draft.bucket ?? "") === MEMORY_BOOK_R2_BUCKET
          ? trackIdFromKey(String(draft.path ?? ""))
          : null;

      const { data: track, error } = await db
        .from("music_tracks")
        .insert({
          ...(keptId ? { id: keptId } : {}),
          title: data.title || String(draft.title ?? "Project Joy music"),
          category: data.category || String(draft.category ?? "background"),
          storage_bucket: String(draft.bucket ?? ""),
          storage_path: String(draft.path ?? ""),
          duration_seconds: Number(draft.duration_seconds ?? 0),
          sort_order: nextOrder,
        } as never)
        .select("id")
        .maybeSingle();
      if (error || !track) return { ok: false, error: "failed", drafts: await listDrafts() };
      await (await import("@/lib/music/library-origin.server")).noteLibraryTrack(String((track as Row).id), { actor: context.userId });

      await db
        .from("admin_music_drafts")
        .update({ published_track_id: String((track as Row).id), ...(draft.music_operation_id ? { distribution_rights_confirmed_at: new Date().toISOString() } : {}) } as never)
        .eq("id", data.draftId);

      return { ok: true, drafts: await listDrafts() };
    },
  );

/** Throws away a composition the administrator does not want. */
export const discardAdminMusicDraft = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { draftId: string }) => ({
    draftId: String(input?.draftId ?? "").slice(0, 64),
  }))
  .handler(
    async ({
      data,
      context,
    }): Promise<{ ok: boolean; error?: "forbidden"; drafts: AdminMusicDraft[] }> => {
      if (!(await isEditor(context.userId))) return { ok: false, error: "forbidden", drafts: [] };
      const db = await admin();
      const { data: draftRow } = await db
        .from("admin_music_drafts")
        .select("bucket, path, published_track_id, music_operation_id")
        .eq("id", data.draftId)
        .maybeSingle();
      const draft = (draftRow ?? null) as Row | null;
      if (draft?.music_operation_id && !draft.published_track_id) {
        // Generated drafts are logically discarded; do not report physical
        // deletion until the verified Admin-draft cleanup is implemented.
        const { error } = await db.from("admin_music_drafts").update({ discarded_at: new Date().toISOString() }).eq("id", data.draftId).is("published_track_id", null);
        if (error) throw new Error("music_discard_failed");
        return { ok: true, drafts: await listDrafts() };
      }
      if (draft && !draft.published_track_id) {
        // Removes exactly the one stored file, wherever it lives. A reserve
        // copy in the other area keeps its own independent life.
        const { memoryBookFileRemove } = await import("@/lib/memory-book/storage.server");
        await memoryBookFileRemove(String(draft.bucket ?? ""), String(draft.path ?? "")).catch(
          () => undefined,
        );
      }
      await db.from("admin_music_drafts").delete().eq("id", data.draftId);
      return { ok: true, drafts: await listDrafts() };
    },
  );
