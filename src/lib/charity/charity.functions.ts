// JOY charity donation box: what the website may ask the server.

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

import type {
  CharityAdminDonation,
  CharityAdminError,
  CharityAdminSettings,
  CharityAdminStats,
  DonateResult,
  MyDonations,
} from "./model";

const server = () => import("./charity.server");

/** Donates the signed-in customer's own credits. The amount and balance are checked in the database. */
export const donateCreditsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) =>
    z.object({ credits: z.number().int().min(1).max(999_999_999), donationKey: z.string().uuid() }).parse(input),
  )
  .handler(async ({ data, context }): Promise<DonateResult> => {
    try {
      return await (await server()).donateCredits(context.userId, data.credits, data.donationKey);
    } catch (err) {
      console.error("Charity donation failed:", err);
      return { ok: false, code: "failed" };
    }
  });

/** The signed-in customer's own donation history. */
export const loadMyDonationsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<({ ok: true } & MyDonations) | { ok: false }> => {
    try {
      return { ok: true, ...(await (await server()).myDonations(context.userId)) };
    } catch (err) {
      console.error("Charity donations could not be read:", err);
      return { ok: false };
    }
  });

// ---- Prepared for the administrative section (Order 34.1): Admin and Super Admin only, enforced in the database. ----

type AdminAnswer<T> = ({ ok: true } & T) | { ok: false; code: CharityAdminError };

export const loadCharityAdminFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<AdminAnswer<{ settings: CharityAdminSettings; stats: CharityAdminStats }>> =>
    (await server()).charityAdminOverview(context.userId),
  );

export const loadCharityAdminDonationsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) =>
    z.object({ limit: z.number().int().min(1).max(200).default(50), before: z.string().datetime({ offset: true }).nullable().default(null) }).parse(input ?? {}),
  )
  .handler(async ({ data, context }): Promise<AdminAnswer<{ items: CharityAdminDonation[] }>> =>
    (await server()).charityAdminDonations(context.userId, data.limit, data.before),
  );

const langTexts = z
  .object({ en: z.string(), ru: z.string(), uk: z.string(), pl: z.string(), de: z.string(), fr: z.string() })
  .partial()
  .strict();

export const saveCharitySettingsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) =>
    z
      .object({
        expectedVersion: z.number().int().min(1),
        enabled: z.boolean().optional(),
        // Decimal text keeps the value exact; the database validates range and precision.
        rateEur: z.string().regex(/^\d{1,4}(\.\d{1,6})?$/).nullable().optional(),
        titles: langTexts.optional(),
        descriptions: langTexts.optional(),
        reportsPath: z.string().max(200).nullable().optional(),
      })
      .parse(input),
  )
  .handler(async ({ data, context }): Promise<AdminAnswer<{ version: number }>> => {
    const clean = (texts: Record<string, string | undefined>) =>
      Object.fromEntries(Object.entries(texts).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
    return (await server()).saveCharitySettings(
      context.userId,
      {
        ...(data.enabled !== undefined ? { enabled: data.enabled } : {}),
        ...(data.rateEur !== undefined ? { rateEur: data.rateEur } : {}),
        ...(data.titles !== undefined ? { titles: clean(data.titles) } : {}),
        ...(data.descriptions !== undefined ? { descriptions: clean(data.descriptions) } : {}),
        ...(data.reportsPath !== undefined ? { reportsPath: data.reportsPath } : {}),
      },
      data.expectedVersion,
    );
  });
