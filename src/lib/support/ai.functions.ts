// Customer support, stage 7: server functions of the AI support assistant and the
// knowledge base. Every call checks the caller on the server: a customer only for an own
// request, staff through requireSupport and the individual permissions, settings only
// for Admin and Super Admin. Saving runs as the caller, so the database checks again.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { supCodeOf, type SupPage, type SupResult } from "./admin-model";
import {
  AI_BUDGET_MAX, AI_LIMITS, KB_BODY_MAX, KB_KEYWORDS_MAX, KB_KINDS, KB_TITLE_MAX, KB_TOPIC_MAX,
  type AiAssistResult, type AiPage, type KbArticle, type KbDetail, type KbHit,
} from "./ai-model";
import { isSupportLang, SUPPORT_LANGS } from "./model";
import { deskCan } from "./operators-model";

const id = z.string().uuid();
const product = z.string().regex(/^[a-z_]{1,40}$/);
const failed = (err: unknown) => ({ ok: false as const, code: supCodeOf(err instanceof Error ? err.message : "") });

// ---- Customer ----

/**
 * Asks the assistant to look at the customer's latest message of an own request. Called by the
 * customer's page after a message was sent, so sending never waits for it. With the assistant
 * switched off this is one light check and nothing else.
 */
export const supportAiAnswerFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ requestId: id }).parse(input))
  .handler(async ({ data, context }): Promise<{ outcome: "off" | "skip" | "answered" | "handover" }> => {
    try {
      const own = await context.supabase.from("support_requests").select("id, ai_state").eq("id", data.requestId).eq("user_id", context.userId).maybeSingle();
      if (!own.data || own.data.ai_state === "handed_over") return { outcome: "skip" };
      const on = await context.supabase.rpc("support_ai_on");
      // Off, and the assistant never answered here: nothing to do.
      if ((on.error || on.data !== true) && own.data.ai_state !== "active") return { outcome: "off" };
      return { outcome: await (await import("./ai.server")).answerCustomer(data.requestId) };
    } catch (err) {
      console.error("Customer support AI: the customer request could not be processed.", err);
      return { outcome: "skip" };
    }
  });

/** The customer asks for a person: the assistant stops for this request. No paid request. */
export const supportAiHumanFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ requestId: id }).parse(input))
  .handler(async ({ data, context }): Promise<{ ok: boolean }> => {
    const result = await context.supabase.rpc("support_ai_request_human", { _request: data.requestId });
    return { ok: !result.error };
  });

// ---- Operator assistance ----

export const supportAiAssistFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ requestId: id, kind: z.enum(["suggest", "summary"]), own: z.boolean() }).parse(input))
  .handler(async ({ data, context }): Promise<AiAssistResult> => {
    try {
      const desk = await (await import("./admin.server")).requireSupport(context.userId, { open: data.requestId });
      if (!deskCan(desk, "ai_replies")) return { ok: false, code: "forbidden" };
      // The draft is written in the customer's language unless the operator asks for their own working language.
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const request = await supabaseAdmin.from("support_requests").select("language").eq("id", data.requestId).maybeSingle();
      const customer = isSupportLang(request.data?.language) ? request.data.language : "en";
      return await (await import("./ai.server")).assistOperator(context.userId, data.requestId, data.kind, data.own ? desk.language : customer, desk.language);
    } catch (err) {
      return { ok: false, code: err instanceof Error && err.message === "forbidden" ? "forbidden" : "unavailable" };
    }
  });

export const supportKbFindFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ requestId: id, q: z.string().trim().max(200).optional() }).parse(input))
  .handler(async ({ data, context }): Promise<SupResult<KbHit[]>> => {
    try {
      const desk = await (await import("./admin.server")).requireSupport(context.userId, { open: data.requestId });
      if (!deskCan(desk, "ai_replies")) return { ok: false, code: "forbidden" };
      return { ok: true, data: await (await import("./ai.server")).findKnowledge(data.requestId, data.q ?? null, desk.language) };
    } catch (err) { return failed(err); }
  });

// ---- Knowledge base (permission: knowledge_base) ----

async function requireKb(userId: string): Promise<void> {
  const desk = await (await import("./admin.server")).requireSupport(userId, "staff");
  if (!deskCan(desk, "knowledge_base")) throw new Error("forbidden");
}

export const listSupportKbFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({
    kind: z.enum(KB_KINDS).optional(), product: product.optional(), status: z.enum(["draft", "approved", "disabled"]).optional(),
    language: z.enum(SUPPORT_LANGS).optional(), q: z.string().trim().max(60).optional(), page: z.number().int().min(1).max(100000),
  }).parse(input))
  .handler(async ({ data, context }): Promise<SupResult<SupPage<KbArticle>>> => {
    try {
      await requireKb(context.userId);
      const { page, ...filter } = data;
      return { ok: true, data: await (await import("./ai.server")).listKnowledge(filter, page) };
    } catch (err) { return failed(err); }
  });

export const loadSupportKbFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ id }).parse(input))
  .handler(async ({ data, context }): Promise<SupResult<KbDetail>> => {
    try {
      await requireKb(context.userId);
      return { ok: true, data: await (await import("./ai.server")).loadKnowledge(data.id) };
    } catch (err) { return failed(err); }
  });

/** Creates or changes an article as the employee. `approve` is the approval state that is saved with it. */
export const saveSupportKbFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({
    id: id.nullable(), kind: z.enum(KB_KINDS), product, topic: z.string().trim().max(KB_TOPIC_MAX), language: z.enum(SUPPORT_LANGS),
    title: z.string().trim().min(1).max(KB_TITLE_MAX), body: z.string().trim().min(1).max(KB_BODY_MAX), keywords: z.string().trim().max(KB_KEYWORDS_MAX),
    approve: z.boolean(), enabled: z.boolean(),
  }).parse(input))
  .handler(async ({ data, context }): Promise<SupResult<{ id: string }>> => {
    try {
      await requireKb(context.userId);
      const result = await context.supabase.rpc("support_kb_save", {
        _id: data.id as string, _kind: data.kind, _product: data.product, _topic: data.topic, _language: data.language,
        _title: data.title, _body: data.body, _keywords: data.keywords, _approve: data.approve, _enabled: data.enabled,
      });
      if (result.error || typeof result.data !== "string") throw new Error(result.error?.message ?? "unavailable");
      return { ok: true, data: { id: result.data } };
    } catch (err) { return failed(err); }
  });

// ---- AI Assistant Management: Admin and Super Admin ----

export const loadSupportAiFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<SupResult<AiPage>> => {
    try {
      await (await import("./admin.server")).requireSupport(context.userId, "admin");
      return { ok: true, data: await (await import("./ai.server")).loadAiPage() };
    } catch (err) { return failed(err); }
  });

const within = (range: readonly [number, number]) => z.number().int().min(range[0]).max(range[1]);

/** Saved as the administrator: the database checks the role again and writes the change to the administrative audit log. */
export const saveSupportAiFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({
    enabled: z.boolean(), customerEnabled: z.boolean(), operatorEnabled: z.boolean(),
    dailyLimit: within(AI_LIMITS.daily), monthlyLimit: within(AI_LIMITS.monthly), maxConcurrent: within(AI_LIMITS.concurrent),
    maxContext: within(AI_LIMITS.context), maxReply: within(AI_LIMITS.reply),
    price: z.number().min(0).max(100000).nullable(), currency: z.string().trim().regex(/^[A-Za-z]{3}$/).nullable(), resume: z.boolean(),
  }).parse(input))
  .handler(async ({ data, context }): Promise<SupResult<{ saved: true }>> => {
    try {
      await (await import("./admin.server")).requireSupport(context.userId, "admin");
      const result = await context.supabase.rpc("support_ai_settings_save", {
        _enabled: data.enabled, _customer: data.customerEnabled, _operator: data.operatorEnabled,
        _daily: data.dailyLimit, _monthly: data.monthlyLimit, _concurrent: data.maxConcurrent, _context: data.maxContext, _reply: data.maxReply,
        _price: data.price as number, _currency: (data.price === null ? null : data.currency) as string, _resume: data.resume,
      });
      if (result.error) throw new Error(result.error.message);
      return { ok: true, data: { saved: true } };
    } catch (err) { return failed(err); }
  });

/** Daily and monthly money limits of the support AI (null = none). Saved as the administrator; recorded in the audit log. */
export const saveSupportAiBudgetFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({
    daily: z.number().positive().max(AI_BUDGET_MAX.daily).nullable(), monthly: z.number().positive().max(AI_BUDGET_MAX.monthly).nullable(),
  }).parse(input))
  .handler(async ({ data, context }): Promise<SupResult<{ saved: true }>> => {
    try {
      await (await import("./admin.server")).requireSupport(context.userId, "admin");
      const result = await context.supabase.rpc("support_ai_budget_save", { _daily: data.daily as number, _monthly: data.monthly as number });
      if (result.error) throw new Error(result.error.message);
      return { ok: true, data: { saved: true } };
    } catch (err) { return failed(err); }
  });

/** An administrator has looked at an unanswered question (no id = all of them). */
export const reviewSupportAiFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ id: id.nullable() }).parse(input))
  .handler(async ({ data, context }): Promise<SupResult<{ reviewed: number }>> => {
    try {
      await (await import("./admin.server")).requireSupport(context.userId, "admin");
      const result = await context.supabase.rpc("support_ai_unanswered_review", { _id: data.id as string });
      if (result.error) throw new Error(result.error.message);
      return { ok: true, data: { reviewed: Number(result.data ?? 0) } };
    } catch (err) { return failed(err); }
  });
