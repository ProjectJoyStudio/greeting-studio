import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Copy, Search } from "lucide-react";
import { toast } from "sonner";
import type { Lang } from "@/lib/i18n/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { storageAdminCustomerFiles } from "@/lib/storage/storage-admin.functions";
import { cfT } from "./customer-files-i18n";

type Any = any;
const PRODUCTS = ["create_card", "live_card", "pvg", "memory_book"];
const STATUSES = ["needs_review", "backup_verified", "backup_missing", "not_found", "in_recycle_bin"];
const card = "rounded-2xl border border-border/60 bg-card/80 p-4 sm:p-5 shadow-sm";
const fmtBytes = (n: number | null | undefined) => n == null ? null : n < 1024 ** 2 ? `${(n / 1024).toFixed(1)} KB` : n < 1024 ** 3 ? `${(n / 1024 ** 2).toFixed(1)} MB` : `${(n / 1024 ** 3).toFixed(2)} GB`;
const fmtDT = (s: string | null | undefined) => s ? new Date(s).toLocaleString() : null;
const selCls = "min-h-11 rounded-md border border-input bg-background px-3 text-sm";

export function CustomerFilesSection({ lang, searchRequest = null }: { lang: Lang; searchRequest?: { query: string; product: string } | null }) {
  const t = cfT(lang);
  const fn = useServerFn(storageAdminCustomerFiles);
  const [query, setQuery] = useState(""); const [product, setProduct] = useState(""); const [status, setStatus] = useState("");
  const [res, setRes] = useState<Any>(null); const [page, setPage] = useState(0); const [busy, setBusy] = useState(false);
  const unk = <span className="text-muted-foreground">{t("unknown")}</span>;
  const s = (v: string | null | undefined) => v ? t(`s_${v}`) : t("unknown");
  const copy = async (v: string) => { try { await navigator.clipboard.writeText(v); toast.success(t("copied")); } catch { /* clipboard unavailable */ } };
  const Id = ({ v }: { v: string | null | undefined }) => v ? <span className="inline-flex min-w-0 max-w-full items-center gap-1"><code className="min-w-0 break-all text-xs">{v}</code><button type="button" aria-label={t("copy")} title={t("copy")} className="shrink-0 rounded p-1 text-muted-foreground hover:bg-muted" onClick={() => void copy(v)}><Copy className="h-3.5 w-3.5" /></button></span> : unk;

  const run = async (p = 0, overrides: { product?: string; q?: string; status?: string } = {}) => {
    const q = overrides.q ?? query;
    if (!q.trim()) return;
    setBusy(true);
    try {
      const r = await fn({ data: { query: q, product: overrides.product ?? product, status: overrides.status ?? status, page: p } });
      if (r.ok) { setRes(r.data); setPage(p); } else toast.error(r.error === "query_too_short" ? t("err_query_too_short") : t("err"));
    } catch { toast.error(t("err")); } finally { setBusy(false); }
  };
  useEffect(() => {
    if (!searchRequest) return;
    setQuery(searchRequest.query);
    setProduct(searchRequest.product);
    setStatus("");
    void run(0, { q: searchRequest.query, product: searchRequest.product, status: "" });
  }, [searchRequest]);

  const total = res?.total ?? 0, pages = Math.max(1, Math.ceil(total / 25));

  return (
    <div className="space-y-4 min-w-0">
      <div className={card}>
        <h3 className="font-semibold">{t("tab")}</h3>
        <p className="mt-1 text-sm text-muted-foreground">{t("intro")}</p>
        <form className="mt-3 grid grid-cols-1 gap-2 md:grid-cols-[minmax(0,1fr)_auto_auto_auto]" onSubmit={(e) => { e.preventDefault(); void run(0); }}>
          <Input className="min-h-11" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("placeholder")} aria-label={t("placeholder")} />
          <select className={selCls} aria-label={t("all_products")} value={product} onChange={(e) => setProduct(e.target.value)}><option value="">{t("all_products")}</option>{PRODUCTS.map(p => <option key={p} value={p}>{t(`p_${p}`)}</option>)}</select>
          <select className={selCls} aria-label={t("all_statuses")} value={status} onChange={(e) => setStatus(e.target.value)}><option value="">{t("all_statuses")}</option>{STATUSES.map(p => <option key={p} value={p}>{t(`f_${p}`)}</option>)}</select>
          <Button type="submit" className="min-h-11" disabled={busy || !query.trim()}><Search className="mr-1 h-4 w-4" />{busy ? t("searching") : t("search")}</Button>
        </form>
      </div>

      {res ? <>
        <div className={card}>
          {res.owners.length === 0 ? <p className="text-sm text-muted-foreground">{t("no_owner")}</p> : res.owners.map((o: string) => <div key={o} className="text-sm"><span className="font-medium">{t("owner")}: </span><Id v={o} /></div>)}
          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
            {PRODUCTS.map(p => <button type="button" key={p} data-testid={`cf-summary-${p}`} onClick={() => { setProduct(p); void run(0, { product: p }); }} className={`rounded-xl border p-3 text-left min-w-0 ${product === p ? "border-primary bg-primary/5" : "border-border/60 bg-background"}`}>
              <div className="text-xs font-medium uppercase tracking-wide text-muted-foreground break-words">{t(`p_${p}`)}</div>
              <div className="mt-1 text-lg font-semibold">{res.summary[p]?.projects ?? 0} {t("projects")}</div>
              <div className="text-xs text-muted-foreground">{res.summary[p]?.files ?? 0} {t("files")}</div>
            </button>)}
          </div>
          {res.projects.length ? <ul className="mt-3 divide-y divide-border/60 text-sm">
            {res.projects.filter((p: Any) => !product || p.product === product).slice(0, 200).map((p: Any) => <li key={`${p.product}:${p.projectId}`} className="grid grid-cols-1 gap-1 py-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
              <div className="min-w-0"><span className="text-xs text-muted-foreground">{t(`p_${p.product}`)} · {t("project")}: </span>{p.projectId ? <Id v={p.projectId} /> : <span className="text-muted-foreground">{t("no_project")}</span>}<div className="text-xs text-muted-foreground">{p.files} {t("files")}{fmtBytes(p.bytes) ? ` · ${fmtBytes(p.bytes)}` : ""}</div></div>
              {p.projectId ? <Button size="sm" variant="outline" className="min-h-10 justify-self-start" onClick={() => { setQuery(p.projectId); void run(0, { q: p.projectId }); }}>{t("show_files")}</Button> : null}
            </li>)}
          </ul> : null}
        </div>

        <div className={card}>
          <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold">{t("results")}: {total}</h3>
            <div className="flex items-center gap-2"><Button size="sm" variant="outline" className="min-h-10" disabled={busy || page === 0} onClick={() => void run(page - 1)}>{t("prev")}</Button><span className="text-xs">{page + 1} / {pages}</span><Button size="sm" variant="outline" className="min-h-10" disabled={busy || page + 1 >= pages} onClick={() => void run(page + 1)}>{t("next")}</Button></div></div>
          <ul className="mt-3 space-y-3">
            {res.files.map((f: Any, i: number) => <li key={`${f.bucket}/${f.object_path}/${i}`} data-testid="cf-file" className="rounded-xl border border-border/60 bg-background p-3 text-sm min-w-0">
              <div className="flex flex-wrap items-center gap-2"><span className="font-semibold">{f.category}</span><span className="rounded-full border px-2 py-0.5 text-xs">{t(`p_${f.product}`)}</span><span className="rounded-full border px-2 py-0.5 text-xs">{s(f.stage)}</span>{f.ownership_state === "needs_review" ? <span className="rounded-full border border-destructive/40 bg-destructive/10 px-2 py-0.5 text-xs font-semibold text-destructive">{s("needs_review")}</span> : null}</div>
              <dl className="mt-2 grid grid-cols-1 gap-x-4 gap-y-1 sm:grid-cols-2 [&_dt]:text-xs [&_dt]:text-muted-foreground">
                <div className="min-w-0"><dt>{t("project")}</dt><dd><Id v={f.project_id} /></dd></div>
                <div className="min-w-0"><dt>{t("owner")}</dt><dd><Id v={f.owner_user_id} /></dd></div>
                <div className="min-w-0 sm:col-span-2"><dt>{t("location")}</dt><dd>{s(f.primary_provider)} · {s(f.primary_status)}<div><Id v={`${f.bucket}/${f.object_path}`} /></div></dd></div>
                <div><dt>{t("size")}</dt><dd>{fmtBytes(f.size_bytes) ?? unk}</dd></div>
                <div><dt>{t("created")}</dt><dd>{fmtDT(f.created_at) ?? unk}</dd></div>
                <div><dt>{t("backup")}</dt><dd>{f.backup_provider ? `${s(f.backup_provider)} · ` : ""}{s(f.backup_status)}{f.backup_verified_at ? ` · ${fmtDT(f.backup_verified_at)}` : ""}</dd></div>
                <div><dt>SHA-256</dt><dd>{s(f.sha256_state)}{f.backup_retry_count ? ` · ${t("retries")}: ${f.backup_retry_count}` : ""}</dd></div>
                {f.backup_provider ? <div className="min-w-0 sm:col-span-2"><dt>{t("backup_path")}</dt><dd><Id v={`b2/${f.object_path}`} />{f.backup_last_error ? <div className="text-xs text-muted-foreground break-all">{f.backup_last_error}</div> : null}</dd></div> : null}
                <div><dt>{t("delivery")}</dt><dd>{f.delivery_status && t(`d_${f.delivery_status}`) !== `d_${f.delivery_status}` ? t(`d_${f.delivery_status}`) : (f.delivery_status ?? (f.delivered_at ? "" : unk))}{f.delivered_at ? `${f.delivery_status ? " · " : ""}${fmtDT(f.delivered_at)}` : ""}{f.access_expires_at ? ` · ${t("d_until")} ${fmtDT(f.access_expires_at)}` : ""}</dd></div>
                <div><dt>{t("retention")}</dt><dd>{fmtDT(f.recycle_deadline) ?? t("not_active")}</dd></div>
                <div><dt>{t("cleanup")}</dt><dd>{s(f.cleanup_state)}</dd></div>
                <div><dt>{t("ownership")}</dt><dd>{s(f.ownership_state)}</dd></div>
              </dl>
            </li>)}
          </ul>
        </div>

        {res.unreferenced?.length ? <div className={card} data-testid="cf-unreferenced">
          <h3 className="font-semibold">{t("unref_title")} ({res.unreferenced.length})</h3>
          <p className="mt-1 text-xs text-muted-foreground">{t("unref_note")}</p>
          <ul className="mt-2 grid gap-2">
            {res.unreferenced.map((u: Any) => <li key={u.object_path} className="min-w-0 rounded-xl border border-border/60 bg-background p-3 text-sm">
              <div className="font-semibold">{t(`u_${u.category}`)}</div>
              <div className="text-xs text-muted-foreground">R2 · {s(u.r2_status)} · B2 · {s(u.b2_status)}{u.b2_sha256 ? " · SHA-256" : ""} · {fmtBytes(u.size_bytes) ?? ""}</div>
              <Id v={u.object_path} />
            </li>)}
          </ul>
        </div> : null}

        <div className={card}>
          <h3 className="font-semibold">{t("retention_title")}</h3>
          <p className="mt-1 text-xs text-muted-foreground">{t("retention_note")}</p>
          <ul className="mt-2 grid grid-cols-1 gap-1 text-sm sm:grid-cols-2">
            {res.retention.map((r: Any) => <li key={`${r.product}:${r.key}`} className="min-w-0 break-words">{t(`p_${r.product === "create_card" ? "create_card" : r.product === "live_card" ? "live_card" : r.product}`)} · {r.key}: <b>{r.value == null ? t("not_configured") : `${r.value} ${t("days")}`}</b> · {t("not_active")}</li>)}
          </ul>
        </div>
      </> : null}
    </div>
  );
}
