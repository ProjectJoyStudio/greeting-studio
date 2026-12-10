// Announcement ticker server functions. The public read needs no account and
// returns only what is on air; every management function authorizes the
// caller on the server (Super Admin, or the one ticker permission).
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { Lang } from "@/lib/i18n/types";
import {
  NO_TICKER_RIGHTS,
  TICKER_CATEGORIES,
  TICKER_HEIGHTS,
  TICKER_SPACINGS,
  TICKER_SPEEDS,
  TICKER_STATES,
  TICKER_TEXT_MAX,
  TICKER_TITLE_MAX,
  tickerErrorCode,
  type TickerErrorCode,
  type TickerMessage,
  type TickerPublic,
  type TickerRights,
  type TickerSettings,
} from "./model";

type Failure = { ok: false; code: TickerErrorCode };
const failure = (err: unknown): Failure => ({ ok: false, code: tickerErrorCode(err instanceof Error ? err.message : "") });

/** Active announcements for the site and customer cabinets. Null = show nothing. */
export const loadAnnouncementTicker = createServerFn({ method: "GET" }).handler(async (): Promise<TickerPublic | null> => {
  try {
    return await (await import("./ticker.server")).activeTicker();
  } catch (err) {
    console.error("Announcement ticker could not be read:", err);
    return null;
  }
});

/** The caller's own ticker rights, for showing or hiding the admin entry. */
export const loadMyTickerRights = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<TickerRights> => {
    try {
      return await (await import("./ticker.server")).tickerRights(context.userId);
    } catch {
      return NO_TICKER_RIGHTS;
    }
  });

export const loadTickerSettings = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ ok: true; settings: TickerSettings; rights: TickerRights } | Failure> => {
    try {
      const api = await import("./ticker.server");
      const rights = await api.requireTicker(context.userId, "view");
      return { ok: true, settings: await api.readTickerSettings(), rights };
    } catch (err) {
      return failure(err);
    }
  });

const lang = z.enum(["en", "ru", "uk", "pl", "de", "fr"]);
const color = z.string().regex(/^#[0-9a-f]{6}$/);
const settingsInput = z.object({
  enabled: z.boolean(),
  backgroundColor: color,
  textColor: color,
  speed: z.enum(TICKER_SPEEDS),
  height: z.enum(TICKER_HEIGHTS),
  icon: z.string().max(16),
  spacing: z.enum(TICKER_SPACINGS),
  allowDismiss: z.boolean(),
  showPublic: z.boolean(),
  showCabinet: z.boolean(),
  showResults: z.boolean(),
  fallbackLanguage: lang,
});

export const saveTickerSettingsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => settingsInput.parse(input))
  .handler(async ({ data, context }): Promise<{ ok: true; settings: TickerSettings } | Failure> => {
    try {
      const api = await import("./ticker.server");
      await api.requireTicker(context.userId, "save_settings");
      return { ok: true, settings: await api.saveTickerSettings(context.userId, data) };
    } catch (err) {
      return failure(err);
    }
  });

const listInput = z.object({
  search: z.string().max(200),
  category: z.enum(TICKER_CATEGORIES).nullable(),
  state: z.enum(TICKER_STATES).nullable(),
  page: z.number().int().min(0).max(100000),
});

export const listTickerMessagesFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => listInput.parse(input))
  .handler(async ({ data, context }): Promise<{ ok: true; rows: TickerMessage[]; total: number } | Failure> => {
    try {
      const api = await import("./ticker.server");
      await api.requireTicker(context.userId, "view");
      return { ok: true, ...(await api.listTickerMessages(data)) };
    } catch (err) {
      return failure(err);
    }
  });

const text = z.string().max(TICKER_TEXT_MAX * 2);
const contentInput = z.object({
  id: z.string().uuid().nullable(),
  title: z.string().min(1).max(TICKER_TITLE_MAX * 2),
  category: z.enum(TICKER_CATEGORIES),
  texts: z.object({ en: text, ru: text, uk: text, pl: text, de: text, fr: text }).partial(),
  linkPath: z.string().max(600).nullable(),
  kept: z.array(z.enum(["en", "uk", "pl", "de", "fr"])).max(5).optional(),
});

/** Saves a draft or an edit; never publishes. */
export const saveTickerMessageFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => contentInput.parse(input))
  .handler(async ({ data, context }): Promise<{ ok: true; message: TickerMessage } | Failure> => {
    try {
      const api = await import("./ticker.server");
      await api.requireTicker(context.userId, data.id ? "edit_message" : "create_message");
      const texts: TickerMessage["texts"] = {};
      for (const [key, value] of Object.entries(data.texts)) if (typeof value === "string") texts[key as keyof typeof texts] = value;
      const message = await api.saveTickerMessage(context.userId, data.id, { title: data.title, category: data.category, texts, linkPath: data.linkPath, kept: data.kept ?? [] });
      return { ok: true, message };
    } catch (err) {
      return failure(err);
    }
  });

const translateInput = z.object({
  id: z.string().uuid(),
  /** null = every language that needs it; a list = only these. */
  langs: z.array(z.enum(["en", "uk", "pl", "de", "fr"])).min(1).max(5).nullable(),
  /** true = also replace a translation that was corrected by hand. */
  replace: z.boolean(),
});

/**
 * Prepares the translations of a saved message from its Russian text. Only
 * an explicit administrator action reaches the translation engine; nothing
 * is published here.
 */
export const translateTickerMessageFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => translateInput.parse(input))
  .handler(async ({ data, context }): Promise<
    { ok: true; message: TickerMessage; done: Lang[]; failed: { lang: Lang; code: string }[]; doubtful: Lang[] } | Failure
  > => {
    try {
      const api = await import("./ticker.server");
      await api.requireTicker(context.userId, "translate_message");
      return { ok: true, ...(await api.translateTickerMessage(context.userId, data.id, { langs: data.langs, replace: data.replace })) };
    } catch (err) {
      return failure(err);
    }
  });

const local = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
const publicationInput = z.discriminatedUnion("mode", [
  z.object({ id: z.string().uuid(), mode: z.literal("publish") }),
  z.object({ id: z.string().uuid(), mode: z.literal("unpublish") }),
  z.object({ id: z.string().uuid(), mode: z.literal("apply_changes") }),
  z.object({ id: z.string().uuid(), mode: z.literal("schedule"), startLocal: local, endLocal: local.nullable(), timezone: z.string().min(1).max(64) }),
]);

/** Publish now, remove from publication, or store a display period. */
export const setTickerPublicationFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => publicationInput.parse(input))
  .handler(async ({ data, context }): Promise<{ ok: true; message: TickerMessage } | Failure> => {
    try {
      const api = await import("./ticker.server");
      await api.requireTicker(context.userId, data.mode);
      const { id, ...change } = data;
      return { ok: true, message: await api.setTickerPublication(context.userId, id, change) };
    } catch (err) {
      return failure(err);
    }
  });

const idInput = z.object({ id: z.string().uuid() });

export const duplicateTickerMessageFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => idInput.parse(input))
  .handler(async ({ data, context }): Promise<{ ok: true; message: TickerMessage } | Failure> => {
    try {
      const api = await import("./ticker.server");
      await api.requireTicker(context.userId, "duplicate_message");
      return { ok: true, message: await api.duplicateTickerMessage(context.userId, data.id) };
    } catch (err) {
      return failure(err);
    }
  });

export const deleteTickerMessageFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => idInput.parse(input))
  .handler(async ({ data, context }): Promise<{ ok: true } | Failure> => {
    try {
      const api = await import("./ticker.server");
      await api.requireTicker(context.userId, "delete_message");
      await api.deleteTickerMessage(context.userId, data.id);
      return { ok: true };
    } catch (err) {
      return failure(err);
    }
  });

export type TickerGrantRow = { userId: string; email: string | null; role: string; granted: boolean };

/** Admins and Editors with the ticker permission tick. Super Admin only. */
export const loadTickerGrants = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ ok: boolean; rows: TickerGrantRow[] }> => {
    const api = await import("./ticker.server");
    if (!(await api.tickerRights(context.userId)).superAdmin) return { ok: false, rows: [] };
    try {
      const rows = await api.listTickerGrants();
      return { ok: true, rows: rows.map((r) => ({ userId: r.userId, email: r.email, role: r.role, granted: r.permissions.length > 0 })) };
    } catch (err) {
      console.error("Announcement ticker permissions could not be listed:", err);
      return { ok: false, rows: [] };
    }
  });

/** Grants or revokes the ticker permission. Only a Super Admin, never for their own account. */
export const setTickerGrantState = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ userId: z.string().uuid(), grant: z.boolean() }).parse(input))
  .handler(async ({ data, context }): Promise<{ ok: boolean }> => {
    const api = await import("./ticker.server");
    if (!(await api.tickerRights(context.userId)).superAdmin) return { ok: false };
    if (data.userId === context.userId) return { ok: false };
    try {
      await api.setTickerGrant(context.userId, data.userId, data.grant);
      return { ok: true };
    } catch (err) {
      console.error("Announcement ticker permission change failed:", err);
      return { ok: false };
    }
  });
