// Customer support, stage 5: translation server functions. The reader's right to the
// conversation is checked on the server before anything is translated, and the target
// language of a staff member is their own working language, never a value from the browser.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { supCodeOf, type SupResult } from "./admin-model";
import { isSupportLang, SUPPORT_LANGS, type SupportLang } from "./model";
import { deskCan } from "./operators-model";
import { TR_DAILY_MAX, TR_LIMIT_MIN, TR_MONTHLY_MAX, type SupTranslationPage } from "./translation-model";

const id = z.string().uuid();

export type TranslateResult = { ok: true; done: Array<{ id: string; text: string | null }>; retryIn: number | null } | { ok: false };

/**
 * Translates what is waiting in one conversation for the caller's language. Called by the
 * page after the conversation is already shown, so communication never waits for it.
 * `as: "customer"` — an own request (kind "message" only); `as: "staff"` — a request the
 * caller may open, its internal notes (notes permission) or an internal chat they take part in.
 */
export const translateSupportFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({
    kind: z.enum(["message", "chat", "note"]), scopeId: id, as: z.enum(["customer", "staff"]), lang: z.enum(SUPPORT_LANGS).optional(),
  }).parse(input))
  .handler(async ({ data, context }): Promise<TranslateResult> => {
    try {
      const lib = await import("./translation.server");
      let target: SupportLang;
      if (data.as === "customer") {
        if (data.kind !== "message") return { ok: false };
        const own = await context.supabase.from("support_requests").select("id, language").eq("id", data.scopeId).eq("user_id", context.userId).maybeSingle();
        if (!own.data) return { ok: false };
        target = data.lang ?? (isSupportLang(own.data.language) ? own.data.language : "en");
      } else {
        if (data.kind === "chat") await (await import("./chat.server")).requireChat(context.userId, data.scopeId);
        else {
          const desk = await (await import("./admin.server")).requireSupport(context.userId, { open: data.scopeId });
          if (data.kind === "note" && !deskCan(desk, "internal_notes")) return { ok: false };
        }
        target = await lib.staffLanguage(context.userId);
      }
      return { ok: true, ...(await lib.runTranslations(data.kind, data.scopeId, target)) };
    } catch {
      return { ok: false };
    }
  });

/** The staff member's own working language. The database accepts it only from support staff. */
export const setSupportLanguageFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ language: z.enum(SUPPORT_LANGS) }).parse(input))
  .handler(async ({ data, context }): Promise<SupResult<{ language: SupportLang }>> => {
    const result = await context.supabase.rpc("support_set_language", { _language: data.language });
    return result.error ? { ok: false, code: supCodeOf(result.error.message) } : { ok: true, data: { language: data.language } };
  });

// ---- Translation Settings: Admin and Super Admin ----

export const loadSupportTranslationFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<SupResult<SupTranslationPage>> => {
    try {
      await (await import("./admin.server")).requireSupport(context.userId, "admin");
      return { ok: true, data: await (await import("./translation.server")).loadTranslationPage() };
    } catch (err) {
      return { ok: false, code: supCodeOf(err instanceof Error ? err.message : "") };
    }
  });

/**
 * The DeepL account's own quota, asked from DeepL only when an administrator presses the
 * button (never automatically). The figures cover the whole account, not only support.
 */
export const checkSupportDeeplQuotaFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<SupResult<{ used: number; limit: number } | null>> => {
    try {
      await (await import("./admin.server")).requireSupport(context.userId, "admin");
      const { deeplUsage } = await import("@/lib/translation/deepl.server");
      return { ok: true, data: await deeplUsage() };
    } catch (err) {
      return { ok: false, code: supCodeOf(err instanceof Error ? err.message : "") };
    }
  });

/** Saved as the administrator: the database checks the role again and writes the change to the administrative audit log. */
export const saveSupportTranslationFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({
    enabled: z.boolean(), customerEnabled: z.boolean(), internalEnabled: z.boolean(),
    dailyLimit: z.number().int().min(TR_LIMIT_MIN).max(TR_DAILY_MAX).nullable(),
    monthlyLimit: z.number().int().min(TR_LIMIT_MIN).max(TR_MONTHLY_MAX).nullable(),
    price: z.number().min(0).max(100000).nullable(),
    currency: z.string().trim().regex(/^[A-Za-z]{3}$/).nullable(),
    resume: z.boolean(),
  }).parse(input))
  .handler(async ({ data, context }): Promise<SupResult<{ saved: true }>> => {
    try {
      await (await import("./admin.server")).requireSupport(context.userId, "admin");
      const result = await context.supabase.rpc("support_translation_settings_save", {
        _enabled: data.enabled, _customer: data.customerEnabled, _internal: data.internalEnabled,
        _daily: data.dailyLimit as number, _monthly: data.monthlyLimit as number,
        _price: data.price as number, _currency: (data.price === null ? null : data.currency) as string, _resume: data.resume,
      });
      if (result.error) throw new Error(result.error.message);
      return { ok: true, data: { saved: true } };
    } catch (err) {
      return { ok: false, code: supCodeOf(err instanceof Error ? err.message : "") };
    }
  });
