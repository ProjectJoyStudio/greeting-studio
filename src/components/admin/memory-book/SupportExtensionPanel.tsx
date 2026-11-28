import { useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { useI18n } from "@/lib/i18n";
import { adminExtendMemoryBook } from "@/lib/memory-book/admin-extension.functions";
import type { AdminExtensionInput, AdminExtensionResult } from "@/lib/memory-book/admin-extension";
import type { AdminBookRow } from "@/lib/memory-book/admin-books.functions";

export function SupportExtensionPanel({ book, onChanged }: { book: AdminBookRow; onChanged: () => void }) {
  const { t, lang } = useI18n();
  const extend = useServerFn(adminExtendMemoryBook);
  const [period, setPeriod] = useState<AdminExtensionInput["period"]>("week");
  const [reason, setReason] = useState("");
  const [preview, setPreview] = useState<AdminExtensionResult | null>(null);
  const [ack, setAck] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const key = useRef(crypto.randomUUID());
  const inFlight = useRef(false);
  const current = book.status === "completed" ? book.retentionExpiresAt : book.expiresAt;
  const date = (v?: string | null) => v ? new Date(v).toLocaleString(lang) : "—";
  const reset = () => { setPreview(null); setAck(false); setError(null); key.current = crypto.randomUUID(); };

  async function run(confirm: boolean) {
    if (inFlight.current || saved) return;
    if (reason.trim().length < 3 || reason.trim().length > 500) { setError(t("mba_err_invalid")); return; }
    inFlight.current = true; setBusy(true); setError(null);
    try {
      const result = await extend({ data: { bookId: book.id, requestKey: key.current, period, reason, confirm, expected: preview?.previous ?? null } });
      if (!result.ok) {
        const known = ["expired", "assets_unavailable", "date_changed", "invalid", "forbidden", "unsafe_state", "request_conflict"];
        setError(t(known.includes(result.error ?? "") ? `mba_err_${result.error}` : "mba_action_failed"));
        if (result.error === "date_changed") { setPreview(null); setAck(false); onChanged(); }
        return;
      }
      setPreview(result);
      if (confirm || result.repeated) { setSaved(true); onChanged(); }
    } catch { setError(t("mba_action_failed")); }
    finally { inFlight.current = false; setBusy(false); }
  }

  return <div className="space-y-3 border-y border-border py-5">
    <h4 className="font-semibold">{t("mba_support_title")}</h4>
    <dl className="grid gap-2 text-sm sm:grid-cols-2">
      <div><dt className="text-muted-foreground">{t(book.status === "completed" ? "mba_kept_until" : "mba_expires")}</dt><dd>{date(current)}</dd></div>
      {preview?.expiresAt && <div><dt className="text-muted-foreground">{t("mba_support_new")}</dt><dd className="font-semibold">{date(preview.expiresAt)}</dd></div>}
    </dl>
    {!saved && <>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="min-w-0 space-y-1 text-sm"><span className="block">{t("mba_support_period")}</span>
          <select value={period} disabled={busy} onChange={(e) => { setPeriod(e.target.value as AdminExtensionInput["period"]); reset(); }} className="w-full rounded-lg border border-border bg-background px-3 py-2">
            {(book.status === "completed" ? ["week", "month", "half_year", "year"] : ["week", "month"]).map((p) => <option key={p} value={p}>{t(`mba_period_${p}`)}</option>)}
          </select>
        </label>
        <label className="min-w-0 space-y-1 text-sm"><span className="block">{t("mba_support_reason")}</span>
          <textarea value={reason} maxLength={500} disabled={busy} onChange={(e) => { setReason(e.target.value); reset(); }} className="min-h-20 w-full rounded-lg border border-border bg-background px-3 py-2" />
        </label>
      </div>
      {!preview ? <Button disabled={busy || reason.trim().length < 3} onClick={() => void run(false)} className="h-auto min-h-11 whitespace-normal">{t(busy ? "mbd_working" : "mba_support_preview")}</Button> : <>
        <label className="flex items-start gap-3 text-sm"><Checkbox checked={ack} disabled={busy} onCheckedChange={(v) => setAck(v === true)} className="mt-0.5 shrink-0" />{t("mba_support_ack")}</label>
        <div className="flex flex-wrap gap-2"><Button disabled={!ack || busy} onClick={() => void run(true)} className="h-auto min-h-11 whitespace-normal">{t(busy ? "mbd_working" : "mba_support_confirm")}</Button>
        <Button variant="outline" disabled={busy} onClick={reset}>{t("mbx_cancel")}</Button></div>
      </>}
    </>}
    {saved && <p role="status" className="text-sm text-primary">{t("mba_support_saved")}</p>}
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
  </div>;
}
