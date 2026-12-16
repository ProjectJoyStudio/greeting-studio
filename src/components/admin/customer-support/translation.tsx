// Translation Settings: switches for automatic translation, usage limits, the state of
// the existing DeepL connection and usage counters. Admin and Super Admin only; the
// server checks the role for every read and change, and every change is written to the
// administrative audit log.
import { useEffect, useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Badge, F, Fields, Tile, card, field, fmt, hint, tiles } from "@/components/admin/greeting-calendar/shared";
import { Button } from "@/components/ui/button";
import { checkSupportDeeplQuotaFn, loadSupportTranslationFn, saveSupportTranslationFn } from "@/lib/support/translation.functions";
import {
  estimatedCost, TR_AREAS, TR_DAILY_MAX, TR_LIMIT_MIN, TR_MONTHLY_MAX, TR_PERIODS,
  type SupTranslationPage, type SupTranslationSettings,
} from "@/lib/support/translation-model";
import { Back, Frame, Loaded, SUP_QUERY, supErrorText, useSup, useSupQuery, type Tr } from "./pages";

type Form = { enabled: boolean; customerEnabled: boolean; internalEnabled: boolean; daily: string; monthly: string; price: string; currency: string };
const formOf = (s: SupTranslationSettings): Form => ({
  enabled: s.enabled, customerEnabled: s.customerEnabled, internalEnabled: s.internalEnabled,
  daily: s.dailyLimit === null ? "" : String(s.dailyLimit), monthly: s.monthlyLimit === null ? "" : String(s.monthlyLimit),
  price: s.price === null ? "" : String(s.price), currency: s.currency ?? "EUR",
});

/** A whole number within the limits, null for an empty box, undefined for a value that cannot be saved. */
function limitOf(text: string, max: number): number | null | undefined {
  if (!text.trim()) return null;
  const value = Number(text);
  return Number.isInteger(value) && value >= TR_LIMIT_MIN && value <= max ? value : undefined;
}

function Check({ id, label, checked, disabled, onChange }: { id: string; label: string; checked: boolean; disabled: boolean; onChange: (next: boolean) => void }) {
  return (
    <label htmlFor={id} className="flex items-start gap-2 text-sm text-foreground">
      <input id={id} type="checkbox" className="mt-0.5 h-4 w-4" checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} />
      <span>{label}</span>
    </label>
  );
}

function Settings({ page, t }: { page: SupTranslationPage; t: Tr }) {
  const { lang } = useSup();
  const client = useQueryClient();
  const save = useServerFn(saveSupportTranslationFn);
  const [form, setForm] = useState<Form>(() => formOf(page.settings));
  const [busy, setBusy] = useState(false);
  const checkQuota = useServerFn(checkSupportDeeplQuotaFn);
  // undefined = not asked yet; null = DeepL reports no limit.
  const [quota, setQuota] = useState<{ used: number; limit: number } | null | undefined>(undefined);
  const askQuota = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const result = await checkQuota();
      if (result.ok) setQuota(result.data); else toast.error(supErrorText(t, result.code));
    } catch { toast.error(t("action_failed")); } finally { setBusy(false); }
  };
  const stored = JSON.stringify(page.settings);
  useEffect(() => { setForm(formOf(JSON.parse(stored) as SupTranslationSettings)); }, [stored]);
  const set = (patch: Partial<Form>) => setForm((prev) => ({ ...prev, ...patch }));

  const submit = async (resume: boolean) => {
    if (busy) return;
    const dailyLimit = limitOf(form.daily, TR_DAILY_MAX);
    const monthlyLimit = limitOf(form.monthly, TR_MONTHLY_MAX);
    const price = form.price.trim() ? Number(form.price.replace(",", ".")) : null;
    const currency = form.currency.trim().toUpperCase();
    if (dailyLimit === undefined || monthlyLimit === undefined || (price !== null && (!Number.isFinite(price) || price < 0 || price > 100000 || !/^[A-Z]{3}$/.test(currency)))) {
      toast.error(t("err_invalid"));
      return;
    }
    setBusy(true);
    try {
      const result = await save({ data: {
        enabled: form.enabled, customerEnabled: form.customerEnabled, internalEnabled: form.internalEnabled,
        dailyLimit, monthlyLimit, price, currency: price === null ? null : currency, resume,
      } });
      if (result.ok) toast.success(t("saved")); else toast.error(supErrorText(t, result.code));
    } catch { toast.error(t("action_failed")); } finally {
      setBusy(false);
      void client.invalidateQueries({ queryKey: [SUP_QUERY] });
    }
  };

  const c = page.connection;
  const price = page.settings.price;
  const money = (chars: number): string | null => {
    const cost = estimatedCost(chars, price);
    return cost === null ? null : `≈ ${cost.toFixed(2)} ${page.settings.currency ?? ""}`;
  };
  const number = (value: number) => value.toLocaleString(lang);
  return (
    <>
      <section className={card}>
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-sm font-semibold text-foreground">{t("tr_connection")}</h2>
          <Badge tone={!c.configured ? "bad" : c.pausedUntil ? "warn" : "good"}>
            {t(!c.configured ? "tr_conn_missing" : c.pausedUntil ? "tr_conn_paused" : "tr_conn_ready")}
          </Badge>
          <Badge tone={page.settings.enabled ? "good" : "muted"}>{t(page.settings.enabled ? "tr_state_on" : "tr_state_off")}</Badge>
        </div>
        <Fields>
          <F label={t("tr_service")}>DeepL{c.plan ? ` (${t(c.plan === "free" ? "tr_plan_free" : "tr_plan_pro")})` : ""}</F>
          <F label={t("tr_last_ok")}>{fmt(c.lastSuccessAt, lang) ?? t("none")}</F>
          <F label={t("tr_last_error")}>{c.lastErrorAt ? `${fmt(c.lastErrorAt, lang)} · ${t(`tr_err_${c.lastErrorCode ?? "unknown"}`)}` : t("none")}</F>
          <F label={t("tr_paused_until")}>{c.pausedUntil ? `${fmt(c.pausedUntil, lang)} · ${t(`tr_err_${c.pauseReason ?? "unknown"}`)}` : t("none")}</F>
          <F label={t("tr_waiting")}>{number(page.pending)}</F>
          <F label={t("tr_stored")}>{number(page.stored)}</F>
        </Fields>
        <p className={`${hint} mt-2`}>{t("tr_connection_hint")}</p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button type="button" size="sm" variant="outline" disabled={busy || !c.configured} onClick={() => void askQuota()}><span>{t("tr_quota_check")}</span></Button>
          <span className={quota === undefined ? "hidden" : "text-sm text-foreground"}>
            {quota ? `${quota.used.toLocaleString(lang)} ${t("of")} ${quota.limit.toLocaleString(lang)}` : t("tr_quota_none")}
          </span>
        </div>
        <p className={`${hint} mt-1`}>{t("tr_quota_hint")}</p>
        <Button type="button" size="sm" variant="outline" className={c.pausedUntil ? "mt-3" : "hidden"} disabled={busy} onClick={() => void submit(true)}>
          <span>{t("tr_resume")}</span>
        </Button>
      </section>

      <form className={`${card} space-y-4`} onSubmit={(event: FormEvent) => { event.preventDefault(); void submit(false); }}>
        <h2 className="text-sm font-semibold text-foreground">{t("tr_switches")}</h2>
        <div className="space-y-2">
          <Check id="tr-enabled" label={t("tr_enabled")} checked={form.enabled} disabled={busy} onChange={(enabled) => set({ enabled })} />
          <Check id="tr-customer" label={t("tr_customer")} checked={form.customerEnabled} disabled={busy} onChange={(customerEnabled) => set({ customerEnabled })} />
          <Check id="tr-internal" label={t("tr_internal")} checked={form.internalEnabled} disabled={busy} onChange={(internalEnabled) => set({ internalEnabled })} />
        </div>
        <p className={hint}>{t("tr_switches_hint")}</p>

        <h2 className="text-sm font-semibold text-foreground">{t("tr_limits")}</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="space-y-1 text-sm text-foreground" htmlFor="tr-daily">
            <span className="block">{t("tr_daily")}</span>
            <input id="tr-daily" inputMode="numeric" className={`${field} w-full`} value={form.daily} disabled={busy} placeholder={t("tr_no_limit")} onChange={(event) => set({ daily: event.target.value })} />
          </label>
          <label className="space-y-1 text-sm text-foreground" htmlFor="tr-monthly">
            <span className="block">{t("tr_monthly")}</span>
            <input id="tr-monthly" inputMode="numeric" className={`${field} w-full`} value={form.monthly} disabled={busy} placeholder={t("tr_no_limit")} onChange={(event) => set({ monthly: event.target.value })} />
          </label>
        </div>
        <p className={hint}>{t("tr_limits_hint")}</p>

        <h2 className="text-sm font-semibold text-foreground">{t("tr_price")}</h2>
        <div className="flex flex-wrap items-center gap-2">
          <input inputMode="decimal" aria-label={t("tr_price")} className={`${field} w-32`} value={form.price} disabled={busy} placeholder="—" onChange={(event) => set({ price: event.target.value })} />
          <input aria-label={t("tr_currency")} maxLength={3} className={`${field} w-20 uppercase`} value={form.currency} disabled={busy} onChange={(event) => set({ currency: event.target.value })} />
        </div>
        <p className={hint}>{t("tr_price_hint")}</p>

        <Button type="submit" size="sm" disabled={busy}><span>{t("save")}</span></Button>
        <p className={hint}>{t("tr_audit")}</p>
      </form>

      {TR_PERIODS.map((period) => {
        const u = page.usage[period];
        const total = u.customer.chars + u.internal.chars;
        const limit = period === "today" ? page.settings.dailyLimit : period === "month" ? page.settings.monthlyLimit : null;
        return (
          <section key={period} className="space-y-2">
            <h2 className="text-sm font-semibold text-foreground">{t(`tr_period_${period}`)}</h2>
            <div className={tiles}>
              <Tile label={t("tr_chars")} value={number(total)} note={limit === null ? money(total) ?? undefined : `${t("of")} ${number(limit)}${money(total) ? ` · ${money(total)}` : ""}`}
                {...(limit !== null && total >= limit ? { tone: "warn" as const } : {})} />
              {TR_AREAS.map((area) => (
                <Tile key={area} label={t(`tr_area_${area}`)} value={number(u[area].chars)}
                  note={`${t("tr_requests")}: ${number(u[area].requests)} · ${t("tr_messages")}: ${number(u[area].messages)}`} />
              ))}
              <Tile label={t("tr_failures")} value={number(u.customer.failures + u.internal.failures)}
                {...(u.customer.failures + u.internal.failures > 0 ? { tone: "warn" as const } : {})} />
            </div>
          </section>
        );
      })}
      <p className={hint}>{t(price === null ? "tr_cost_none" : "tr_cost_note")}</p>
    </>
  );
}

export function SupportTranslationPage() {
  const { t } = useSup();
  const load = useServerFn(loadSupportTranslationFn);
  const q = useSupQuery(["translation"], () => load());
  return (
    <Frame title={t("nav_translation")} intro={t("tr_intro")} back={<Back to="home" t={t} />}>
      <Loaded q={q} t={t}>{(page) => <Settings page={page} t={t} />}</Loaded>
    </Frame>
  );
}
