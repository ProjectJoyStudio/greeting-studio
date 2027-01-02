// Server-side helpers for the shared Project Joy music library.
//
// A library track may live in the older storage or in the working area. The
// browser cannot address the working area itself, so it asks here for a
// short-lived playable link and the server answers for both locations.

import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const PLAY_SECONDS = 60 * 60 * 12;

/** Short-lived playable links for stored audio, wherever each file lives. */
export const resolveMusicUrls = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { items?: { bucket: string | null; path: string | null }[] }) => ({
    items: (input?.items ?? []).slice(0, 200).map((item) => ({
      bucket: typeof item?.bucket === "string" ? item.bucket.slice(0, 120) : null,
      path: typeof item?.path === "string" ? item.path.slice(0, 400) : null,
    })),
  }))
  .handler(async ({ data, context }): Promise<{ urls: (string | null)[] }> => {
    const { memoryBookFileUrl } = await import("@/lib/memory-book/storage.server");
    const { pvgSignedUrl, pvgR2PathAllowed } = await import("@/lib/personal-video/storage.server");
    const urls: (string | null)[] = [];
    for (const item of data.items) {
      if (!item.bucket || !item.path || item.path.includes("..")) { urls.push(null); continue; }
      // Both locations require an exact visible track, even for music staff.
      // RLS already allows inactive tracks only to the granted music section.
      if (item.bucket === "music-library" || (item.bucket === "r2" && item.path.startsWith("system/music/"))) {
        const track = await context.supabase.from("music_tracks").select("id")
          .eq("storage_bucket", item.bucket).eq("storage_path", item.path).limit(1).maybeSingle();
        if (track.error || !track.data) { urls.push(null); continue; }
        urls.push(await memoryBookFileUrl(item.bucket, item.path, PLAY_SECONDS));
        continue;
      }
      // New Create Card order music must not inherit the generic shared-library
      // signer. RLS, the exact stored reference and the order deadline all apply.
      if (item.bucket === "r2" && item.path?.includes("/standard-card/")) {
        const operation = await context.supabase.from("music_generation_operations").select("order_id,storage_bucket,storage_path").eq("owner_user_id", context.userId).eq("storage_bucket", item.bucket).eq("storage_path", item.path).eq("status", "succeeded").maybeSingle();
        const order = operation.data?.order_id
          ? await context.supabase.from("user_card_attempt_sessions").select("purge_after").eq("id", operation.data.order_id).eq("user_id", context.userId).maybeSingle()
          : { data: null, error: null };
        if (operation.error || order.error || !operation.data || !order.data || (order.data.purge_after && Date.parse(order.data.purge_after) <= Date.now())) {
          urls.push(null);
          continue;
        }
        const { signedCustomerUrl } = await import("@/lib/storage/customer-files.server");
        urls.push(await signedCustomerUrl(operation.data.storage_bucket, operation.data.storage_path, 600));
        continue;
      }
      if (item.bucket === "r2" && item.path && (item.path.includes("/live-card/") && item.path.includes("/source/music-") || item.path.includes("/memory-book/") && item.path.includes("/music-"))) {
        const operation = await context.supabase.from("music_generation_operations").select("product,product_order_id,storage_bucket,storage_path,files_deleted_at").eq("owner_user_id", context.userId).eq("storage_bucket", item.bucket).eq("storage_path", item.path).eq("status", "succeeded").maybeSingle();
        if (operation.error || !operation.data?.storage_bucket || !operation.data.storage_path || operation.data.files_deleted_at) { urls.push(null); continue; }
        const { productDeadline } = await import("./operations.server");
        const op = operation.data;
        if (!op.storage_bucket || !op.storage_path) { urls.push(null); continue; }
        const deadline = await productDeadline(context.userId, op.product as "live_cards" | "memory_book", op.product_order_id);
        if (deadline && Date.parse(deadline) <= Date.now()) { urls.push(null); continue; }
        if (op.product === "memory_book" && op.product_order_id) {
          const { lifecycleAccess } = await import("@/lib/memory-book/recovery-access.server");
          if (!(await lifecycleAccess(op.product_order_id)).allowed) { urls.push(null); continue; }
          urls.push(await memoryBookFileUrl(op.storage_bucket, op.storage_path, 600, op.product_order_id));
        } else {
          const { signedCustomerUrl } = await import("@/lib/storage/customer-files.server");
          urls.push(await signedCustomerUrl(op.storage_bucket, op.storage_path, 600));
        }
        continue;
      }
      // Customer-uploaded PVG music in R2: only the owner's own files are signed.
      if (item.bucket === "r2" && item.path && pvgR2PathAllowed(item.path)) {
        const projectId = item.path.split("/")[3];
        const project = projectId ? await context.supabase.from("pvg_projects").select("id,purge_after,permanently_deleted")
          .eq("id", projectId).eq("user_id", context.userId).maybeSingle() : null;
        if (!project?.data || project.error || project.data.permanently_deleted || (project.data.purge_after && Date.parse(project.data.purge_after) <= Date.now())) {
          urls.push(null); continue;
        }
        urls.push(await pvgSignedUrl(item.bucket, item.path, PLAY_SECONDS, { userId: context.userId, projectId }));
        continue;
      }
      // No generic privileged R2 fallback. Legacy customer recordings/music
      // keep their existing storage RLS, including owner and staff permissions.
      if (item.bucket === "r2") { urls.push(null); continue; }
      const { data: signed, error } = await context.supabase.storage.from(item.bucket).createSignedUrl(item.path, PLAY_SECONDS);
      urls.push(error ? null : signed?.signedUrl ?? null);
    }
    return { urls };
  });

/**
 * Removes exactly one stored library audio file, wherever it lives. Deletion
 * stays per area: a reserve copy keeps its own independent life.
 */
export const removeLibraryMusicFile = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { bucket?: string; path?: string }) => ({
    bucket: String(input?.bucket ?? "").slice(0, 120),
    path: String(input?.path ?? "").slice(0, 400),
  }))
  .handler(async ({ data, context }): Promise<{ ok: boolean }> => {
    const { data: isAdmin } = await context.supabase.rpc("staff_section", { _section: "music",
      _user_id: context.userId,
    });
    if (isAdmin !== true) return { ok: false };
    if (!data.bucket || !data.path) return { ok: false };
    // Order files belong exclusively to the verified Create Card cleanup path.
    if (data.bucket === "r2" && (data.path.includes("/standard-card/") || data.path.includes("/live-card/") || data.path.includes("/memory-book/"))) return { ok: false };
    const { memoryBookFileRemove } = await import("@/lib/memory-book/storage.server");
    await memoryBookFileRemove(data.bucket, data.path);
    return { ok: true };
  });
