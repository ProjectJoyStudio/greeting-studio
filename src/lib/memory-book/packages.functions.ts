import { customerBookAccess } from "./admin-extension";
import { createServerFn } from "@tanstack/react-start";
import { purchasedStorageExpiry } from "./dashboard-classification";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  CREDIT_EURO_CENTS,
  CREDIT_MAX,
  CREDIT_MIN,
  EXTRA_LEAF_STANDARD,
  EXTRA_LEAF_VIDEO,
  EXTRA_STORAGE_MONTH,
  EXTRA_STORAGE_WEEK,
  findPackage,
} from "./packages";

export interface MemoryBookProject {
  id: string;
  /** Confirmed purchase ledger, never inferred from included retention. */
  purchasedStorageExpiresAt?: string | null;
  packageCode: string;
  leaves: number;
  internalPages: number;
  videoCapacity: number;
  creditsSpent: number;
  status: string;
  expiresAt: string;
  createdAt: string;
  completedAt: string | null;
  retentionExpiresAt: string | null;
  /** Where the customer stopped working, used by Continue. */
  lastView: "design" | "materials" | "pages" | "music" | null;
  lastPage: number | null;
}

/** The customer's own purchased Memory Books, newest first. */
export const listMemoryBooks = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ books: MemoryBookProject[]; storageEvidenceUnavailable: boolean }> => {
    const { data, error } = await context.supabase
      .from("memory_book_projects")
      .select("id, package_code, leaves, internal_pages, video_capacity, credits_spent, status, expires_at, created_at, completed_at, retention_expires_at, last_view, last_page")
      .eq("user_id", context.userId)
      .order("created_at", { ascending: false });
    if (error) throw new Error("memory_book_list_failed");
    const rows = (data ?? []) as Record<string, unknown>[];
    const { data: purchases, error: purchaseError } = await context.supabase
      .from("memory_book_storage_purchases")
      .select("book_id, service, new_expires_at")
      .eq("user_id", context.userId)
      .eq("service", "completed");
    const { lifecycleAccess } = await import("./recovery-access.server");
    const access = new Map(await Promise.all(rows.filter(r => r.status === "completed").map(async r => [String(r.id), await lifecycleAccess(String(r.id))] as const)));
    return {
      storageEvidenceUnavailable: Boolean(purchaseError),
      books: rows.filter(r => !access.has(String(r.id)) || access.get(String(r.id))?.state === "active").map((r) => ({
        id: String(r.id),
        purchasedStorageExpiresAt: purchaseError ? null : purchasedStorageExpiry(
          (purchases ?? []).filter((p) => p.book_id === r.id),
        ),
        packageCode: String(r.package_code),
        leaves: Number(r.leaves ?? 0),
        internalPages: Number(r.internal_pages ?? 0),
        videoCapacity: Number(r.video_capacity ?? 0),
        creditsSpent: Number(r.credits_spent ?? 0),
        status: String(r.status ?? "active"),
        expiresAt: String(r.expires_at ?? ""),
        createdAt: String(r.created_at ?? ""),
        completedAt: typeof r.completed_at === "string" ? r.completed_at : null,
        retentionExpiresAt:
          access.get(String(r.id))?.expiresAt ?? (typeof r.retention_expires_at === "string" ? r.retention_expires_at : null),
        lastView:
          r.last_view === "materials" || r.last_view === "pages" || r.last_view === "design"
            ? r.last_view
            : null,
        lastPage: Number(r.last_page) > 0 ? Number(r.last_page) : null,
      })),
    };
  });

/** True only when this book belongs to the signed-in customer and was paid for. */
export const getMemoryBookAccess = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { bookId?: string | null }) => ({
    bookId: String(input?.bookId ?? "").slice(0, 64) || null,
  }))
  .handler(async ({ data, context }): Promise<{ allowed: boolean; book: MemoryBookProject | null }> => {
    if (!data.bookId) return { allowed: false, book: null };
    const { data: row } = await context.supabase
      .from("memory_book_projects")
      .select("id, package_code, leaves, internal_pages, video_capacity, credits_spent, status, expires_at, created_at, completed_at, retention_expires_at, last_view, last_page")
      .eq("user_id", context.userId)
      .eq("id", data.bookId)
      .maybeSingle();
    if (!row) return { allowed: false, book: null };
    const r = row as Record<string, unknown>;
    const { lifecycleAccess } = await import("./recovery-access.server");
    const access = await lifecycleAccess(String(r.id));
    return {
      allowed: Number(r.credits_spent ?? 0) > 0 && access.allowed,
      book: {
        id: String(r.id),
        packageCode: String(r.package_code),
        leaves: Number(r.leaves ?? 0),
        internalPages: Number(r.internal_pages ?? 0),
        videoCapacity: Number(r.video_capacity ?? 0),
        creditsSpent: Number(r.credits_spent ?? 0),
        status: String(r.status ?? "active"),
        expiresAt: String(r.expires_at ?? ""),
        createdAt: String(r.created_at ?? ""),
        completedAt: typeof r.completed_at === "string" ? r.completed_at : null,
        retentionExpiresAt:
          access.expiresAt,
        lastView:
          r.last_view === "materials" || r.last_view === "pages" || r.last_view === "design"
            ? r.last_view
            : null,
        lastPage: Number(r.last_page) > 0 ? Number(r.last_page) : null,
      },
    };
  });

/**
 * Buys exactly one Memory Book package with the credits the customer already
 * has. The database locks the wallet and keys the purchase, so a double click
 * or a repeated request can never charge twice or create a second book.
 */
export const purchaseMemoryBookPackage = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { packageCode: string; purchaseKey: string }) => ({
    packageCode: String(input?.packageCode ?? ""),
    purchaseKey: String(input?.purchaseKey ?? "").slice(0, 64),
  }))
  .handler(
    async ({
      data,
      context,
    }): Promise<{ ok: boolean; error?: "unknown_package" | "insufficient_credits" | "failed"; bookId?: string; balance?: number }> => {
      const pkg = findPackage(data.packageCode);
      if (!pkg || !data.purchaseKey) return { ok: false, error: "unknown_package" };

      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      // The price is whatever the administrator has saved right now; a price
      // saved later never changes anything already bought.
      const { memoryBookTariffs } = await import("@/lib/pricing/tariffs.server");
      const { packageTariffKey } = await import("@/lib/pricing/tariffs");
      const prices = await memoryBookTariffs();
      const priceKey = packageTariffKey(pkg.code);
      const { data: result, error } = await supabaseAdmin.rpc("purchase_memory_book_package", {
        _user_id: context.userId,
        _package_code: pkg.code,
        _price: priceKey ? prices[priceKey] : pkg.credits,
        _leaves: pkg.leaves,
        _pages: pkg.internalPages,
        _videos: pkg.videos,
        _purchase_key: data.purchaseKey,
      });
      const payload = (result ?? {}) as {
        ok?: boolean;
        error?: string;
        book_id?: string;
        balance?: number;
      };
      if (error || !payload.ok) {
        return {
          ok: false,
          error: payload.error === "insufficient_credits" ? "insufficient_credits" : "failed",
          balance: payload.balance,
        };
      }
      return { ok: true, bookId: payload.book_id, balance: payload.balance };
    },
  );

/**
 * Registers the intent to buy credits. No payment provider is connected yet,
 * so the order stays unpaid: no credits and no first-purchase gift are added
 * until a real provider confirms the payment through `confirm_credit_purchase`.
 */
export const startCreditPurchase = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { credits: number }) => ({
    credits: Math.round(Number(input?.credits ?? 0)),
  }))
  .handler(
    async ({
      data,
      context,
    }): Promise<{ ok: boolean; orderId?: string; paymentReady: false; error?: string }> => {
      const credits = data.credits;
      if (!Number.isFinite(credits) || credits < CREDIT_MIN || credits > CREDIT_MAX) {
        return { ok: false, paymentReady: false, error: "invalid_amount" };
      }
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const { data: row, error } = await supabaseAdmin
        .from("credit_purchase_orders")
        .insert({
          user_id: context.userId,
          credits,
          amount_cents: credits * CREDIT_EURO_CENTS,
          status: "pending",
        })
        .select("id")
        .maybeSingle();
      if (error) return { ok: false, paymentReady: false, error: "failed" };
      return { ok: true, orderId: (row as { id: string } | null)?.id, paymentReady: false };
    },
  );

/** Whether the customer's next confirmed payment would still earn the +4 gift. */
export const getFirstPurchaseGiftStatus = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ eligible: boolean }> => {
    const { count } = await context.supabase
      .from("credit_purchase_orders")
      .select("id", { count: "exact", head: true })
      .eq("user_id", context.userId)
      .eq("status", "paid");
    return { eligible: (count ?? 0) === 0 };
  });

/**
 * Adds paid storage time to ONE Memory Book. The extra time is always added on
 * top of the book's current expiry date, the charge is keyed so a repeated
 * click cannot pay twice, and it never counts as spending on creating the book.
 */
export const extendMemoryBookStorage = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { bookId: string; days: number; extendKey: string }) => ({
    bookId: String(input?.bookId ?? "").slice(0, 64),
    days: Number(input?.days ?? 0) === 30 ? 30 : 7,
    extendKey: String(input?.extendKey ?? "").slice(0, 64),
  }))
  .handler(
    async ({
      data,
      context,
    }): Promise<{
      ok: boolean;
      error?: "insufficient_credits" | "not_found" | "failed";
      expiresAt?: string;
      balance?: number;
    }> => {
      // DEPRECATED: replaced by purchaseMemoryBookStorage (storage-offers.functions),
      // which validates the book state and uses the Admin storage prices.
      if (data.bookId || !data.bookId) return { ok: false, error: "failed" };
      const { memoryBookTariffs } = await import("@/lib/pricing/tariffs.server");
      const prices = await memoryBookTariffs();
      const price = data.days === 30 ? prices.storage_month : prices.storage_week;
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const { data: result, error } = await supabaseAdmin.rpc("extend_memory_book_storage", {
        _user_id: context.userId,
        _book_id: data.bookId,
        _days: data.days,
        _price: price,
        _extend_key: data.extendKey,
      });
      const payload = (result ?? {}) as {
        ok?: boolean;
        error?: string;
        expires_at?: string;
        balance?: number;
      };
      if (error || !payload.ok) {
        return {
          ok: false,
          error:
            payload.error === "insufficient_credits"
              ? "insufficient_credits"
              : payload.error === "not_found"
                ? "not_found"
                : "failed",
          balance: payload.balance,
        };
      }
      return { ok: true, expiresAt: payload.expires_at, balance: payload.balance };
    },
  );

/**
 * Adds exactly ONE additional leaf to an existing Memory Book. The database
 * locks the book and the wallet and keys the purchase, so a double click, a
 * refresh or a repeated request can never charge twice or add two leaves.
 * A standard leaf never changes video capacity; the video leaf adds exactly
 * one slot and never beyond the book limit of five.
 */
export const purchaseMemoryBookExtraLeaf = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { bookId: string; kind: "standard" | "video"; purchaseKey: string }) => ({
    bookId: String(input?.bookId ?? "").slice(0, 64),
    kind: input?.kind === "video" ? ("video" as const) : ("standard" as const),
    purchaseKey: String(input?.purchaseKey ?? "").slice(0, 64),
  }))
  .handler(
    async ({
      data,
      context,
    }): Promise<{
      ok: boolean;
      error?: "insufficient_credits" | "max_leaves" | "max_videos" | "not_found" | "failed";
      leaves?: number;
      internalPages?: number;
      videoCapacity?: number;
      balance?: number;
    }> => {
      if (!data.bookId || !data.purchaseKey) return { ok: false, error: "failed" };
      const { memoryBookTariffs: leafTariffs } = await import("@/lib/pricing/tariffs.server");
      const leafPrices = await leafTariffs();
      const price =
        data.kind === "video" ? leafPrices.extra_leaf_video : leafPrices.extra_leaf_standard;
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const { data: result, error } = await supabaseAdmin.rpc(
        "purchase_memory_book_extra_leaf",
        {
          _user_id: context.userId,
          _book_id: data.bookId,
          _kind: data.kind,
          _price: price,
          _purchase_key: data.purchaseKey,
        },
      );
      const payload = (result ?? {}) as {
        ok?: boolean;
        error?: string;
        leaves?: number;
        internal_pages?: number;
        video_capacity?: number;
        balance?: number;
      };
      if (error || !payload.ok) {
        const known = ["insufficient_credits", "max_leaves", "max_videos", "not_found"] as const;
        const code = known.find((k) => k === payload.error);
        return { ok: false, error: code ?? "failed", balance: payload.balance };
      }
      return {
        ok: true,
        leaves: payload.leaves,
        internalPages: payload.internal_pages,
        videoCapacity: payload.video_capacity,
        balance: payload.balance,
      };
    },
  );
