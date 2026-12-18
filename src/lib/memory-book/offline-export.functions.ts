import { customerBookAccess } from "./admin-extension";
import type { HoldKind } from "@/lib/content-marking/hold";
// Prepares the downloadable offline package of ONE completed Memory Book.
//
// This only READS the book: nothing is written, changed or deleted, and no
// package file is ever stored on Project Joy. The browser assembles the ZIP
// from the plan returned here.

import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

import {
  offlineLeafOrder,
  offlineRowToPage,
  offlineText as text,
  type OfflineInlineFile,
  type OfflinePackageFile,
  type OfflinePackagePlan,
  type Row,
} from "./offline-package";

const SIGNED_SECONDS = 60 * 60 * 6;

export type OfflinePlanResult =
  | { ok: true; plan: OfflinePackagePlan }
  | { ok: false; error: "not_available" | "missing_asset"; asset?: string; hold?: HoldKind };

/** Thrown when a file the finished book shows cannot be resolved. */
class MissingAsset extends Error {
  constructor(readonly asset: string) {
    super("missing_asset");
  }
}

/** Thrown when a file may not leave yet: a required AI content marking is missing under enforcement. */
class ReleaseHeld extends Error {
  constructor(readonly asset: string, readonly kind: HoldKind) {
    super("release_held");
  }
}

/**
 * Records safe diagnostics of a failed or cancelled offline download: stage,
 * category, HTTP status and asset identifier only. Never links or keys.
 */
export const reportOfflineExportIssue = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: {
    bookId: string;
    stage: string;
    category: string;
    status?: number;
    asset?: string;
    target?: string;
  }) => ({
    bookId: String(input.bookId).slice(0, 64),
    stage: String(input.stage).slice(0, 32),
    category: String(input.category).slice(0, 48),
    status: typeof input.status === "number" ? input.status : undefined,
    asset: input.asset ? String(input.asset).slice(0, 120) : undefined,
    target: input.target ? String(input.target).slice(0, 48) : undefined,
  }))
  .handler(async ({ data, context }) => {
    console.warn(
      "[memory-book-offline-export]",
      JSON.stringify({ ...data, userId: context.userId, at: new Date().toISOString() }),
    );
    return { ok: true };
  });

export const buildMemoryBookOfflinePlan = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { bookId: string }) => ({ bookId: String(input.bookId).slice(0, 64) }))
  .handler(async ({ data, context }): Promise<OfflinePlanResult> => {
    const { supabase, userId } = context;

    const { data: ownRow } = await supabase
      .from("memory_book_projects")
      .select("id, status, retention_expires_at")
      .eq("user_id", userId)
      .eq("id", data.bookId)
      .maybeSingle();
    const { lifecycleAccess } = await import("./recovery-access.server");
    if (!ownRow || !(await lifecycleAccess(data.bookId)).allowed)
      return { ok: false, error: "not_available" };
    try {
      return { ok: true, plan: await buildPlan(data.bookId, userId, false, true) };
    } catch (error) {
      if (error instanceof ReleaseHeld) {
        // The package is whole or it is not made: no file is ever silently left out.
        console.warn("[memory-book-offline-export] release_held", data.bookId, error.asset, error.kind);
        return { ok: false, error: "not_available", hold: error.kind };
      }
      if (error instanceof MissingAsset) {
        console.warn("[memory-book-offline-export] missing_asset", data.bookId, error.asset);
        return { ok: false, error: "missing_asset", asset: error.asset };
      }
      throw error;
    }
  });

// `forRelease` is true only for the customer's ZIP download: each file then passes the release
// check for AI content marking (the marked copy when one is recorded; family photos and other
// material without a recorded AI origin always pass). Physical verification never uses it.
async function buildPlan(bookId: string, userId: string, recoveryVerification = false, forRelease = false): Promise<OfflinePackagePlan> {
  const data = { bookId };
  {
    const marking = forRelease ? await import("@/lib/content-marking/products.server") : null;
    const gate = marking ? await marking.openReleaseGate() : null;
    // The file that is really packaged is the completed copy of the book's package; the marking
    // made for the finished book belongs to that file.
    const located = gate?.active ? await (await import("./storage-package.server")).packageResolver(bookId) : null;
    /** The address to package for one stored file; null when the file itself cannot be resolved. */
    async function releaseUrl(bucket: string, path: string, asset: string): Promise<string | null> {
      if (marking && gate?.active) {
        // Inside the package a file is a part of a composed page: machine-readable markings
        // only; the page and the package's opening page carry the visible disclosure.
        const release = await gate.release({ key: marking.contentKeys.bookFile(path), file: located ? located(bucket, path) : { bucket, path }, use: "component" }, { process: false });
        if (!release.allowed) throw new ReleaseHeld(asset, release.hold ?? "delayed");
        if (release.marked) return marking.signMarkedCopy(release.file, SIGNED_SECONDS);
      }
      const { memoryBookFileUrl } = await import("./storage.server");
      return memoryBookFileUrl(bucket, path, SIGNED_SECONDS, data.bookId, recoveryVerification);
    }

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const db = supabaseAdmin;

    const { data: bookRow } = await db
      .from("memory_book_projects")
      .select("*")
      .eq("id", data.bookId)
      .eq("user_id", userId)
      .maybeSingle();
    if (!bookRow) throw new MissingAsset("book");
    const book = bookRow as Row;

    const internalPages = Number(book.internal_pages ?? 0);
    const leaves = Number(book.leaves ?? 0) || Math.ceil(internalPages / 2);

    const files: OfflinePackageFile[] = [];
    const inline: OfflineInlineFile[] = [];
    const known = new Map<string, string>();
    let counter = 0;
    let inlineCounter = 0;

    /** Adds one stored file to the package and returns its local address. */
    async function localCopy(
      bucket: string | null,
      path: string | null,
      asset: string,
    ): Promise<string | null> {
      if (!bucket || !path) return null;
      const key = `${bucket}/${path}`;
      const cached = known.get(key);
      if (cached) return cached;
      const url = await releaseUrl(bucket, path, asset);
      if (!url) throw new MissingAsset(asset);
      const ext = path.includes(".") ? path.slice(path.lastIndexOf(".")) : "";
      const name = `${String(++counter).padStart(3, "0")}${ext}`;
      files.push({ name, url, asset });
      const local = `book-files/${name}`;
      known.set(key, local);
      return local;
    }

    /** Small mask files travel inside the data itself. */
    async function inlineCopy(bucket: string, path: string, asset: string): Promise<string | null> {
      const signedUrl = await releaseUrl(bucket, path, asset);
      if (!signedUrl) throw new MissingAsset(asset);
      const token = `__JOY_INLINE_${++inlineCounter}__`;
      inline.push({
        token,
        url: signedUrl,
        asset,
        mime: path.endsWith(".svg") ? "image/svg+xml" : "image/png",
      });
      return token;
    }

    // ---- pages (front cover 0, internal 1..n, back cover -1) ----
    const { data: pageRows } = await db
      .from("memory_book_pages")
      .select("*")
      .eq("book_id", data.bookId)
      .eq("user_id", userId)
      .order("page_index", { ascending: true });

    const pages: Record<number, ReturnType<typeof offlineRowToPage>> = {};
    for (const raw of ((pageRows ?? []) as unknown as Row[])) {
      const index = Number(raw.page_index);
      if (index < -1 || index > internalPages) continue;
      const page = offlineRowToPage(raw);
      const bg = await localCopy(
        text(raw.background_bucket) || null,
        text(raw.background_path) || null,
        `page-background:${index}`,
      );
      if (bg) page.backgroundUrl = bg;
      pages[index] = page;
    }

    // ---- photos and videos ----
    const { data: matRows } = await db
      .from("memory_book_materials")
      .select("id, kind, bucket, path, file_name, size_bytes, duration_seconds, created_at")
      .eq("book_id", data.bookId)
      .eq("user_id", userId)
      .order("created_at", { ascending: true });

    const materials = [];
    const usedMaterials = new Set<string>();
    for (const page of Object.values(pages)) {
      for (const slot of page.slots) if (slot.materialId) usedMaterials.add(slot.materialId);
      if (page.videoMaterialId) usedMaterials.add(page.videoMaterialId);
    }
    const foundMaterials = new Set<string>();
    for (const raw of ((matRows ?? []) as unknown as Row[])) {
      if (!usedMaterials.has(String(raw.id))) continue;
      const asset = `${raw.kind === "video" ? "video" : "photo"}:${String(raw.id)}`;
      const url = await localCopy(text(raw.bucket), text(raw.path), asset);
      if (!url) throw new MissingAsset(asset);
      foundMaterials.add(String(raw.id));
      materials.push({
        id: String(raw.id),
        kind: raw.kind === "video" ? "video" : "photo",
        url,
        fileName: text(raw.file_name),
        durationSeconds: raw.duration_seconds === null ? null : Number(raw.duration_seconds),
        sizeBytes: raw.size_bytes === null ? null : Number(raw.size_bytes),
        createdAt: text(raw.created_at),
      });
    }

    // A material shown in the book but no longer on record is never skipped.
    for (const id of usedMaterials) if (!foundMaterials.has(id)) throw new MissingAsset(`material:${id}`);

    // ---- decorations actually placed on the pages ----
    const used = new Set<string>();
    for (const page of Object.values(pages))
      for (const item of page.decorations) used.add(item.decorationId);

    const library = [];
    if (used.size) {
      const { data: decRows } = await db
        .from("memory_book_decorations")
        .select("id, name, category, bucket, path, file_type, recolorable, enabled, sort_order, created_at")
        .in("id", [...used]);
      for (const raw of ((decRows ?? []) as unknown as Row[])) {
        library.push({
          id: String(raw.id),
          name: text(raw.name),
          category: text(raw.category),
          url:
            raw.file_type === "svg"
              ? await inlineCopy(text(raw.bucket), text(raw.path), `decoration:${String(raw.id)}`)
              : await localCopy(text(raw.bucket), text(raw.path), `decoration:${String(raw.id)}`),
          fileType: raw.file_type === "svg" ? "svg" : "png",
          recolorable: raw.recolorable === true,
          enabled: raw.enabled !== false,
          sortOrder: Number(raw.sort_order ?? 0),
          path: text(raw.path),
          createdAt: text(raw.created_at),
        });
      }
    }

    // ---- cover / leaf backgrounds ----
    const { data: designRows } = await db
      .from("memory_book_designs")
      .select("id, stage, bucket, path")
      .eq("book_id", data.bookId);
    const designs = new Map<string, Row>();
    for (const raw of ((designRows ?? []) as unknown as Row[])) designs.set(String(raw.id), raw);
    const selectedIds = [book.selected_cover_id, book.selected_leaf_id, book.back_cover_design_id].filter((id): id is string => typeof id === "string" && !designs.has(id));
    if (selectedIds.length) {
      const { data: extra } = await db.from("memory_book_designs").select("id, stage, bucket, path").in("id", selectedIds);
      for (const raw of (extra ?? []) as Row[]) designs.set(String(raw.id), raw);
    }

    const pick = async (id: unknown, role: string) => {
      if (typeof id !== "string" || !id) return null;
      const row = designs.get(id);
      if (!row) throw new MissingAsset(`design:${role}:${id}`);
      return await localCopy(text(row.bucket), text(row.path), `design:${role}:${id}`);
    };
    const coverUrl = await pick(book.selected_cover_id, "cover");
    const leafBackgroundUrl = await pick(book.selected_leaf_id, "leaf");
    const backCoverUrl =
      book.back_cover_overridden === true
        ? // Same fallback as the viewer: a separately chosen back cover whose
          // record no longer exists is shown as the front cover, not an error.
          (typeof book.back_cover_design_id === "string" && designs.has(book.back_cover_design_id)
            ? ((await pick(book.back_cover_design_id, "back")) ?? coverUrl)
            : coverUrl)
        : coverUrl;

    // ---- background music ----
    let musicUrl: string | null = null;
    if (book.music_source === "library") {
      musicUrl = await localCopy(
        text(book.music_track_bucket),
        text(book.music_track_path),
        "music:library",
      );
    } else if (book.music_source === "created" && typeof book.music_variant_id === "string") {
      const { data: variant } = await db
        .from("memory_book_music_variants")
        .select("id, bucket, path")
        .eq("id", book.music_variant_id)
        .maybeSingle();
      if (!variant) throw new MissingAsset(`music:${book.music_variant_id}`);
      musicUrl = await localCopy(
        text((variant as Row).bucket),
        text((variant as Row).path),
        `music:${book.music_variant_id}`,
      );
    }

    // The visible AI disclosure of the packaged book, one per composed page.
    let aiDisclosure: Awaited<ReturnType<typeof import("./ai-disclosure.server").bookAiDisclosure>> = null;
    if (gate?.active) {
      try {
        aiDisclosure = await (await import("./ai-disclosure.server")).bookAiDisclosure(data.bookId, userId);
      } catch {
        throw new ReleaseHeld("ai_disclosure", "delayed");
      }
    }
    return {
        aiDisclosed: Boolean(aiDisclosure?.pages.length),
        dataJson: JSON.stringify({
          ...(aiDisclosure ? { aiDisclosure } : {}),
          pages,
          order: offlineLeafOrder(book.leaf_order, leaves),
          materials,
          library,
          coverUrl,
          backCoverUrl,
          leafBackgroundUrl,
          musicUrl,
          musicEnabled: book.music_enabled !== false,
          musicVolume: Number(book.music_volume ?? 0.35),
        }),
        files,
        inline,
    };
  }
}

/**
 * Read-only proof that every file a completed book shows still physically
 * exists: each signed address is asked for its first byte. Nothing is written.
 */
export async function verifyCompletedBookAssets(
  bookId: string,
  userId: string,
  options: { recoveryVerification?: boolean } = {},
): Promise<{ ok: true; files: number } | { ok: false; asset: string }> {
  let plan: OfflinePackagePlan;
  try {
    plan = await buildPlan(bookId, userId, options.recoveryVerification === true);
  } catch (error) {
    if (error instanceof MissingAsset) return { ok: false, asset: error.asset };
    throw error;
  }
  const items = [...plan.files.map((f) => ({ url: f.url, asset: f.asset })), ...plan.inline.map((f) => ({ url: f.url, asset: f.asset }))];
  let missing: string | null = null;
  let index = 0;
  async function worker() {
    while (missing === null && index < items.length) {
      const item = items[index++];
      if (!item) break;
      let okFile = false;
      for (let attempt = 0; attempt < 2 && !okFile; attempt++) {
        try {
          const res = await fetch(item.url, { headers: { Range: "bytes=0-0" } });
          okFile = res.status === 200 || res.status === 206;
          await res.body?.cancel().catch(() => undefined);
        } catch {
          okFile = false;
        }
      }
      if (!okFile) missing = item.asset;
    }
  }
  await Promise.all(Array.from({ length: Math.min(6, items.length) }, () => worker()));
  return missing === null ? { ok: true, files: items.length } : { ok: false, asset: missing };
}
