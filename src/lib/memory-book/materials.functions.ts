import { customerBookAccess } from "./admin-extension";
import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

import {
  MEMORY_BOOK_MATERIALS_BUCKET,
  MEMORY_BOOK_R2_BUCKET,
  MEMORY_BOOK_SOURCE_VIDEO_MAX_SECONDS,
  canAcceptAsFinished,
  type MemoryBookMaterial,
  type MemoryBookMaterialKind,
} from "./materials";

type Row = Record<string, unknown>;

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function kindOf(value: unknown): MemoryBookMaterialKind {
  return value === "video" ? "video" : "photo";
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
    .select("id, status, expires_at, retention_expires_at, credits_spent, storage_version")
    .eq("user_id", context.userId)
    .eq("id", bookId)
    .maybeSingle();
  if (!data || Number(data.credits_spent ?? 0) <= 0 || !customerBookAccess({ status: String(data.status), expires_at: data.expires_at, retention_expires_at: data.retention_expires_at })) return null;
  return data;
}

async function listOf(bookId: string, userId: string): Promise<MemoryBookMaterial[]> {
  const db = await admin();
  const { loadVideoClassification, classifyVideoMaterial } = await import("./material-classification.server");
  const classification = await loadVideoClassification(db, bookId, userId);
  const { data } = await db
    .from("memory_book_materials")
    .select("id, kind, bucket, path, file_name, size_bytes, duration_seconds, created_at, prepared_from_material_id, accepted_finished_at")
    .eq("book_id", bookId)
    .eq("user_id", userId)
    .order("created_at", { ascending: true });
  const rows = (data ?? []) as unknown as Row[];
  const out: MemoryBookMaterial[] = [];
  for (const row of rows) {
    const { memoryBookFileUrl } = await import("./storage.server");
    const url = await memoryBookFileUrl(text(row.bucket), text(row.path), 60 * 60, bookId);
    if (!url) continue;
    out.push({
      id: String(row.id),
      kind: kindOf(row.kind),
      url,
      fileName: text(row.file_name),
      durationSeconds: row.duration_seconds == null ? null : Number(row.duration_seconds),
      sizeBytes: row.size_bytes == null ? null : Number(row.size_bytes),
      createdAt: text(row.created_at),
      ...classifyVideoMaterial({ id: String(row.id), prepared_from_material_id: row.prepared_from_material_id, accepted_finished_at: row.accepted_finished_at }, classification),
    });
  }
  return out;
}

/** Everything already uploaded for this exact Memory Book. */
export const loadMemoryBookMaterials = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { bookId: string }) => ({
    bookId: String(input?.bookId ?? "").slice(0, 64),
  }))
  .handler(
    async ({ data, context }): Promise<{ ok: boolean; materials: MemoryBookMaterial[] }> => {
      const book = await ownedBook(context, data.bookId);
      if (!book) return { ok: false, materials: [] };
      return { ok: true, materials: await listOf(data.bookId, context.userId) };
    },
  );

/**
 * Registers one already uploaded file as material of THIS book. Repeating the
 * same call for the same stored file never creates a second record.
 */
export const registerMemoryBookMaterial = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    (input: {
      bookId: string;
      kind: string;
      path: string;
      storage?: string;
      fileName?: string;
      mimeType?: string;
      sizeBytes?: number;
      durationSeconds?: number | null;
    }) => ({
      bookId: String(input?.bookId ?? "").slice(0, 64),
      kind: kindOf(input?.kind),
      path: String(input?.path ?? "").slice(0, 400),
      storage:
        input?.storage === MEMORY_BOOK_R2_BUCKET
          ? MEMORY_BOOK_R2_BUCKET
          : MEMORY_BOOK_MATERIALS_BUCKET,
      fileName: String(input?.fileName ?? "").slice(0, 200),
      mimeType: String(input?.mimeType ?? "").slice(0, 120),
      sizeBytes: Number(input?.sizeBytes ?? 0),
      durationSeconds:
        input?.durationSeconds == null ? null : Number(input.durationSeconds),
    }),
  )
  .handler(
    async ({
      data,
      context,
    }): Promise<{
      ok: boolean;
      error?: "not_found" | "too_long" | "failed" | "r2_missing" | "r2_verification" | "size_mismatch" | "database";
      materials: MemoryBookMaterial[];
    }> => {
      const book = await ownedBook(context, data.bookId);
      if (!book) return { ok: false, error: "not_found", materials: [] };
      // The file must live inside this customer's own book folder.
      const inR2 = data.storage === MEMORY_BOOK_R2_BUCKET;
      const prefixes = inR2
        ? [
            // The tested video area.
            `memory-book/${context.userId}/${data.bookId}/`,
            // The shared customer address used by the storage layer.
            `users/${context.userId}/memory-book/${data.bookId}/`,
          ]
        : [`${context.userId}/${data.bookId}/`];
      if (!prefixes.some((prefix) => data.path.startsWith(prefix))) {
        return { ok: false, error: "not_found", materials: [] };
      }
      if (
        data.kind === "video" &&
        data.durationSeconds != null &&
        data.durationSeconds > MEMORY_BOOK_SOURCE_VIDEO_MAX_SECONDS
      ) {
        return { ok: false, error: "too_long", materials: [] };
      }

      // Nothing counts as uploaded before the file is really there.
      if (inR2) {
        const { storageFor } = await import("@/lib/storage/registry.server");
        const checked = await storageFor("primary")?.check(data.path);
        if (checked?.state === "missing") return { ok: false, error: "r2_missing", materials: [] };
        if (checked?.state !== "exists") {
          console.error("Memory Book material verification", { category: "r2_verification", status: checked?.status ?? null });
          return { ok: false, error: "r2_verification", materials: [] };
        }
        if (checked.info.sizeBytes <= 0 || checked.info.sizeBytes !== data.sizeBytes) return { ok: false, error: "size_mismatch", materials: [] };
      }

      const db = await admin();
      const { data: existing, error: lookupError } = await db
        .from("memory_book_materials")
        .select("id")
        .eq("bucket", data.storage)
        .eq("path", data.path)
        .maybeSingle();

      if (lookupError) return { ok: false, error: "database", materials: [] };

      if (!existing) {
        const { error } = await db.from("memory_book_materials").insert({
          book_id: data.bookId,
          user_id: context.userId,
          kind: data.kind,
          bucket: data.storage,
          path: data.path,
          file_name: data.fileName || null,
          mime_type: data.mimeType || null,
          size_bytes: data.sizeBytes || null,
          duration_seconds: data.durationSeconds,
        });
        if (error) return { ok: false, error: "database", materials: [] };
      }

      // Photos and new source videos stored in the working area also get their
      // independent reserve copy. It can never undo or delay the customer's
      // successful upload.
      if (inR2) {
        const { protectObject } = await import("@/lib/storage/backup.server");
        await protectObject(data.path);
      }


      return { ok: true, materials: await listOf(data.bookId, context.userId) };
    },
  );

/** Removes exactly one material of THIS book, and nothing else. */
export const removeMemoryBookMaterial = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { bookId: string; materialId: string }) => ({
    bookId: String(input?.bookId ?? "").slice(0, 64),
    materialId: String(input?.materialId ?? "").slice(0, 64),
  }))
  .handler(
    async ({ data, context }): Promise<{ ok: boolean; materials: MemoryBookMaterial[] }> => {
      const book = await ownedBook(context, data.bookId);
      if (!book) return { ok: false, materials: [] };

      const db = await admin();
      if (book.storage_version !== 2) return { ok: false, materials: await listOf(data.bookId, context.userId) };
      const { data: row } = await db
        .from("memory_book_materials")
        .select("id, bucket, path")
        .eq("id", data.materialId)
        .eq("book_id", data.bookId)
        .eq("user_id", context.userId)
        .maybeSingle();
      if (!row) return { ok: true, materials: await listOf(data.bookId, context.userId) };

      const record = row as unknown as Row;
      const { isWorkingObject, pageDependencyIds } = await import("./storage-policy");
      // Existing/historical objects are never permanently removed by this order.
      if (!isWorkingObject(context.userId, data.bookId, text(record.path))) return { ok: false, materials: await listOf(data.bookId, context.userId) };
      const { data: pages, error: pageError } = await db.from("memory_book_pages").select("slots, video_material_id").eq("book_id", data.bookId).eq("user_id", context.userId);
      const { data: jobs, error: jobError } = await db.from("memory_book_video_jobs").select("source_material_id, fragments").eq("book_id", data.bookId).eq("user_id", context.userId).in("status", ["submitting", "queued", "running", "ready", "finalizing"]);
      if (pageError || jobError || pageDependencyIds((pages ?? []) as Row[]).materials.has(data.materialId) || (jobs ?? []).some(job => job.source_material_id === data.materialId || (Array.isArray(job.fragments) && job.fragments.some(fragment => fragment && typeof fragment === "object" && "sourceId" in fragment && fragment.sourceId === data.materialId)))) return { ok: false, materials: await listOf(data.bookId, context.userId) };
      const { storageOperation } = await import("./storage-package.server");
      if (await storageOperation(data.bookId)) return { ok: false, materials: await listOf(data.bookId, context.userId) };
      const { storageFor } = await import("@/lib/storage/registry.server");
      const { deleteExactObjectVersions } = await import("@/lib/storage/transfer.server");
      const { writePlacement } = await import("@/lib/storage/backup.server");
      try {
        for (const role of ["primary", "backup"] as const) {
          const adapter = storageFor(role); if (!adapter) throw new Error("storage_not_configured");
          await deleteExactObjectVersions(adapter, text(record.path));
          await writePlacement(text(record.path), adapter.id, { role, status: "deleted", verifiedAt: null, lastError: null });
        }
      } catch { return { ok: false, materials: await listOf(data.bookId, context.userId) }; }
      const { error: deleteError } = await db
        .from("memory_book_materials")
        .delete()
        .eq("id", data.materialId)
        .eq("user_id", context.userId);
      if (deleteError) return { ok: false, materials: await listOf(data.bookId, context.userId) };

      return { ok: true, materials: await listOf(data.bookId, context.userId) };
    },
  );

/**
 * Marks one existing uploaded source video of THIS book as finished, as-is.
 * No processing, no copy, no storage change — only a durable flag.
 */
export const acceptMemoryBookVideoAsFinished = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { bookId: string; materialId: string }) => ({
    bookId: String(input?.bookId ?? "").slice(0, 64),
    materialId: String(input?.materialId ?? "").slice(0, 64),
  }))
  .handler(
    async ({ data, context }): Promise<{ ok: boolean; error?: "not_found" | "too_long" | "failed"; materials: MemoryBookMaterial[] }> => {
      const book = await ownedBook(context, data.bookId);
      if (!book) return { ok: false, error: "not_found", materials: [] };
      const db = await admin();
      const { data: row, error } = await db
        .from("memory_book_materials")
        .select("id, kind, duration_seconds, prepared_from_material_id, accepted_finished_at")
        .eq("id", data.materialId)
        .eq("book_id", data.bookId)
        .eq("user_id", context.userId)
        .maybeSingle();
      if (error) return { ok: false, error: "failed", materials: [] };
      if (!row || row.kind !== "video") return { ok: false, error: "not_found", materials: [] };
      if (row.accepted_finished_at == null) {
        if (!canAcceptAsFinished(row.duration_seconds == null ? null : Number(row.duration_seconds))) {
          return { ok: false, error: "too_long", materials: [] };
        }
        const { error: upd } = await db
          .from("memory_book_materials")
          .update({ accepted_finished_at: new Date().toISOString() })
          .eq("id", data.materialId)
          .eq("book_id", data.bookId)
          .eq("user_id", context.userId);
        if (upd) return { ok: false, error: "failed", materials: [] };
      }
      return { ok: true, materials: await listOf(data.bookId, context.userId) };
    },
  );
