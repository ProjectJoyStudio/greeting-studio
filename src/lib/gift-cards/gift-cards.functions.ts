// Gift card design library server functions. The public read needs no account
// and returns only published designs; every management function authorizes
// the caller on the server (Super Admin, or the one manage_gift_card_designs
// permission).
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { GreetingComposeResult } from "@/lib/greeting-card/cards.functions";
import {
  GIFT_AMOUNTS, GIFT_DESIGN_CATEGORY_MAX, GIFT_DESIGN_MAX_BYTES, GIFT_DESIGN_NAME_MAX, GIFT_GREETING_MAX, GIFT_KEYWORDS_MAX,
  NO_GIFT_DESIGN_RIGHTS, giftDesignErrorCode, readGiftGreetingFont, readGiftLayout,
  type GiftDesignAdmin, type GiftDesignCatalog, type GiftDesignErrorCode, type GiftDesignRemovalOutcome, type GiftDesignRights,
  type GiftPurchaseError, type GiftRedeemError, type GiftSaveError, type GiftShareError, type GiftShareState, type PurchasedGift, type SharedGift,
} from "./model";
import { GIFT_SHARE_LANGS } from "./share-message";
import type { GiftPictureExport } from "./final.server";

type Failure = { ok: false; code: GiftDesignErrorCode };
const failure = (err: unknown): Failure => ({ ok: false, code: giftDesignErrorCode(err instanceof Error ? err.message : "") });
const api = () => import("./designs.server");
const id = z.string().uuid();
const name = z.string().min(1).max(GIFT_DESIGN_NAME_MAX);
const category = z.string().max(GIFT_DESIGN_CATEGORY_MAX);

/** The designs customers may choose, and which one the store shows first. */
export const loadGiftCardDesigns = createServerFn({ method: "GET" }).handler(async (): Promise<GiftDesignCatalog> =>
  (await api()).giftDesignCatalog());

/** The caller's own rights, for showing or hiding the admin entry. */
export const loadMyGiftDesignRights = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<GiftDesignRights> => {
    try { return await (await api()).giftDesignRights(context.userId); } catch { return NO_GIFT_DESIGN_RIGHTS; }
  });

type ListResult = { ok: true; rights: GiftDesignRights; designs: GiftDesignAdmin[] } | Failure;

async function managed(userId: string, attempted: string, run?: (lib: Awaited<ReturnType<typeof api>>) => Promise<unknown>): Promise<ListResult> {
  try {
    const lib = await api();
    const rights = await lib.requireGiftDesigns(userId, attempted);
    if (run) await run(lib);
    return { ok: true, rights, designs: await lib.listGiftDesigns() };
  } catch (err) {
    return failure(err);
  }
}

export const loadGiftDesignsAdminFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => managed(context.userId, "view"));

export const uploadGiftDesignFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({
    name, category, role: z.enum(["front", "back"]).default("front"), dataBase64: z.string().min(8).max(Math.ceil(GIFT_DESIGN_MAX_BYTES / 3) * 4 + 8),
  }).parse(input))
  .handler(async ({ data, context }) => managed(context.userId, "upload", async (lib) => {
    const { bytesOfBase64 } = await import("@/lib/site-design/files.server");
    await lib.uploadGiftDesign(context.userId, { name: data.name, category: data.category, role: data.role, bytes: bytesOfBase64(data.dataBase64, GIFT_DESIGN_MAX_BYTES) });
  }));

export const updateGiftDesignFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => {
    const parsed = z.object({ id, name, category, layout: z.unknown() }).parse(input);
    return { id: parsed.id, name: parsed.name, category: parsed.category, layout: readGiftLayout(parsed.layout) };
  })
  .handler(async ({ data, context }) => managed(context.userId, "update", (lib) => lib.updateGiftDesign(context.userId, data.id, data)));

export const setGiftDesignPublishedFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ id, published: z.boolean() }).parse(input))
  .handler(async ({ data, context }) => managed(context.userId, data.published ? "publish" : "hide",
    (lib) => lib.setGiftDesignPublished(context.userId, data.id, data.published)));

export const setDefaultGiftDesignFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ id: id.nullable() }).parse(input))
  .handler(async ({ data, context }) => managed(context.userId, "default", (lib) => lib.setDefaultGiftDesign(context.userId, data.id)));

/** "Delete": hides a design gifts use, or permanently removes an unused one. Reports exactly what happened. */
export const deleteGiftDesignFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ id, confirmation: z.string().max(20) }).parse(input))
  .handler(async ({ data, context }): Promise<{ ok: true; outcome: GiftDesignRemovalOutcome; designs: GiftDesignAdmin[] } | Failure> => {
    try {
      const lib = await api();
      await lib.requireGiftDesigns(context.userId, "delete");
      const outcome = await (await import("./removal.server")).deleteGiftDesign(context.userId, data.id, data.confirmation);
      return { ok: true, outcome, designs: await lib.listGiftDesigns() };
    } catch (err) {
      return failure(err);
    }
  });

export type GiftDesignGrantRow = { userId: string; email: string | null; role: string; granted: boolean };

/** Super Admin only: who holds the library permission. */
export const loadGiftDesignGrantsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ ok: boolean; rows: GiftDesignGrantRow[] }> => {
    try {
      const lib = await api();
      if (!(await lib.giftDesignRights(context.userId)).superAdmin) return { ok: false, rows: [] };
      const rows = await lib.listGiftDesignGrants();
      return { ok: true, rows: rows.map((r) => ({ userId: r.userId, email: r.email, role: r.role, granted: r.permissions.length > 0 })) };
    } catch {
      return { ok: false, rows: [] };
    }
  });

/** Grants or revokes the library permission. Only a Super Admin, never for their own account. */
export const setGiftDesignGrantFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ userId: id, grant: z.boolean() }).parse(input))
  .handler(async ({ data, context }): Promise<{ ok: true } | Failure> => {
    try {
      const lib = await api();
      if (!(await lib.giftDesignRights(context.userId)).superAdmin) {
        await lib.audit(context.userId, "access_denied", null, null, { attempted: "grant", result: "refused" });
        throw new Error("forbidden");
      }
      if (data.userId === context.userId) throw new Error("self_grant");
      await lib.setGiftDesignGrant(context.userId, data.userId, data.grant);
      return { ok: true };
    } catch (err) {
      return failure(err);
    }
  });

// ---- Purchased gifts: every function is for the signed-in owner only ----

const gifts = () => import("./gifts.server");
/** What the owner may set on a gift: the front design, the greeting with its font, the editor's fields. Never the amount. */
const customization = z.object({
  designId: id.nullable(),
  greeting: z.object({ text: z.string().max(GIFT_GREETING_MAX), font: z.string().max(200).nullable() }),
  editor: z.object({ mode: z.enum(["manual", "keywords"]), text: z.string().max(GIFT_GREETING_MAX), keywords: z.string().max(GIFT_KEYWORDS_MAX) }),
});
type Customization = z.infer<typeof customization>;
const cleaned = (c: Customization) => ({
  designId: c.designId,
  // Only fonts of the shared library are stored; anything else falls back to the card's own font.
  greeting: { text: c.greeting.text.trim(), font: readGiftGreetingFont(c.greeting.font) },
  editor: c.editor,
});

/**
 * Buys the gift card for exactly its credit amount. purchaseKey is made once
 * per purchase attempt in the browser: repeating it never charges twice.
 */
export const purchaseGiftCardFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => customization.extend({
    amount: z.number().int().refine((n) => GIFT_AMOUNTS.some((a) => a === n)),
    purchaseKey: z.string().uuid(),
  }).parse(input))
  .handler(async ({ data, context }): Promise<{ ok: true; giftId: string; reused: boolean } | { ok: false; code: GiftPurchaseError; balance?: number }> => {
    try {
      // A gift is always bought without a greeting, whatever the request carries:
      // writing, generating and styling it open only for the purchased gift.
      return await (await gifts()).purchaseGift(context.userId, {
        designId: data.designId, greeting: { text: "", font: null }, editor: { mode: "manual", text: "", keywords: "" },
        amount: data.amount, purchaseKey: data.purchaseKey,
      });
    } catch (err) {
      console.error("Gift card purchase failed:", err);
      return { ok: false, code: "unavailable" };
    }
  });

/** The signed-in customer's own purchased gifts. */
export const loadMyGiftsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ ok: true; gifts: PurchasedGift[] } | { ok: false }> => {
    try {
      return { ok: true, gifts: await (await gifts()).listMyGifts(context.userId) };
    } catch (err) {
      console.error("Purchased gifts could not be read:", err);
      return { ok: false };
    }
  });

/** Saves the owner's customization of one purchased gift; the amount cannot be changed. */
export const saveGiftCustomizationFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => customization.extend({ id, revision: z.number().int().min(1), confirm: z.boolean().optional() }).parse(input))
  .handler(async ({ data, context }): Promise<{ ok: true; revision: number; customized: boolean } | { ok: false; code: GiftSaveError }> => {
    try {
      return await (await gifts()).saveGiftCustomization(context.userId, data.id, data.revision, cleaned(data), data.confirm === true);
    } catch (err) {
      console.error("Gift card customization was not saved:", err);
      return { ok: false, code: "unavailable" };
    }
  });

/**
 * Writes a greeting from keywords for one purchased gift. Refused unless the
 * signed-in customer owns that gift, so the gift card never reaches the
 * greeting writer before a purchase. The writer itself is the shared one
 * (greeting_cards.greeting_text, recorded under Create Card, no charge).
 */
export const composeGiftGreetingFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({
    giftId: id,
    keywords: z.array(z.string().max(GIFT_KEYWORDS_MAX)).max(20),
    language: z.string().min(2).max(5),
    attemptId: z.string().uuid(),
  }).parse(input))
  .handler(async ({ data, context }): Promise<GreetingComposeResult> => {
    try {
      if (!(await (await gifts()).ownsEditableGift(context.userId, data.giftId))) {
        return { ok: false, text: "", errorMessage: "not_configured" };
      }
      let budget = GIFT_KEYWORDS_MAX;
      const keywords: string[] = [];
      for (const raw of data.keywords) {
        const k = raw.trim().slice(0, Math.max(0, budget));
        if (!k) continue;
        budget -= k.length;
        keywords.push(k);
      }
      const { runQueuedJob } = await import("@/lib/generation-queue/queue.server");
      const { greetingFromJob } = await import("@/lib/greeting-card/greeting-compose.server");
      return greetingFromJob(await runQueuedJob({
        functionId: "greeting_cards.greeting_text",
        ownerId: context.userId,
        product: "create_card",
        subject: data.giftId,
        attemptId: data.attemptId,
        input: { keywords, language: data.language, occasion: "", product: "create_card", orderRef: data.giftId },
      }));
    } catch {
      return { ok: false, text: "", errorMessage: "provider_error" };
    }
  });

// ---- Sending a prepared gift ----

const sharing = () => import("./share.server");

/** «Подготовить к отправке»: freezes the saved gift and gives its one link. Repeating it changes and charges nothing. */
export const prepareGiftShareFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ id, revision: z.number().int().min(1), language: z.enum(GIFT_SHARE_LANGS) }).parse(input))
  .handler(async ({ data, context }): Promise<{ ok: true; share: GiftShareState } | { ok: false; code: GiftShareError }> => {
    try {
      // language = the buyer's website language now; it is saved with the gift for the sharing message.
      return await (await sharing()).prepareGiftShare(context.userId, data.id, data.revision, data.language);
    } catch (err) {
      console.error("Gift card was not prepared for sending:", err instanceof Error ? err.message : "error");
      return { ok: false, code: "unavailable" };
    }
  });

/**
 * The picture of the owner's prepared gift for download or sending. While AI content marking is
 * off it answers "browser" and nothing changes; otherwise the server's file is handed out.
 */
export const getGiftPictureExportFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ id, stored: z.boolean() }).parse(input))
  .handler(async ({ data, context }): Promise<GiftPictureExport> => {
    try {
      return await (await import("./final.server")).giftPictureExport(context.userId, data.id, data.stored);
    } catch (err) {
      console.error("Gift card picture was not released:", err instanceof Error ? err.message : "error");
      return { mode: "held", hold: null };
    }
  });

/** Saves the finished picture (artwork with its texts) the owner's browser drew, once per gift. */
export const storeGiftFinalPictureFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ id, imageBase64: z.string().min(1).max(17_000_000) }).parse(input))
  .handler(async ({ data, context }): Promise<{ ok: boolean }> => {
    try {
      return await (await import("./final.server")).storeGiftFinalPicture(context.userId, data.id, data.imageBase64);
    } catch (err) {
      console.error("Gift card picture was not saved:", err instanceof Error ? err.message : "error");
      return { ok: false };
    }
  });

/** redeemed = the gift was already activated; it stays viewable and gives no credits again. */
export type SharedGiftResult = { ok: true; gift: SharedGift; hasImage: boolean; redeemed: boolean; origin: string } | { ok: false };

/**
 * PUBLIC: the frozen gift behind one active link token — the token is the only
 * key, and it is never logged. POST keeps it out of request addresses.
 */
export const loadSharedGiftFn = createServerFn({ method: "POST" })
  .inputValidator((input) => z.object({ token: z.string().max(64) }).parse(input))
  .handler(async ({ data }): Promise<SharedGiftResult> => {
    const { getRequestHeader, setResponseHeader } = await import("@tanstack/react-start/server");
    setResponseHeader("Cache-Control", "private, no-store");
    try {
      const found = await (await sharing()).loadSharedGift(data.token);
      if (!found) return { ok: false };
      const host = getRequestHeader("x-forwarded-host") ?? getRequestHeader("host") ?? "";
      const origin = /^[a-z0-9.-]+(:\d+)?$/i.test(host) && !host.startsWith("localhost") ? `https://${host}` : "https://joyfully-sent.lovable.app";
      return { ok: true, gift: found.gift, hasImage: found.hasImage, redeemed: found.redeemed, origin };
    } catch {
      console.error("A shared gift could not be read.");
      return { ok: false };
    }
  });

/**
 * «Активировать подарок»: only a signed-in recipient, only by their own click,
 * only once. The link token is the only key; the credits come from the gift's
 * reserve inside the database, never from this code.
 */
export const redeemSharedGiftFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ token: z.string().max(64) }).parse(input))
  .handler(async ({ data, context }): Promise<{ ok: true; credited: number } | { ok: false; code: GiftRedeemError }> => {
    const { setResponseHeader } = await import("@tanstack/react-start/server");
    setResponseHeader("Cache-Control", "private, no-store");
    try {
      return await (await sharing()).redeemSharedGift(context.userId, data.token);
    } catch {
      console.error("A gift could not be redeemed.");
      return { ok: false, code: "unavailable" };
    }
  });

/**
 * Whether the signed-in user is the recipient who already activated this
 * gift. Read-only — reopening the link never redeems anything again.
 */
export const loadMyRedeemedGiftFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ token: z.string().max(64) }).parse(input))
  .handler(async ({ data, context }): Promise<{ mine: boolean }> => {
    const { setResponseHeader } = await import("@tanstack/react-start/server");
    setResponseHeader("Cache-Control", "private, no-store");
    try {
      return { mine: await (await sharing()).isMyRedeemedGift(context.userId, data.token) };
    } catch {
      console.error("A redeemed gift could not be checked.");
      return { mine: false };
    }
  });
