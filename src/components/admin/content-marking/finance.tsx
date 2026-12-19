// AI Content Marking Management: Marking Expenses (order 31). Admin and Super Admin only, checked
// on the server. Reported amounts are only what the engines really reported. Order 32.1: a file
// without a reported cost is estimated from its recorded usage when every engine that ran on it
// has a saved calculation rate, and is "unknown" otherwise, never zero. Reported and estimated
// amounts are shown side by side and never added. A warning threshold informs: it never stops, pauses or
// cancels an accepted customer order. Provider balances belong to the later Provider Finance
// Management section and are not kept here.
import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { FINANCE_MAX, amountIn, thresholdReached, type ExpenseGroup, type ExpenseWarning, type MarkExpenses, type MarkFinance, type Money } from "@/lib/content-marking/admin-model";
import { acknowledgeMarkWarningFn, loadMarkExpensesFn, loadMarkWarningsFn, saveMarkConfigFn } from "@/lib/content-marking/admin.functions";
import type { Lang } from "@/lib/i18n/types";
import {
  Badge, Loaded, RangeBar, Shell, Table, Tile, card, coded, field, fmt, heading, hint, money, plainButton, primaryButton, td, tiles,
  useBounds, useMark, useMarkQuery, type PageProps, type Tr,
} from "./shared";

export function MarkingExpensesPage({ search, setSearch }: PageProps) {
  const { t, lang } = useMark();
  const bounds = useBounds(search, "month");
  const load = useServerFn(loadMarkExpensesFn);
  const q = useMarkQuery(["expenses", bounds.from, bounds.to], () => load({ data: { from: bounds.from, to: bounds.to } }));
  const forbidden = q.data && !q.data.ok && q.data.code === "forbidden";
  return (
    <Shell t={t} title={t("nav_expenses")} intro={t("exp_intro")}>
      {forbidden ? <p role="alert" className={`${card} text-sm text-destructive`}>{t("exp_forbidden")}</p> : (
        <>
          <Warnings t={t} lang={lang} />
          <RangeBar t={t} search={search} setSearch={setSearch} fallback="month" />
          <Loaded q={q} t={t}>
            {(x) => {
              const f = x.finance.value;
              const today = amountIn(x.today, f.currency);
              const month = amountIn(x.this_month, f.currency);
              const dayHit = thresholdReached(today, f.dailyWarning);
              const monthHit = thresholdReached(month, f.monthlyWarning);
              return (
                <div className="space-y-5">
                  {(dayHit || monthHit) && (
                    <p role="alert" className={`${card} border-amber-500/40 text-sm text-amber-700`}>
                      {t("exp_warning")} {dayHit ? `${t("exp_today")}: ${money(today, f.currency, lang)}. ` : ""}{monthHit ? `${t("exp_month")}: ${money(month, f.currency, lang)}.` : ""}
                    </p>
                  )}
                  <section className="space-y-2">
                    <h2 className={heading}>{t("exp_period")}</h2>
                    <div className={tiles}>
                      {x.reported.length === 0
                        ? <Tile label={t("exp_reported")} value={money(0, f.currency, lang)} note={t("exp_reported_note")} />
                        : x.reported.map((r) => <Tile key={r.currency} label={t("exp_reported")} value={money(r.amount, r.currency, lang)} note={`${t("exp_files")}: ${r.files}`} />)}
                      <Tile label={t("exp_unknown")} value={x.unknown} note={t("exp_unknown_note")} tone={x.unknown > 0 ? "warn" : undefined} />
                      {x.estimated.length === 0
                        ? <Tile label={t("exp_estimated")} value="—" note={t("exp_estimated_none")} />
                        : x.estimated.map((r) => <Tile key={r.currency} label={t("exp_estimated")} value={money(r.amount, r.currency, lang)} note={`${t("exp_estimated_how")} · ${t("exp_files")}: ${r.files}`} />)}
                      <Tile label={t("exp_today")} value={money(today, f.currency, lang)} note={f.dailyWarning !== null ? `${t("exp_threshold")}: ${money(f.dailyWarning, f.currency, lang)}` : t("exp_no_threshold")} tone={dayHit ? "warn" : undefined} />
                      <Tile label={t("exp_month")} value={money(month, f.currency, lang)} note={f.monthlyWarning !== null ? `${t("exp_threshold")}: ${money(f.monthlyWarning, f.currency, lang)}` : t("exp_no_threshold")} tone={monthHit ? "warn" : undefined} />
                      {x.today_estimated.length > 0 && <Tile label={t("exp_today_estimated")} value={moneyList(x.today_estimated, lang)} note={t("exp_estimated_how")} />}
                      {x.this_month_estimated.length > 0 && <Tile label={t("exp_month_estimated")} value={moneyList(x.this_month_estimated, lang)} note={t("exp_estimated_how")} />}
                    </div>
                  </section>
                  <Groups t={t} lang={lang} title={t("exp_by_provider")} first={t("provider")} rows={x.by_provider} name={(g) => g.key || t("exp_no_provider")} />
                  <Groups t={t} lang={lang} title={t("exp_by_engine")} first={t("eng_engine")} rows={x.by_engine} name={(g) => g.key || t("exp_no_engine")} />
                  <Groups t={t} lang={lang} title={t("exp_by_product")} first={t("product")} rows={x.by_product}
                    name={(g) => `${coded(t, "product", g.key)} · ${coded(t, "media", g.media ?? null) ?? t("na")}`} />
                  <Series t={t} lang={lang} title={t("exp_daily")} first={t("exp_day")}
                    reported={x.daily.map((d) => ({ ...d, label: d.day }))} estimated={x.daily_estimated.map((d) => ({ ...d, label: d.day }))} />
                  <Series t={t} lang={lang} title={t("exp_monthly")} first={t("exp_month_col")}
                    reported={x.monthly.map((d) => ({ ...d, label: d.month }))} estimated={x.monthly_estimated.map((d) => ({ ...d, label: d.month }))} />
                  <section className="space-y-2">
                    <h2 className={heading}>{t("exp_batches")}</h2>
                    <p className={hint}>{t("exp_batches_hint")}</p>
                    {x.batches.length === 0 ? <p className={`${card} ${hint}`}>{t("empty")}</p> : (
                      <div className={tiles}>
                        {x.batches.map((b) => <Tile key={b.currency} label={t("exp_batches_spent")} value={money(b.spent, b.currency, lang)} note={`${t("exp_batches_limit")}: ${money(b.limit, b.currency, lang)}`} />)}
                      </div>
                    )}
                  </section>
                  <ThresholdForm t={t} data={x} />
                  <p className={`${card} text-xs text-muted-foreground`}>{t("exp_rates_note")}</p>
                  <p className={`${card} text-xs text-muted-foreground`}>{t("exp_finance_note")}</p>
                </div>
              );
            }}
          </Loaded>
        </>
      )}
    </Shell>
  );
}

/**
 * Reached warning thresholds (order 32). Each one was sent once to every Admin and Super Admin
 * through the site's in-app notifications and stays listed here until someone acknowledges it.
 * Reported, unknown and estimated costs are separate columns; nothing is added together.
 */
function Warnings({ t, lang }: { t: Tr; lang: Lang }) {
  const client = useQueryClient();
  const load = useServerFn(loadMarkWarningsFn);
  const acknowledge = useServerFn(acknowledgeMarkWarningFn);
  const q = useMarkQuery(["warnings"], () => load());
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const confirm = async (w: ExpenseWarning) => {
    if (busy) return;
    setBusy(w.id);
    setFailed(false);
    try {
      const result = await acknowledge({ data: { warningId: w.id } });
      if (!result.ok) setFailed(true);
    } catch {
      setFailed(true);
    } finally {
      await client.invalidateQueries({ queryKey: ["content-marking-admin", "warnings"] });
      setBusy(null);
    }
  };
  return (
    <section className="space-y-2">
      <h2 className={heading}>{t("warn_title")}</h2>
      <p className={`${hint} max-w-3xl`}>{t("warn_hint")}</p>
      <Loaded q={q} t={t}>
        {(x) => x.warnings.length === 0 ? <p className={`${card} ${hint}`}>{t("warn_none")}</p> : (
          <Table head={[t("warn_period"), t("warn_threshold"), t("warn_reported"), t("warn_unknown_files"), t("warn_estimated"), t("warn_reached"), t("warn_state"), ""]}>
            {x.warnings.map((w) => (
              <tr key={w.id} className={w.acknowledged_at ? "" : "bg-amber-500/5"}>
                <td className={td}>{t(`warn_scope_${w.scope}`)} · {w.period}</td>
                <td className={td}>{money(w.threshold, w.currency, lang)}</td>
                <td className={td}>{money(w.reported, w.currency, lang)}</td>
                <td className={td}>{w.unknown_files}</td>
                <td className={td}>{w.estimated === null ? t("warn_estimated_none") : money(w.estimated, w.currency, lang)}</td>
                <td className={td}>{fmt(w.first_reached_at, lang)}</td>
                <td className={td}>{w.acknowledged_at ? <Badge tone="muted">{t("warn_acknowledged")}</Badge> : <Badge tone="warn">{t("warn_open")}</Badge>}</td>
                <td className={td}>{!w.acknowledged_at && <button type="button" className={plainButton} disabled={busy !== null} onClick={() => void confirm(w)}>{t("warn_ack")}</button>}</td>
              </tr>
            ))}
          </Table>
        )}
      </Loaded>
      {failed && <p role="alert" className="text-xs text-destructive">{t("act_failed")}</p>}
    </section>
  );
}

/** Amounts of several currencies side by side; they are never converted or added. */
const moneyList = (list: readonly Money[], lang: Lang): string => list.map((m) => money(m.amount, m.currency, lang)).join(" · ");

function Groups({ t, lang, title, first, rows, name }: { t: Tr; lang: Lang; title: string; first: string; rows: ExpenseGroup[]; name: (g: ExpenseGroup) => string }) {
  return (
    <section className="space-y-2">
      <h2 className={heading}>{title}</h2>
      {rows.length === 0 ? <p className={`${card} ${hint}`}>{t("empty")}</p> : (
        <Table head={[first, t("exp_reported"), t("exp_estimated"), t("exp_files"), t("exp_estimated_files"), t("exp_unknown")]}>
          {rows.map((g) => (
            <tr key={`${g.key}:${g.media ?? ""}`}>
              <td className={td}>{name(g)}</td>
              <td className={td}>{g.amount === null ? <Badge tone="muted">{t("exp_not_reported")}</Badge> : money(g.amount, g.currency, lang)}</td>
              <td className={td}>{g.estimated.length === 0 ? "—" : moneyList(g.estimated, lang)}</td>
              <td className={td}>{g.files}</td>
              <td className={td}>{g.estimated_files}</td>
              <td className={td}>{g.unknown}</td>
            </tr>
          ))}
        </Table>
      )}
    </section>
  );
}

type SeriesRow = { label: string; currency: string; amount: number; files: number };
function Series({ t, lang, title, first, reported, estimated }: { t: Tr; lang: Lang; title: string; first: string; reported: SeriesRow[]; estimated: SeriesRow[] }) {
  // One line per period and currency, with the reported and the estimated amount in their own columns.
  const lines = new Map<string, { label: string; currency: string; reported: SeriesRow | null; estimated: SeriesRow | null }>();
  for (const [kind, list] of [["reported", reported], ["estimated", estimated]] as const) {
    for (const row of list) {
      const key = `${row.label}:${row.currency}`;
      const line = lines.get(key) ?? { label: row.label, currency: row.currency, reported: null, estimated: null };
      line[kind] = row;
      lines.set(key, line);
    }
  }
  const rows = [...lines.values()].sort((a, b) => b.label.localeCompare(a.label) || a.currency.localeCompare(b.currency));
  return (
    <section className="space-y-2">
      <h2 className={heading}>{title}</h2>
      {rows.length === 0 ? <p className={`${card} ${hint}`}>{t("empty")}</p> : (
        <Table head={[first, t("exp_reported"), t("exp_files"), t("exp_estimated"), t("exp_estimated_files")]}>
          {rows.map((r) => (
            <tr key={`${r.label}:${r.currency}`}>
              <td className={td}>{r.label}</td>
              <td className={td}>{r.reported ? money(r.reported.amount, r.currency, lang) : "—"}</td>
              <td className={td}>{r.reported?.files ?? 0}</td>
              <td className={td}>{r.estimated ? money(r.estimated.amount, r.currency, lang) : "—"}</td>
              <td className={td}>{r.estimated?.files ?? 0}</td>
            </tr>
          ))}
        </Table>
      )}
    </section>
  );
}

const asText = (value: number | null) => (value === null ? "" : String(value));
const asAmount = (text: string): number | null | undefined => {
  if (text.trim() === "") return null;
  const n = Number(text);
  return Number.isFinite(n) && n >= 0 && n <= FINANCE_MAX ? n : undefined;
};

function ThresholdForm({ t, data }: { t: Tr; data: MarkExpenses }) {
  const stored = data.finance;
  const client = useQueryClient();
  const save = useServerFn(saveMarkConfigFn);
  const [daily, setDaily] = useState(asText(stored.value.dailyWarning));
  const [monthly, setMonthly] = useState(asText(stored.value.monthlyWarning));
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => { setDaily(asText(stored.value.dailyWarning)); setMonthly(asText(stored.value.monthlyWarning)); }, [stored.value.dailyWarning, stored.value.monthlyWarning, stored.version]);
  const d = asAmount(daily);
  const m = asAmount(monthly);
  const valid = d !== undefined && m !== undefined;
  const changed = d !== stored.value.dailyWarning || m !== stored.value.monthlyWarning;
  const submit = async () => {
    if (busy || d === undefined || m === undefined || !changed) return;
    setBusy(true);
    setNote(null);
    const value: MarkFinance = { currency: stored.value.currency, dailyWarning: d, monthlyWarning: m };
    try {
      const result = await save({ data: { section: "finance", value, expectedVersion: stored.version } });
      setNote(result.ok ? "saved" : `save_${result.code}`);
    } catch {
      setNote("save_failed");
    } finally {
      await client.invalidateQueries({ queryKey: ["content-marking-admin", "expenses"] });
      setBusy(false);
    }
  };
  const label = "flex flex-col gap-1 text-xs text-muted-foreground";
  return (
    <form className={card} onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <h2 className={heading}>{t("thr_title")}</h2>
      <p className={`${hint} mt-1 max-w-3xl`}>{t("thr_hint")}</p>
      <div className="mt-3 flex flex-wrap items-end gap-3">
        <label className={label}>
          {t("thr_daily")} ({stored.value.currency})
          <input type="number" inputMode="decimal" min={0} max={FINANCE_MAX} step="0.01" className={`${field} w-40`} value={daily} disabled={busy} onChange={(e) => setDaily(e.target.value)} />
        </label>
        <label className={label}>
          {t("thr_monthly")} ({stored.value.currency})
          <input type="number" inputMode="decimal" min={0} max={FINANCE_MAX} step="0.01" className={`${field} w-40`} value={monthly} disabled={busy} onChange={(e) => setMonthly(e.target.value)} />
        </label>
        <button type="submit" className={primaryButton} disabled={busy || !valid || !changed}>{t("save")}</button>
      </div>
      <p className={`${hint} mt-2`}>{t("thr_empty")}</p>
      {note && <p role="status" className={`mt-2 text-xs ${note === "saved" ? "text-muted-foreground" : "text-destructive"}`}>{t(note)}</p>}
    </form>
  );
}
