import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

import {
  MEMORY_BOOK_DECORATIONS_BUCKET,
  toCategory,
  type MemoryBookDecoration,
} from "./decorations";

// The shared library is managed only from Admin → Website design
// (src/lib/site-design/library.server.ts). This file only reads it for the
// Memory Book editor.

type Row = Record<string, unknown>;

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

async function admin() {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}

const COLUMNS =
  "id, name, category, bucket, path, file_type, recolorable, enabled, sort_order, created_at, deleted_at, superseded_at";

/** SVG files stay scalable: the stored file itself is served, never a raster copy. */
async function toDecoration(row: Row): Promise<MemoryBookDecoration> {
  // The file may live in the working area or still in the older storage; the
  // shared helper knows both and always returns a short-lived read address.
  const { memoryBookFileUrl } = await import("./storage.server");
  const url = await memoryBookFileUrl(
    text(row.bucket) || MEMORY_BOOK_DECORATIONS_BUCKET,
    text(row.path),
    60 * 60 * 12,
  );
  return {
    id: String(row.id),
    name: text(row.name),
    category: toCategory(row.category),
    url,
    fileType: row.file_type === "svg" ? "svg" : row.file_type === "webp" ? "webp" : "png",
    recolorable: row.recolorable === true,
    enabled: row.enabled === true,
    sortOrder: Number(row.sort_order ?? 0),
    path: text(row.path),
    createdAt: text(row.created_at),
    // Removed from the library or replaced by a newer version: still drawn
    // where it is already placed, never offered for a new placement.
    ...(row.deleted_at || row.superseded_at ? { retired: true } : {}),
  };
}

/**
 * Decorations for the Memory Book editor: the ones a customer may choose now,
 * plus the earlier versions this customer's own pages already use (marked
 * `retired`), so a library edit or deletion never changes a placed decoration.
 */
export const listMemoryBookDecorations = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ decorations: MemoryBookDecoration[] }> => {
    const db = await admin();
    const { data } = await db
      .from("memory_book_decorations")
      .select(COLUMNS)
      .eq("enabled", true)
      .is("deleted_at", null)
      .is("superseded_at", null)
      .order("sort_order", { ascending: true })
      .order("created_at", { ascending: true });
    const rows = (data ?? []) as unknown as Row[];

    const shown = new Set(rows.map((r) => String(r.id)));
    const used = new Set<string>();
    const { data: pages } = await db
      .from("memory_book_pages")
      .select("decorations")
      .eq("user_id", context.userId)
      .limit(3000);
    for (const page of (pages ?? []) as unknown as Row[]) {
      for (const item of Array.isArray(page.decorations) ? page.decorations : []) {
        const id = (item as { decorationId?: unknown } | null)?.decorationId;
        if (typeof id === "string" && /^[0-9a-f-]{36}$/i.test(id) && !shown.has(id)) used.add(id);
      }
    }
    if (used.size) {
      const { data: earlier } = await db
        .from("memory_book_decorations")
        .select(COLUMNS)
        .eq("enabled", true)
        .in("id", [...used].slice(0, 300));
      for (const row of (earlier ?? []) as unknown as Row[]) {
        if (row.deleted_at || row.superseded_at) rows.push(row);
      }
    }

    const out: MemoryBookDecoration[] = [];
    for (const row of rows) out.push(await toDecoration(row));
    return { decorations: out };
  });
