// Customer support, stage 7: the AI support assistant, server side.
// The model is whatever an administrator assigned to the "Customer Support AI" purpose in
// generator management (Primary, then Backup through the existing failover); no provider
// or model is named here, and with nothing assigned the assistant is simply unavailable.
// The assistant reads only the text of the request's own conversation and approved,
// enabled knowledge articles. It has no tools: it can post one labelled answer or hand the
// request to people, nothing else. Every step is claimed in the database first, so a
// message is processed once and the limits hold under concurrent requests.
import { findFunction } from "@/lib/admin/generators/registry";
import type { SupPage } from "./admin-model";
import { SUP_PAGE_SIZE } from "./admin-model";
import {
  AI_PERIODS, NO_AI_USAGE, SUPPORT_AI_FUNCTION, customerIntent, customerPrompt, kbTokens, matchFaq, parseAiReply, rankArticles,
  suggestPrompt, summaryPrompt, clipReply,
  type AiAssistKind, type AiAssistResult, type AiGeneratorState, type AiPage, type AiPeriod, type AiPrompt, type AiReason, type AiTurn,
  type AiUnanswered, type AiUsage, type KbArticle, type KbDetail, type KbEntry, type KbHit, type KbKind,
} from "./ai-model";
import { isSupportLang, type SupportLang } from "./model";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function service(): Promise<any> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}

/** The writing engines generator management offers for this purpose; which of them runs is the saved routing's decision. */
const engineKeys = (): string[] => findFunction(SUPPORT_AI_FUNCTION)?.candidates.map((c) => c.key) ?? [];

const ENTRY = "id, kind, product, language, title, body, keywords";
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const entryOf = (r: any): KbEntry => ({
  id: r.id, kind: r.kind === "faq" ? "faq" : "article", product: r.product, language: r.language, title: r.title, body: r.body, keywords: r.keywords ?? "",
});

/** Approved and enabled knowledge only: nothing else is ever shown to the assistant. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function approvedKnowledge(db: any): Promise<KbEntry[]> {
  const found = await db.from("support_kb_articles").select(ENTRY).eq("status", "approved").eq("enabled", true)
    .order("updated_at", { ascending: false }).order("id", { ascending: false }).limit(1000);
  if (found.error) throw new Error("knowledge_unavailable");
  return ((found.data ?? []) as unknown[]).map(entryOf);
}

/** The latest customer-facing messages of one request, oldest first. Text only: no files, names or identifiers. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function conversation(db: any, requestId: string, limit: number): Promise<AiTurn[]> {
  const rows = await db.from("support_messages").select("author_type, body, seq")
    .eq("request_id", requestId).eq("internal", false).order("seq", { ascending: false }).limit(limit);
  if (rows.error) throw new Error("conversation_unavailable");
  return ((rows.data ?? []) as Array<{ author_type: string; body: string }>).reverse()
    .filter((m) => m.author_type === "customer" || m.author_type === "assistant" || m.author_type === "operator")
    .map((m) => ({ author: m.author_type as AiTurn["author"], body: m.body ?? "" }));
}

/** How long paid requests pause after a provider answer, in seconds. Support itself is never paused. */
const PAUSE: Record<string, number> = { credits: 6 * 3600, not_configured: 30 * 60, model_unavailable: 30 * 60, rate_limited: 120, provider_error: 120, network: 60 };

/** A short code for what went wrong; provider text is logged on the server only. */
async function failureCode(err: unknown): Promise<string> {
  const { TextEngineError } = await import("@/lib/ai/text-engine.server");
  if (err instanceof TextEngineError) return err.category;
  const { GeneratorBusyError } = await import("@/lib/admin/generators/runtime.server");
  if (err instanceof GeneratorBusyError) return "busy";
  return "provider_error";
}

/** Is a model assigned and in service for the purpose right now. */
async function configured(): Promise<boolean> {
  const { customGeneratorsFor, primaryGenerator } = await import("@/lib/admin/generators/runtime.server");
  const added = await customGeneratorsFor(SUPPORT_AI_FUNCTION);
  return (await primaryGenerator(SUPPORT_AI_FUNCTION, [...engineKeys(), ...added.map((r) => r.key)])) !== null;
}

/** One paid request through the existing writing engine: Primary first, Backup only after a confirmed failure, each asked once. */
async function ask(prompt: AiPrompt, runId: string): Promise<string> {
  const { completeText } = await import("@/lib/ai/text-engine.server");
  let usage: import("@/lib/ai/text-engine.server").TextUsage = {};
  let answer: string | null = null;
  try {
    answer = await completeText({
      functionId: SUPPORT_AI_FUNCTION, system: prompt.system, user: prompt.user, jobId: runId, scope: "support",
      onUsage: (reported) => { usage = reported; },
    }, engineKeys());
    return answer;
  } finally {
    // What the provider reported (tokens, cost) is recorded as reported; otherwise the cost is an
    // estimate from the characters really used and the price an administrator entered.
    const saved = await (await service()).rpc("support_ai_cost", {
      _run: runId, _chars_out: answer?.length ?? 0, _tokens_in: usage.tokensIn ?? null, _tokens_out: usage.tokensOut ?? null, _cost: usage.cost ?? null,
    });
    if (saved.error) console.error("Customer support AI: the cost of a request could not be recorded.", saved.error);
  }
}

type Claim = {
  state?: string; run?: string; language?: string | null; section?: string | null; error_reference?: string | null;
  has_files?: boolean; max_context?: number; max_reply?: number;
};

export type AiCustomerOutcome = "off" | "skip" | "answered" | "handover";

/**
 * The three levels for the customer's latest message of one request:
 * 1. an approved FAQ answer, without any paid request;
 * 2. one AI answer from approved knowledge;
 * 3. a hand-over to people — whenever the customer asks for a person, the matter is
 *    financial or a complaint, a technical fault or an attached file needs a person, the
 *    knowledge is insufficient, the model is unsure, or the AI is unavailable or over its limit.
 * Never throws: when anything fails the request goes to people.
 */
export async function answerCustomer(requestId: string): Promise<AiCustomerOutcome> {
  const db = await service();
  const claimed = await db.rpc("support_ai_claim", { _request: requestId, _kind: "customer", _actor: null });
  const c = (claimed.data ?? null) as Claim | null;
  if (claimed.error || !c) return "skip";
  if (c.state === "handover") return "handover";
  if (c.state === "off") return "off";
  if (c.state !== "run" || !c.run) return "skip";
  const run = c.run;
  const finish = async (status: "faq" | "answered" | "handover", reason: AiReason | null, body: string | null, article: string | null, charsOut: number, error: string | null): Promise<AiCustomerOutcome> => {
    const saved = await db.rpc("support_ai_finish", {
      _run: run, _status: status, _reason: reason, _body: body, _article: article, _chars_out: charsOut, _error: error, _pause_seconds: error ? PAUSE[error] ?? 0 : 0,
    });
    if (saved.error) console.error("Customer support AI: a result could not be stored.", saved.error);
    return saved.data === "faq" || saved.data === "answered" ? "answered" : saved.data === "handover" ? "handover" : "skip";
  };
  try {
    const turns = await conversation(db, requestId, 12);
    const last = turns.at(-1);
    const question = last?.author === "customer" ? last.body.trim() : "";
    // The assistant cannot read files, and an empty message says nothing to answer.
    if (c.has_files || !question) return await finish("handover", "attachment", null, null, 0, null);
    const intent = customerIntent(question);
    if (intent) return await finish("handover", intent, null, null, 0, null);
    // A request opened from an error page needs a person to look at what happened.
    if (c.error_reference && !turns.some((t) => t.author === "assistant")) return await finish("handover", "technical", null, null, 0, null);

    const language: SupportLang = isSupportLang(c.language) ? c.language : "en";
    const knowledge = await approvedKnowledge(db);
    const direct = matchFaq(question, knowledge.filter((entry) => entry.kind === "faq" && entry.language === language));
    if (direct) return await finish("faq", null, direct.body.slice(0, 4000), direct.id, 0, null);

    const maxContext = Number(c.max_context ?? 6000);
    const maxReply = Number(c.max_reply ?? 1200);
    const asked = turns.filter((t) => t.author === "customer").slice(-3).map((t) => t.body).join("\n");
    const relevant = rankArticles(asked, knowledge, Math.floor(maxContext * 0.6), c.section ?? null, language);
    if (relevant.length === 0) return await finish("handover", "no_knowledge", null, null, 0, null);
    if (!(await configured())) return await finish("handover", "ai_unavailable", null, null, 0, "not_configured");

    const prompt = customerPrompt({ language, maxReply, maxContext, section: c.section ?? null, knowledge: relevant, turns });
    const spend = await db.rpc("support_ai_spend", { _run: run, _chars_in: prompt.system.length + prompt.user.length });
    // A money limit without a price stops paid requests exactly like a reached limit.
    if (spend.error || spend.data !== "ok") return await finish("handover", spend.data === "limit" || spend.data === "no_price" ? "limit" : "ai_unavailable", null, null, 0, null);
    let raw: string;
    try {
      raw = await ask(prompt, run);
    } catch (err) {
      const code = await failureCode(err);
      console.error(`Customer support AI: the request failed (${code}); the question goes to a person.`, err instanceof Error ? err.message : err);
      return await finish("handover", "ai_unavailable", null, null, 0, code);
    }
    const decision = parseAiReply(raw, maxReply, relevant);
    return decision.action === "answer"
      ? await finish("answered", null, decision.reply, null, raw.length, null)
      : await finish("handover", decision.reason, null, null, raw.length, null);
  } catch (err) {
    console.error("Customer support AI: a question could not be processed; it goes to a person.", err);
    return await finish("handover", "ai_unavailable", null, null, 0, "internal");
  }
}

/**
 * Operator assistance: a draft reply or a summary for a request the operator may open.
 * The text is returned to the operator's page only; nothing is posted to the customer.
 * The permission and the right to open the request are checked again in the database.
 */
export async function assistOperator(userId: string, requestId: string, kind: AiAssistKind, draftLanguage: SupportLang, ownLanguage: SupportLang): Promise<AiAssistResult> {
  const db = await service();
  const claimed = await db.rpc("support_ai_claim", { _request: requestId, _kind: kind, _actor: userId });
  if (claimed.error) return { ok: false, code: String(claimed.error.message ?? "").includes("support_forbidden") ? "forbidden" : "unavailable" };
  const c = (claimed.data ?? null) as Claim | null;
  if (c?.state === "off") return { ok: false, code: "off" };
  if (c?.state === "duplicate") return { ok: false, code: "busy" };
  if (c?.state !== "run" || !c.run) return { ok: false, code: "unavailable" };
  const run = c.run;
  const finish = async (ok: boolean, charsOut: number, error: string | null) => {
    const saved = await db.rpc("support_ai_finish", {
      _run: run, _status: ok ? "done" : "failed", _reason: null, _body: null, _article: null, _chars_out: charsOut, _error: error, _pause_seconds: error ? PAUSE[error] ?? 0 : 0,
    });
    if (saved.error) console.error("Customer support AI: a result could not be stored.", saved.error);
  };
  try {
    if (!(await configured())) { await finish(false, 0, "not_configured"); return { ok: false, code: "not_configured" }; }
    const turns = await conversation(db, requestId, kind === "summary" ? 30 : 12);
    const maxContext = Number(c.max_context ?? 6000);
    const maxReply = Number(c.max_reply ?? 1200);
    let prompt: AiPrompt;
    if (kind === "summary") prompt = summaryPrompt({ language: ownLanguage, maxContext, turns });
    else {
      const asked = turns.filter((t) => t.author === "customer").slice(-3).map((t) => t.body).join("\n");
      const relevant = rankArticles(asked, await approvedKnowledge(db), Math.floor(maxContext * 0.6), c.section ?? null, draftLanguage);
      prompt = suggestPrompt({ language: draftLanguage, maxReply, maxContext, section: c.section ?? null, knowledge: relevant, turns });
    }
    const spend = await db.rpc("support_ai_spend", { _run: run, _chars_in: prompt.system.length + prompt.user.length });
    if (spend.error || spend.data !== "ok") {
      await finish(false, 0, null);
      return { ok: false, code: spend.data === "limit" || spend.data === "no_price" ? "limit" : spend.data === "busy" ? "busy" : spend.data === "off" ? "off" : "unavailable" };
    }
    let raw: string;
    try {
      raw = await ask(prompt, run);
    } catch (err) {
      const code = await failureCode(err);
      console.error(`Customer support AI: operator assistance failed (${code}).`, err instanceof Error ? err.message : err);
      await finish(false, 0, code);
      return { ok: false, code: "unavailable" };
    }
    const text = clipReply(raw, kind === "summary" ? 900 : maxReply);
    await finish(Boolean(text), raw.length, text ? null : "empty_result");
    return text ? { ok: true, text } : { ok: false, code: "unavailable" };
  } catch (err) {
    console.error("Customer support AI: operator assistance could not run.", err);
    await finish(false, 0, "internal");
    return { ok: false, code: "unavailable" };
  }
}

/** Approved knowledge relevant to a text (the operator's own words, or the customer's latest messages). No paid request. */
export async function findKnowledge(requestId: string, query: string | null, language: SupportLang): Promise<KbHit[]> {
  const db = await service();
  let text = query?.trim() ?? "";
  let section: string | null = null;
  const request = await db.from("support_requests").select("section").eq("id", requestId).maybeSingle();
  if (!request.error) section = request.data?.section ?? null;
  if (!text) text = (await conversation(db, requestId, 12)).filter((t) => t.author === "customer").slice(-3).map((t) => t.body).join("\n");
  if (kbTokens(text).length === 0) return [];
  return rankArticles(text, await approvedKnowledge(db), 12_000, section, language, 6)
    .map((e) => ({ id: e.id, kind: e.kind, title: e.title, body: e.body, language: e.language, product: e.product }));
}

// ---- Knowledge base administration (reads; saving runs as the employee through support_kb_save) ----

const ARTICLE = `${ENTRY}, topic, status, enabled, version, created_at, updated_at, approved_at`;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const articleOf = (r: any): KbArticle => ({
  ...entryOf(r), topic: r.topic ?? null, status: r.status === "approved" ? "approved" : "draft", enabled: r.enabled === true, version: Number(r.version ?? 1),
  createdAt: r.created_at, updatedAt: r.updated_at, approvedAt: r.approved_at ?? null,
});

export interface KbFilter { kind?: KbKind; product?: string; status?: "draft" | "approved" | "disabled"; language?: SupportLang; q?: string }

export async function listKnowledge(filter: KbFilter, page: number): Promise<SupPage<KbArticle>> {
  let query = (await service()).from("support_kb_articles").select(ARTICLE, { count: "exact" });
  if (filter.kind) query = query.eq("kind", filter.kind);
  if (filter.product) query = query.eq("product", filter.product);
  if (filter.language) query = query.eq("language", filter.language);
  if (filter.status === "disabled") query = query.eq("enabled", false);
  else if (filter.status) query = query.eq("status", filter.status).eq("enabled", true);
  // Only letters, digits and spaces reach the search pattern.
  const q = (filter.q ?? "").replace(/[^\p{L}\p{N} ]+/gu, " ").trim().slice(0, 60);
  if (q) query = query.or(`title.ilike.%${q}%,topic.ilike.%${q}%,keywords.ilike.%${q}%`);
  const start = (page - 1) * SUP_PAGE_SIZE;
  const { data, error, count } = await query.order("updated_at", { ascending: false }).order("id", { ascending: false }).range(start, start + SUP_PAGE_SIZE - 1);
  if (error && error.code !== "PGRST103") {
    console.error("Customer support: the knowledge base could not be read.", error);
    throw new Error("unavailable");
  }
  return { rows: ((data ?? []) as unknown[]).map(articleOf), total: count ?? 0, page, pageSize: SUP_PAGE_SIZE };
}

export async function loadKnowledge(id: string): Promise<KbDetail> {
  const db = await service();
  const found = await db.from("support_kb_articles").select(ARTICLE).eq("id", id).maybeSingle();
  if (found.error) throw new Error("unavailable");
  if (!found.data) throw new Error("not_found");
  const history = await db.from("support_kb_history").select("id, version, action, snapshot, actor_id, created_at")
    .eq("article_id", id).order("created_at", { ascending: false }).order("id", { ascending: false }).limit(100);
  if (history.error) throw new Error("unavailable");
  return {
    article: articleOf(found.data),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    history: ((history.data ?? []) as any[]).map((h) => ({
      id: h.id, version: Number(h.version), action: String(h.action), actorId: h.actor_id ?? null, at: h.created_at,
      title: String(h.snapshot?.title ?? ""), body: String(h.snapshot?.body ?? ""), status: String(h.snapshot?.status ?? ""), enabled: h.snapshot?.enabled === true,
    })),
  };
}

// ---- AI Assistant Management ----

const numberOrNull = (value: unknown): number | null => (value === null || value === undefined ? null : Number(value));

async function generatorState(key: string | null): Promise<AiGeneratorState | null> {
  if (!key) return null;
  const { generatorSettings, resolveGenerator } = await import("@/lib/admin/generators/runtime.server");
  const { generatorInService } = await import("@/lib/admin/generators/settings");
  const def = await resolveGenerator(key);
  if (!def) return null;
  return { key, provider: def.provider, model: def.model, inService: generatorInService((await generatorSettings()).generators[key]) };
}

/** Settings, the assigned generators, usage and results, unanswered questions and provider errors. Admin and Super Admin only (checked by the caller). */
export async function loadAiPage(): Promise<AiPage> {
  const db = await service();
  const row = await db.from("support_ai_settings")
    .select("enabled, customer_enabled, operator_enabled, daily_limit, monthly_limit, max_concurrent, max_context_chars, max_reply_chars, price_per_million, price_currency, daily_budget, monthly_budget, paused_until, pause_reason, last_success_at, last_error_at, last_error_code")
    .maybeSingle();
  const stats = await db.rpc("support_ai_stats");
  const spent = await db.rpc("support_ai_spending");
  if (row.error || !row.data || stats.error || !stats.data || spent.error || !spent.data) throw new Error("unavailable");
  const s = row.data;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const data = stats.data as any;
  const usage: Record<AiPeriod, AiUsage> = { today: { ...NO_AI_USAGE }, month: { ...NO_AI_USAGE }, last30: { ...NO_AI_USAGE } };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const u of (Array.isArray(data.usage) ? data.usage : []) as any[]) {
    const period = (AI_PERIODS as readonly string[]).includes(u.period) ? (u.period as AiPeriod) : null;
    if (!period) continue;
    usage[period] = {
      steps: Number(u.steps ?? 0), paid: Number(u.paid ?? 0), faq: Number(u.faq ?? 0), answered: Number(u.answered ?? 0), handover: Number(u.handover ?? 0),
      staff: Number(u.staff ?? 0), failures: Number(u.failures ?? 0), charsIn: Number(u.chars_in ?? 0), charsOut: Number(u.chars_out ?? 0),
      tokensIn: numberOrNull(u.tokens_in), tokensOut: numberOrNull(u.tokens_out), cost: numberOrNull(u.cost),
    };
  }
  const open = await db.from("support_ai_unanswered")
    .select("id, request_id, reason, question, language, section, created_at, reviewed_at, support_requests(reference)")
    .order("created_at", { ascending: false }).order("id", { ascending: false }).limit(50);
  if (open.error) throw new Error("unavailable");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const unanswered: AiUnanswered[] = ((open.data ?? []) as any[]).map((u) => ({
    id: u.id, requestId: u.request_id, reference: u.support_requests?.reference ?? null, reason: String(u.reason), question: String(u.question ?? ""),
    language: u.language ?? null, section: u.section ?? null, at: u.created_at, reviewedAt: u.reviewed_at ?? null,
  }));
  let generators: AiPage["generators"] = { primary: null, backup: null, autoFailover: false };
  try {
    const { generatorSettings } = await import("@/lib/admin/generators/runtime.server");
    const fn = (await generatorSettings()).functions[SUPPORT_AI_FUNCTION];
    generators = { primary: await generatorState(fn?.primary ?? null), backup: await generatorState(fn?.backup ?? null), autoFailover: fn?.autoFailover === true };
  } catch (err) {
    console.error("Customer support AI: generator settings could not be read; shown as not selected.", err);
  }
  const reasons: Record<string, number> = {};
  for (const [reason, count] of Object.entries((data.reasons ?? {}) as Record<string, unknown>)) reasons[reason] = Number(count);
  return {
    settings: {
      enabled: s.enabled === true, customerEnabled: s.customer_enabled === true, operatorEnabled: s.operator_enabled === true,
      dailyLimit: Number(s.daily_limit), monthlyLimit: Number(s.monthly_limit), maxConcurrent: Number(s.max_concurrent),
      maxContext: Number(s.max_context_chars), maxReply: Number(s.max_reply_chars),
      price: numberOrNull(s.price_per_million), currency: s.price_currency ?? null,
      dailyBudget: numberOrNull(s.daily_budget), monthlyBudget: numberOrNull(s.monthly_budget),
    },
    spending: {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      day: Number((spent.data as any).day ?? 0), dayReported: Number((spent.data as any).day_reported ?? 0),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      month: Number((spent.data as any).month ?? 0), monthReported: Number((spent.data as any).month_reported ?? 0),
    },
    generators,
    state: {
      lastSuccessAt: s.last_success_at ?? null, lastErrorAt: s.last_error_at ?? null, lastErrorCode: s.last_error_code ?? null,
      pausedUntil: s.paused_until && Date.parse(s.paused_until) > Date.now() ? s.paused_until : null, pauseReason: s.pause_reason ?? null,
    },
    usage,
    requests: { answering: Number(data.answering ?? 0), resolved: Number(data.resolved ?? 0), escalated: Number(data.escalated ?? 0), reasons },
    articles: Number(data.articles ?? 0),
    unanswered, unansweredOpen: Number(data.unanswered ?? 0),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    errors: ((Array.isArray(data.errors) ? data.errors : []) as any[]).map((e) => ({ at: String(e.at), kind: String(e.kind), code: String(e.code) })),
  };
}
