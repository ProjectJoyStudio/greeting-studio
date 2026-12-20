// Accounting settings for financial documents (Order 35.4.2): the antivirus switch and the retention rules.
// Both are the Super Administrator's alone; the server refuses everyone else whatever the page shows.
// No retention period exists until one is set here: nothing is assumed about what the law requires.
import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";

import { Switch } from "@/components/ui/switch";
import { DOCUMENT_TYPES, RETENTION_BASES, RETENTION_MAX_MONTHS, type RetentionBasis, type RetentionRule } from "@/lib/accounting/documents";
import { loadRetentionFn, saveAntivirusFn, saveRetentionFn } from "@/lib/accounting/documents.functions";

import { typeName } from "./documents-forms";
import {
  Badge, Field, IDLE, Loaded, Note, StatusLine, area, card, heading, hint, plainButton, primaryButton, useAccountingQuery, useRefreshAccounting, wide,
  type Status, type Tr,
} from "./shared";

/** Antivirus scanning on or off. Off is the starting state; a detected threat stays closed either way. */
export function AntivirusSwitch({ enabled, superAdmin, t }: { enabled: boolean; superAdmin: boolean; t: Tr }) {
  const save = useServerFn(saveAntivirusFn);
  const refresh = useRefreshAccounting();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<Status>(IDLE);
  async function change(next: boolean) {
    setBusy(true);
    setStatus(IDLE);
    try {
      const result = await save({ data: { enabled: next } });
      setStatus(result.ok ? { kind: "saved" } : { kind: "error", code: result.code });
      await refresh();
    } catch {
      setStatus({ kind: "error", code: "failed" });
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className={`${card} space-y-3`}>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3">
        <div className="min-w-0">
          <h2 className={heading} id="antivirus-label">{t("av_title")}</h2>
          <p className={`${hint} mt-1`}>{t(enabled ? "av_on_note" : "av_off_note")}</p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Badge tone={enabled ? "good" : "muted"}>{t(enabled ? "av_on" : "av_off")}</Badge>
          {superAdmin && <Switch aria-labelledby="antivirus-label" checked={enabled} disabled={busy} onCheckedChange={(next) => void change(next)} />}
        </div>
      </div>
      <p className={hint}>{t("av_rule")}</p>
      {!superAdmin && <p className={hint}>{t("av_super_only")}</p>}
      <StatusLine status={status} t={t} />
    </section>
  );
}

type Mode = "none" | "indefinite" | "period";
function RuleRow({ docType, rule, superAdmin, t }: { docType: string; rule: RetentionRule | null; superAdmin: boolean; t: Tr }) {
  const save = useServerFn(saveRetentionFn);
  const refresh = useRefreshAccounting();
  const live = rule?.active ? rule : null;
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<Mode>(live ? (live.indefinite ? "indefinite" : "period") : "none");
  const [months, setMonths] = useState(rule?.months ? String(rule.months) : "");
  const [basis, setBasis] = useState<RetentionBasis | "">(rule ? rule.startBasis : "");
  const [yearEnd, setYearEnd] = useState(rule?.fromYearEnd ?? false);
  const [shorten, setShorten] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<Status>(IDLE);
  const [outcome, setOutcome] = useState<string | null>(null);
  const count = Number(months);
  const periodOk = mode !== "period" || (Number.isInteger(count) && count >= 1 && count <= RETENTION_MAX_MONTHS && basis !== "");
  const valid = (mode !== "none" || rule !== null) && periodOk && (!shorten || reason.trim().length >= 5);
  const summary = !live ? t("ret_not_set")
    : live.indefinite ? t("ret_indefinite")
    : `${live.months} ${t("ret_months")} · ${t(`ret_basis_${live.startBasis}`)}${live.fromYearEnd ? ` · ${t("ret_year_end_short")}` : ""}`;
  async function submit() {
    if (!valid) return;
    setBusy(true);
    setStatus(IDLE);
    setOutcome(null);
    try {
      const result = await save({ data: {
        docType, active: mode !== "none", indefinite: mode === "none" ? rule?.indefinite ?? true : mode === "indefinite",
        months: mode === "period" ? count : mode === "none" ? rule?.months ?? null : null,
        startBasis: mode === "period" && basis !== "" ? basis : rule?.startBasis ?? "document_date",
        fromYearEnd: mode === "period" ? yearEnd : rule?.fromYearEnd ?? false,
        shorten, reason: shorten ? reason.trim() : null, expectedVersion: rule?.version ?? 0,
      } });
      if (result.ok) {
        setStatus({ kind: "saved" });
        setOutcome(`${t("ret_out_set")}: ${result.set} · ${t("ret_out_extended")}: ${result.extended} · ${t("ret_out_kept")}: ${result.kept} · ${t("ret_out_shortened")}: ${result.shortened}`);
        setOpen(false);
        setShorten(false);
        setReason("");
      } else {
        setStatus({ kind: "error", code: result.code });
      }
      await refresh();
    } catch {
      setStatus({ kind: "error", code: "failed" });
    } finally {
      setBusy(false);
    }
  }
  return (
    <li className="space-y-2 rounded-xl border border-border/60 bg-background/60 p-3">
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2">
        <div className="min-w-0">
          <p className="break-words text-sm font-medium text-foreground">{typeName(t, docType)}</p>
          <p className={`${hint} mt-0.5 break-words`}>{summary}{rule && rule.documents > 0 ? ` · ${t("ret_documents")}: ${rule.documents}` : ""}</p>
        </div>
        <span className="flex shrink-0 items-center gap-2">
          <Badge tone={live ? "good" : "muted"}>{t(live ? "ret_set" : "ret_unset")}</Badge>
          {superAdmin && !open && <button type="button" className={plainButton} onClick={() => setOpen(true)}>{t("ret_change")}</button>}
        </span>
      </div>
      {open && (
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t("ret_mode")}>
              <select className={wide} value={mode} onChange={(e) => setMode(e.target.value as Mode)}>
                <option value="none">{t("ret_mode_none")}</option>
                <option value="indefinite">{t("ret_mode_indefinite")}</option>
                <option value="period">{t("ret_mode_period")}</option>
              </select>
            </Field>
            {mode === "period" && (
              <>
                <Field label={t("ret_period")} note={t("ret_period_note")}>
                  <input className={wide} inputMode="numeric" maxLength={4} value={months} onChange={(e) => setMonths(e.target.value.replace(/\D/g, ""))} />
                </Field>
                <Field label={t("ret_basis")}>
                  <select className={wide} value={basis} onChange={(e) => setBasis(RETENTION_BASES.find((b) => b === e.target.value) ?? "")}>
                    <option value="">{t("choose")}</option>
                    {RETENTION_BASES.map((b) => <option key={b} value={b}>{t(`ret_basis_${b}`)}</option>)}
                  </select>
                </Field>
                <label className="flex items-start gap-2 self-end text-xs text-foreground">
                  <input type="checkbox" className="mt-0.5" checked={yearEnd} onChange={(e) => setYearEnd(e.target.checked)} />
                  <span>{t("ret_year_end")}</span>
                </label>
              </>
            )}
          </div>
          <p className={hint}>{t(mode === "none" ? "ret_mode_none_note" : "ret_existing_note")}</p>
          {mode !== "none" && (
            <div className="space-y-2 rounded-lg border border-border/50 p-2">
              <label className="flex items-start gap-2 text-xs text-foreground">
                <input type="checkbox" className="mt-0.5" checked={shorten} onChange={(e) => setShorten(e.target.checked)} />
                <span>{t("ret_shorten")}</span>
              </label>
              {shorten && (
                <Field label={t("ret_shorten_reason")}>
                  <textarea className={area} rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
                </Field>
              )}
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className={primaryButton} disabled={busy || !valid} onClick={() => void submit()}>{t("save")}</button>
            <button type="button" className={plainButton} disabled={busy} onClick={() => setOpen(false)}>{t("cancel")}</button>
          </div>
        </div>
      )}
      <StatusLine status={status} t={t} />
      {outcome && <p className={hint}>{outcome}</p>}
    </li>
  );
}

export function RetentionTab({ superAdmin, t }: { superAdmin: boolean; t: Tr }) {
  const load = useServerFn(loadRetentionFn);
  const q = useAccountingQuery(["retention"], () => load());
  return (
    <div className="space-y-3">
      <Note>{t("ret_note")}</Note>
      {!superAdmin && <p className={hint}>{t("ret_super_only")}</p>}
      <Loaded q={q} t={t}>{(data) => {
        const types = [...new Set<string>([...DOCUMENT_TYPES, ...data.rules.map((r) => r.docType), ...data.usedTypes])];
        return (
          <section className={`${card} space-y-3`}>
            <h2 className={heading}>{t("ret_title")}</h2>
            <ul className="space-y-2">
              {types.map((k) => {
                const rule = data.rules.find((r) => r.docType === k) ?? null;
                return <RuleRow key={`${k}:${rule?.version ?? 0}`} docType={k} rule={rule} superAdmin={superAdmin} t={t} />;
              })}
            </ul>
          </section>
        );
      }}</Loaded>
    </div>
  );
}
