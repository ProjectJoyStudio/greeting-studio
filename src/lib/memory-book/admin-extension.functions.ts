import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { adminExtensionInput, type AdminExtensionResult } from "./admin-extension";

export const adminExtendMemoryBook = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(adminExtensionInput)
  .handler(async ({ data, context }): Promise<AdminExtensionResult> => {
    const { data: authorized } = await context.supabase.rpc("is_full_admin", { _user_id: context.userId });
    if (authorized !== true) return { ok: false, error: "forbidden" };
    const { supabaseAdmin: db } = await import("@/integrations/supabase/client.server");
    const { data: book } = await db.from("memory_book_projects").select("user_id,status,expires_at,retention_expires_at").eq("id", data.bookId).maybeSingle();
    if (!book) return { ok: false, error: "not_found" };
    const { data: prior } = await db.from("memory_book_admin_extensions").select("id").eq("request_key", data.requestKey).maybeSingle();
    let verified = false;
    if (book.status === "completed" && !prior) {
      if (!book.retention_expires_at || Date.parse(book.retention_expires_at) <= Date.now()) return { ok: false, error: "expired" };
      const { verifyCompletedBookAssets } = await import("./offline-export.functions");
      try { verified = (await verifyCompletedBookAssets(data.bookId, book.user_id)).ok; }
      catch { return { ok: false, error: "assets_unavailable" }; }
      if (!verified) return { ok: false, error: "assets_unavailable" };
    }
    const { data: result, error } = await db.rpc("admin_extend_memory_book", {
      _actor: context.userId, _book: data.bookId, _request: data.requestKey,
      _period: data.period, _reason: data.reason, _confirm: data.confirm,
      _expected: data.expected as never, _assets_verified: verified,
    });
    if (error) return { ok: false, error: "failed" };
    return result as unknown as AdminExtensionResult;
  });
