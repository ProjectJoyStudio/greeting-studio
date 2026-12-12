// Gift card design library server functions. The public read needs no account
// and returns only published designs; every management function authorizes
// the caller on the server (Super Admin, or the one manage_gift_card_designs
// permission).
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  GIFT_DESIGN_CATEGORY_MAX, GIFT_DESIGN_MAX_BYTES, GIFT_DESIGN_NAME_MAX, NO_GIFT_DESIGN_RIGHTS, giftDesignErrorCode, readGiftLayout,
  type GiftDesignAdmin, type GiftDesignCatalog, type GiftDesignErrorCode, type GiftDesignRemovalOutcome, type GiftDesignRights,
} from "./model";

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
