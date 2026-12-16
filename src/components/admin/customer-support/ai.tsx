// AI Assistant Management and the operator's AI assistance panel.
// Management (Admin and Super Admin): switches, the generators assigned in generator
// management, limits, usage, results, unanswered questions and provider errors. The
// server checks the role for every read and change; changes go to the administrative
// audit log. The operator panel only produces drafts: nothing reaches the customer until
// the operator sends it with the ordinary reply form.
import { useEffect, useState, type FormEvent } from "react";
import { Link } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Loader2, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { Badge, F, Fields, Tile, card, field, fmt, hint, link, tiles } from "@/components/admin/greeting-calendar/shared";
import { Button } from "@/components/ui/button";
import { loadSupportAiFn, reviewSupportAiFn, saveSupportAiBudgetFn, saveSupportAiFn, supportAiAssistFn, supportKbFindFn } from "@/lib/support/ai.functions";
import {
  AI_BUDGET_MAX, AI_LIMITS, AI_PERIODS, aiCost,
  type AiAssistKind, type AiAssistResult, type AiGeneratorState, type AiPage, type AiSettings, type KbHit,
} from "@/lib/support/ai-model";
import { sectionName } from "./i18n";
import { Back, Frame, Loaded, SUP_QUERY, supErrorText, useSup, useSupQuery, type Tr } from "./pages";

type Form = {
  enabled: boolean; customerEnabled: boolean; operatorEnabled: boolean;
  daily: string; monthly: string; concurrent: string; context: string; reply: string; price: string; currency: string;
};
const formOf = (s: AiSettings): Form => ({
  enabled: s.enabled, customerEnabled: s.customerEnabled, operatorEnabled: s.operatorEnabled,
  daily: String(s.dailyLimit), monthly: String(s.monthlyLimit), concurrent: String(s.maxConcurrent),
  context: String(s.maxContext), reply: String(s.maxReply), price: s.price === null ? "" : String(s.price), currency: s.currency ?? "EUR",
});
/** A whole number inside the range, or null for a value that cannot be saved. */
function whole(text: string, range: readonly [number, number]): number | null {
  const value = Number(text.trim());
  return text.trim() && Number.isInteger(value) && value >= range[0] && value <= range[1] ? value : null;
}

function Check({ id, label, checked, disabled, onChange }: { id: string; label: string; checked: boolean; disabled: boolean; onChange: (next: boolean) => void }) {
  return (
    <label htmlFor={id} className="flex items-start gap-2 text-sm text-foreground">
      <input id={id} type="checkbox" className="mt-0.5 h-4 w-4" checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} />
      <span>{label}</span>
    </label>
  );
}

function NumberBox({ id, label, value, disabled, onChange }: { id: string; label: string; value: string; disabled: boolean; onChange: (next: string) => void }) {
  return (
    <label className="space-y-1 text-sm text-foreground" htmlFor={id}>
      <span className="block">{label}</span>
      <input id={id} inputMode="numeric" className={`${field} w-full`} value={value} disabled={disabled} onChange={(event) => onChange(event.target.value)} />
    </label>
  );
}

function Generator({ label, g, t }: { label: string; g: AiGeneratorState | null; t: Tr }) {
  return (
    <F label={label}>
      {g ? (
        <span className="flex flex-wrap items-center gap-1.5">
          <span>{g.provider} · <span className="break-all font-mono text-xs">{g.model}</span></span>
          <Badge tone={g.inService ? "good" : "warn"}>{t(g.inService ? "ai_gen_ready" : "ai_gen_off")}</Badge>
        </span>
      ) : t("ai_gen_none")}
    </F>
  );
}

/**
 * Daily and monthly money limits. The cost of a request is what the provider reported or,
 * without that, an estimate from the entered price; with a limit and no price, paid requests
 * wait until a price is entered. Customers are never charged.
 */
function Budget({ page, t }: { page: AiPage; t: Tr }) {
  const client = useQueryClient();
  const save = useServerFn(saveSupportAiBudgetFn);
  const s = page.settings;
  const [daily, setDaily] = useState(s.dailyBudget === null ? "" : String(s.dailyBudget));
  const [monthly, setMonthly] = useState(s.monthlyBudget === null ? "" : String(s.monthlyBudget));
  const [busy, setBusy] = useState(false);
  useEffect(() => { setDaily(s.dailyBudget === null ? "" : String(s.dailyBudget)); setMonthly(s.monthlyBudget === null ? "" : String(s.monthlyBudget)); }, [s.dailyBudget, s.monthlyBudget]);
  const amount = (text: string, max: number): number | null | undefined => {
    if (!text.trim()) return null;
    const value = Number(text.replace(",", "."));
    return Number.isFinite(value) && value > 0 && value <= max ? value : undefined;
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const day = amount(daily, AI_BUDGET_MAX.daily);
    const month = amount(monthly, AI_BUDGET_MAX.monthly);
    if (day === undefined || month === undefined) { toast.error(t("err_invalid")); return; }
    setBusy(true);
    try {
      const result = await save({ data: { daily: day, monthly: month } });
      if (result.ok) toast.success(t("saved")); else toast.error(supErrorText(t, result.code));
    } catch { toast.error(t("action_failed")); } finally { setBusy(false); void client.invalidateQueries({ queryKey: [SUP_QUERY] }); }
  };
  const currency = s.currency ?? "";
  const spent = (total: number, reported: number, limit: number | null) =>
    `${total.toFixed(2)} ${currency}${limit === null ? "" : ` ${t("of")} ${limit.toFixed(2)} ${currency}`} · ${t("st_cost_reported")}: ${reported.toFixed(2)} · ${t("st_cost_estimated")}: ${(total - reported).toFixed(2)}`;
  const blocked = s.price === null && (s.dailyBudget !== null || s.monthlyBudget !== null);
  return (
    <form className={`${card} space-y-3`} onSubmit={(event) => void submit(event)}>
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-sm font-semibold text-foreground">{t("ai_budget")}</h2>
        {blocked && <Badge tone="bad">{t("ai_budget_blocked")}</Badge>}
      </div>
      <p role="alert" className={blocked ? "text-sm text-destructive" : "hidden"}>{t("ai_budget_no_price")}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="space-y-1 text-sm text-foreground" htmlFor="ai-budget-daily">
          <span className="block">{t("ai_budget_daily")}{currency ? `, ${currency}` : ""}</span>
          <input id="ai-budget-daily" inputMode="decimal" className={`${field} w-full`} value={daily} disabled={busy} placeholder={t("tr_no_limit")} onChange={(event) => setDaily(event.target.value)} />
        </label>
        <label className="space-y-1 text-sm text-foreground" htmlFor="ai-budget-monthly">
          <span className="block">{t("ai_budget_monthly")}{currency ? `, ${currency}` : ""}</span>
          <input id="ai-budget-monthly" inputMode="decimal" className={`${field} w-full`} value={monthly} disabled={busy} placeholder={t("tr_no_limit")} onChange={(event) => setMonthly(event.target.value)} />
        </label>
      </div>
      <Fields>
        <F label={t("ai_spent_today")}>{s.price === null && page.spending.day === 0 ? t("ai_no_data") : spent(page.spending.day, page.spending.dayReported, s.dailyBudget)}</F>
        <F label={t("ai_spent_month")}>{s.price === null && page.spending.month === 0 ? t("ai_no_data") : spent(page.spending.month, page.spending.monthReported, s.monthlyBudget)}</F>
      </Fields>
      <p className={hint}>{t("ai_budget_hint")}</p>
      <Button type="submit" size="sm" disabled={busy}><span>{t("save")}</span></Button>
    </form>
  );
}

function Management({ page, t }: { page: AiPage; t: Tr }) {
  const { lang } = useSup();
  const client = useQueryClient();
  const save = useServerFn(saveSupportAiFn);
  const review = useServerFn(reviewSupportAiFn);
  const [form, setForm] = useState<Form>(() => formOf(page.settings));
  const [busy, setBusy] = useState(false);
  const stored = JSON.stringify(page.settings);
  useEffect(() => { setForm(formOf(JSON.parse(stored) as AiSettings)); }, [stored]);
  const set = (patch: Partial<Form>) => setForm((prev) => ({ ...prev, ...patch }));
  const reload = () => { void client.invalidateQueries({ queryKey: [SUP_QUERY] }); };

  const submit = async (resume: boolean) => {
    if (busy) return;
    const dailyLimit = whole(form.daily, AI_LIMITS.daily);
    const monthlyLimit = whole(form.monthly, AI_LIMITS.monthly);
    const maxConcurrent = whole(form.concurrent, AI_LIMITS.concurrent);
    const maxContext = whole(form.context, AI_LIMITS.context);
    const maxReply = whole(form.reply, AI_LIMITS.reply);
    const price = form.price.trim() ? Number(form.price.replace(",", ".")) : null;
    const currency = form.currency.trim().toUpperCase();
    if (dailyLimit === null || monthlyLimit === null || maxConcurrent === null || maxContext === null || maxReply === null
      || (price !== null && (!Number.isFinite(price) || price < 0 || price > 100000 || !/^[A-Z]{3}$/.test(currency)))) {
      toast.error(t("err_invalid"));
      return;
    }
    setBusy(true);
    try {
      const result = await save({ data: {
        enabled: form.enabled, customerEnabled: form.customerEnabled, operatorEnabled: form.operatorEnabled,
        dailyLimit, monthlyLimit, maxConcurrent, maxContext, maxReply, price, currency: price === null ? null : currency, resume,
      } });
      if (result.ok) toast.success(t("saved")); else toast.error(supErrorText(t, result.code));
    } catch { toast.error(t("action_failed")); } finally { setBusy(false); reload(); }
  };
  const markReviewed = async (id: string | null) => {
    if (busy) return;
    setBusy(true);
    try {
      const result = await review({ data: { id } });
      if (!result.ok) toast.error(supErrorText(t, result.code));
    } catch { toast.error(t("action_failed")); } finally { setBusy(false); reload(); }
  };

  const g = page.generators;
  const ready = Boolean(g.primary?.inService || g.backup?.inService);
  const number = (value: number) => value.toLocaleString(lang);
  const price = page.settings.price;
  const s = page.state;
  return (
    <>
      <section className={card}>
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-sm font-semibold text-foreground">{t("ai_generators")}</h2>
          <Badge tone={!ready ? "bad" : s.pausedUntil ? "warn" : "good"}>{t(!ready ? "ai_gen_missing" : s.pausedUntil ? "ai_paused" : "ai_gen_ok")}</Badge>
          <Badge tone={page.settings.enabled ? "good" : "muted"}>{t(page.settings.enabled ? "ai_state_on" : "ai_state_off")}</Badge>
        </div>
        <Fields>
          <Generator label={t("ai_primary")} g={g.primary} t={t} />
          <Generator label={t("ai_backup")} g={g.backup} t={t} />
          <F label={t("ai_last_ok")}>{fmt(s.lastSuccessAt, lang) ?? t("none")}</F>
          <F label={t("ai_last_error")}>{s.lastErrorAt ? `${fmt(s.lastErrorAt, lang)} · ${s.lastErrorCode ?? ""}` : t("none")}</F>
          <F label={t("ai_paused_until")}>{s.pausedUntil ? `${fmt(s.pausedUntil, lang)} · ${s.pauseReason ?? ""}` : t("none")}</F>
          <F label={t("ai_articles")}>{number(page.articles)}</F>
        </Fields>
        <p className={`${hint} mt-2`}>{t(ready ? "ai_generators_hint" : "ai_generators_missing_hint")}</p>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <Link to="/admin/generators" className={`text-sm ${link}`}>{t("ai_open_generators")}</Link>
          <Link to="/admin/customer-support/knowledge" className={`text-sm ${link}`}>{t("nav_kb")}</Link>
          <Button type="button" size="sm" variant="outline" className={s.pausedUntil ? "" : "hidden"} disabled={busy} onClick={() => void submit(true)}>
            <span>{t("ai_resume")}</span>
          </Button>
        </div>
      </section>

      <form className={`${card} space-y-4`} onSubmit={(event: FormEvent) => { event.preventDefault(); void submit(false); }}>
        <h2 className="text-sm font-semibold text-foreground">{t("ai_switches")}</h2>
        <div className="space-y-2">
          <Check id="ai-enabled" label={t("ai_enabled")} checked={form.enabled} disabled={busy} onChange={(enabled) => set({ enabled })} />
          <Check id="ai-customer" label={t("ai_customer")} checked={form.customerEnabled} disabled={busy} onChange={(customerEnabled) => set({ customerEnabled })} />
          <Check id="ai-operator" label={t("ai_operator")} checked={form.operatorEnabled} disabled={busy} onChange={(operatorEnabled) => set({ operatorEnabled })} />
        </div>
        <p className={hint}>{t("ai_switches_hint")}</p>

        <h2 className="text-sm font-semibold text-foreground">{t("ai_limits")}</h2>
        <div className="grid gap-3 sm:grid-cols-3">
          <NumberBox id="ai-daily" label={t("ai_daily")} value={form.daily} disabled={busy} onChange={(daily) => set({ daily })} />
          <NumberBox id="ai-monthly" label={t("ai_monthly")} value={form.monthly} disabled={busy} onChange={(monthly) => set({ monthly })} />
          <NumberBox id="ai-concurrent" label={t("ai_concurrent")} value={form.concurrent} disabled={busy} onChange={(concurrent) => set({ concurrent })} />
        </div>
        <p className={hint}>{t("ai_limits_hint")}</p>

        <h2 className="text-sm font-semibold text-foreground">{t("ai_lengths")}</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <NumberBox id="ai-context" label={t("ai_context")} value={form.context} disabled={busy} onChange={(context) => set({ context })} />
          <NumberBox id="ai-reply" label={t("ai_reply")} value={form.reply} disabled={busy} onChange={(reply) => set({ reply })} />
        </div>
        <p className={hint}>{t("ai_lengths_hint")}</p>

        <h2 className="text-sm font-semibold text-foreground">{t("ai_price")}</h2>
        <div className="flex flex-wrap items-center gap-2">
          <input inputMode="decimal" aria-label={t("ai_price")} className={`${field} w-32`} value={form.price} disabled={busy} placeholder="—" onChange={(event) => set({ price: event.target.value })} />
          <input aria-label={t("tr_currency")} maxLength={3} className={`${field} w-20 uppercase`} value={form.currency} disabled={busy} onChange={(event) => set({ currency: event.target.value })} />
        </div>
        <p className={hint}>{t("ai_price_hint")}</p>

        <Button type="submit" size="sm" disabled={busy}><span>{t("save")}</span></Button>
        <p className={hint}>{t("tr_audit")}</p>
      </form>

      <Budget page={page} t={t} />

      <section className="space-y-2">
        <h2 className="text-sm font-semibold text-foreground">{t("ai_results")}</h2>
        <div className={tiles}>
          <Tile label={t("ai_answering")} value={number(page.requests.answering)} />
          <Tile label={t("ai_resolved")} value={number(page.requests.resolved)} />
          <Tile label={t("ai_escalated")} value={number(page.requests.escalated)} />
          <Tile label={t("ai_unanswered_open")} value={number(page.unansweredOpen)} {...(page.unansweredOpen > 0 ? { tone: "warn" as const } : {})} />
        </div>
        <p className={Object.keys(page.requests.reasons).length ? hint : "hidden"}>
          {t("ai_reasons")}: {Object.entries(page.requests.reasons).map(([reason, count]) => `${t(`ai_r_${reason}`)} — ${number(count)}`).join("; ")}
        </p>
      </section>

      {AI_PERIODS.map((period) => {
        const u = page.usage[period];
        const limit = period === "today" ? page.settings.dailyLimit : period === "month" ? page.settings.monthlyLimit : null;
        const chars = u.charsIn + u.charsOut;
        // A cost a provider reported comes first; otherwise an estimate from the entered price; otherwise nothing.
        const cost = u.cost !== null ? `${u.cost.toFixed(2)}` : aiCost(chars, price) !== null ? `≈ ${aiCost(chars, price)?.toFixed(2)} ${page.settings.currency ?? ""}` : t("ai_no_data");
        return (
          <section key={period} className="space-y-2">
            <h2 className="text-sm font-semibold text-foreground">{t(`tr_period_${period}`)}</h2>
            <div className={tiles}>
              <Tile label={t("ai_paid")} value={number(u.paid)} {...(limit === null ? {} : { note: `${t("of")} ${number(limit)}` })}
                {...(limit !== null && u.paid >= limit ? { tone: "warn" as const } : {})} />
              <Tile label={t("ai_faq")} value={number(u.faq)} note={t("ai_faq_note")} />
              <Tile label={t("ai_answered")} value={number(u.answered)} />
              <Tile label={t("ai_handover")} value={number(u.handover)} />
              <Tile label={t("ai_staff")} value={number(u.staff)} />
              <Tile label={t("ai_failures")} value={number(u.failures)} {...(u.failures > 0 ? { tone: "warn" as const } : {})} />
              <Tile label={t("ai_chars")} value={number(chars)} note={`${number(u.charsIn)} / ${number(u.charsOut)}`} />
              <Tile label={t("ai_tokens")} value={u.tokensIn === null && u.tokensOut === null ? t("ai_no_data") : `${number(u.tokensIn ?? 0)} / ${number(u.tokensOut ?? 0)}`} />
              <Tile label={t("ai_cost")} value={cost} />
            </div>
          </section>
        );
      })}
      <p className={hint}>{t("ai_usage_note")}</p>

      <section className={card}>
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-sm font-semibold text-foreground">{t("ai_unanswered")}</h2>
          <Button type="button" size="sm" variant="outline" className={page.unansweredOpen > 0 ? "ml-auto" : "hidden"} disabled={busy} onClick={() => void markReviewed(null)}>
            <span>{t("ai_review_all")}</span>
          </Button>
        </div>
        <p className={`${hint} mt-1`}>{t("ai_unanswered_hint")}</p>
        <p className={page.unanswered.length ? "hidden" : `${hint} mt-3`}>{t("empty")}</p>
        <ul className="mt-3 space-y-2">
          {page.unanswered.map((u) => (
            <li key={u.id} className="rounded-lg border border-border/60 bg-background/60 px-3 py-2 text-sm">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <Link to="/admin/customer-support/requests/$requestId" params={{ requestId: u.requestId }} className={`font-medium ${link}`}>{u.reference ?? t("ai_open_request")}</Link>
                <Badge tone={u.reviewedAt ? "muted" : "warn"}>{t(`ai_r_${u.reason}`)}</Badge>
                <span className={hint}>{fmt(u.at, lang)} · {(u.language ?? "").toUpperCase()} · {sectionName(lang, u.section) ?? t("none")}</span>
                <button type="button" className={u.reviewedAt ? "hidden" : `ml-auto text-xs ${link}`} disabled={busy} onClick={() => void markReviewed(u.id)}>{t("ai_review")}</button>
              </div>
              <p className="mt-1 whitespace-pre-wrap break-words text-foreground">{u.question || t("none")}</p>
            </li>
          ))}
        </ul>
      </section>

      <section className={card}>
        <h2 className="text-sm font-semibold text-foreground">{t("ai_errors")}</h2>
        <p className={page.errors.length ? "hidden" : `${hint} mt-2`}>{t("none")}</p>
        <ul className="mt-2 space-y-1 text-sm text-foreground">
          {page.errors.map((e, index) => (
            <li key={`${e.at}-${index}`} className="flex flex-wrap gap-x-2">
              <span className={hint}>{fmt(e.at, lang)}</span>
              <span>{t(`ai_kind_${e.kind}`)}</span>
              <span className="font-mono text-xs">{e.code}</span>
            </li>
          ))}
        </ul>
        <p className={`${hint} mt-2`}>{t("ai_errors_hint")}</p>
      </section>
    </>
  );
}

export function SupportAiPage() {
  const { t } = useSup();
  const load = useServerFn(loadSupportAiFn);
  const q = useSupQuery(["ai"], () => load());
  return (
    <Frame title={t("nav_ai")} intro={t("ai_intro")} back={<Back to="home" t={t} />}>
      <Loaded q={q} t={t}>{(page) => <Management page={page} t={t} />}</Loaded>
    </Frame>
  );
}

const assistError = (t: Tr, result: Extract<AiAssistResult, { ok: false }>): string =>
  t(result.code === "forbidden" ? "forbidden" : result.code === "off" ? "ai_off" : result.code === "limit" ? "ai_limit"
    : result.code === "busy" ? "ai_busy" : result.code === "not_configured" ? "ai_gen_missing" : "ai_failed");

/**
 * The operator's optional AI assistance on one request: a suggested reply, a summary of the
 * conversation and approved knowledge articles. A suggestion is a draft: "Use as draft" only
 * puts it into the reply box, where the operator edits it and sends it themselves.
 */
export function RequestAi({ requestId, allowed, canAnswer, onUse }: { requestId: string; allowed: boolean; canAnswer: boolean; onUse: (text: string) => void }) {
  const { t } = useSup();
  const assist = useServerFn(supportAiAssistFn);
  const find = useServerFn(supportKbFindFn);
  const [busy, setBusy] = useState<AiAssistKind | "find" | null>(null);
  const [own, setOwn] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);
  const [summary, setSummary] = useState<string | null>(null);
  const [hits, setHits] = useState<KbHit[] | null>(null);
  const [query, setQuery] = useState("");
  if (!allowed) return null;

  const run = async (kind: AiAssistKind) => {
    if (busy) return;
    setBusy(kind);
    try {
      const result = await assist({ data: { requestId, kind, own } });
      if (!result.ok) toast.error(assistError(t, result));
      else if (kind === "suggest") setDraft(result.text); else setSummary(result.text);
    } catch { toast.error(t("ai_failed")); } finally { setBusy(null); }
  };
  const search = async (event?: FormEvent) => {
    event?.preventDefault();
    if (busy) return;
    setBusy("find");
    try {
      const result = await find({ data: { requestId, ...(query.trim() ? { q: query.trim() } : {}) } });
      if (result.ok) setHits(result.data); else toast.error(supErrorText(t, result.code));
    } catch { toast.error(t("action_failed")); } finally { setBusy(null); }
  };
  const spin = (on: boolean) => <Loader2 className={on ? "h-4 w-4 animate-spin" : "hidden"} aria-hidden="true" />;
  const box = "mt-2 rounded-xl border border-border/60 bg-background/60 px-3 py-2 text-sm text-foreground";
  return (
    <section className={card}>
      <div className="flex flex-wrap items-center gap-2">
        <Sparkles className="h-4 w-4 text-primary" aria-hidden="true" />
        <h2 className="text-sm font-semibold text-foreground">{t("ai_panel")}</h2>
      </div>
      <p className={`${hint} mt-1`}>{t("ai_panel_hint")}</p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" variant="outline" className={canAnswer ? "" : "hidden"} disabled={busy !== null} onClick={() => void run("suggest")}>
          {spin(busy === "suggest")}<span>{t("ai_suggest")}</span>
        </Button>
        <Button type="button" size="sm" variant="outline" disabled={busy !== null} onClick={() => void run("summary")}>
          {spin(busy === "summary")}<span>{t("ai_summarize")}</span>
        </Button>
        <label htmlFor="ai-own-language" className={canAnswer ? "flex items-center gap-1.5 text-xs text-muted-foreground" : "hidden"}>
          <input id="ai-own-language" type="checkbox" className="h-3.5 w-3.5" checked={own} disabled={busy !== null} onChange={(event) => setOwn(event.target.checked)} />
          <span>{t("ai_own_language")}</span>
        </label>
      </div>

      <div className={draft === null ? "hidden" : box}>
        <p className={hint}>{t("ai_draft_label")}</p>
        <p className="mt-1 whitespace-pre-wrap break-words">{draft ?? ""}</p>
        <div className="mt-2 flex flex-wrap gap-2">
          <Button type="button" size="sm" onClick={() => { if (draft) onUse(draft); setDraft(null); }}><span>{t("ai_use")}</span></Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setDraft(null)}><span>{t("ai_discard")}</span></Button>
        </div>
      </div>
      <div className={summary === null ? "hidden" : box}>
        <p className={hint}>{t("ai_summary_label")}</p>
        <p className="mt-1 whitespace-pre-wrap break-words">{summary ?? ""}</p>
      </div>

      <form className="mt-3 flex flex-wrap items-center gap-2" onSubmit={(event) => void search(event)}>
        <input className={`${field} min-w-0 flex-1`} value={query} maxLength={200} placeholder={t("ai_find_ph")} aria-label={t("ai_find_ph")} disabled={busy !== null}
          onChange={(event) => setQuery(event.target.value)} />
        <Button type="submit" size="sm" variant="outline" disabled={busy !== null}>{spin(busy === "find")}<span>{t("ai_find")}</span></Button>
      </form>
      <p className={hits !== null && hits.length === 0 ? `${hint} mt-2` : "hidden"}>{t("ai_find_none")}</p>
      <ul className={hits?.length ? "mt-2 space-y-2" : "hidden"}>
        {(hits ?? []).map((hit) => (
          <li key={hit.id} className="rounded-xl border border-border/60 bg-background/60 px-3 py-2 text-sm text-foreground">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="min-w-0 break-words font-medium">{hit.title}</span>
              <Badge tone="muted">{t(`kb_kind_${hit.kind}`)}</Badge>
              <Badge tone="muted">{hit.language.toUpperCase()}</Badge>
            </div>
            <p className="mt-1 whitespace-pre-wrap break-words text-muted-foreground">{hit.body}</p>
            <button type="button" className={canAnswer ? `mt-1 text-xs ${link}` : "hidden"} onClick={() => onUse(hit.body)}>{t("ai_use")}</button>
          </li>
        ))}
      </ul>
    </section>
  );
}
