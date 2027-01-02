import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ChevronDown, ChevronUp, Loader2, RotateCcw, Search, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useI18n } from "@/lib/i18n";
import { useAdminRole } from "@/lib/admin/role";
import {
  findRecoverableCards,
  getCreateCardOrderDetails,
  listRecoveryGrants,
  purgeCardVariant,
  recoverCardVariant,
  setRecoveryGrant,
} from "@/lib/admin/card-recovery.functions";
import type { CreateCardOrderSummary, CreateCardOrderVariant } from "@/lib/admin/card-orders";
import { CardIdCell, CardThumbnail } from "./CardThumbnail";
import { OrderMusicHistory } from "./OrderMusicHistory";

/** Unified Create Card order management: all users, variants and drafts. */
export function CardRecoveryPanel() {
  const { t, lang } = useI18n();
  const qc = useQueryClient();
  const find = useServerFn(findRecoverableCards);
  const detailsFn = useServerFn(getCreateCardOrderDetails);
  const recover = useServerFn(recoverCardVariant);
  const [query, setQuery] = useState("");
  const [submitted, setSubmitted] = useState("");
  const [direction, setDirection] = useState<"asc" | "desc">("desc");
  const [page, setPage] = useState(0);
  const [itemPage, setItemPage] = useState(0);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [purgeTarget, setPurgeTarget] = useState<{ orderKey: string; row: CreateCardOrderVariant } | null>(null);

  const results = useQuery({
    queryKey: ["admin-card-recovery", submitted, direction, page],
    queryFn: () => find({ data: { query: submitted, direction, page } }),
    retry: false,
  });
  const details = useQuery({
    queryKey: ["admin-card-order", expanded, itemPage],
    queryFn: () => detailsFn({ data: { orderKey: expanded!, page:itemPage } }),
    enabled: Boolean(expanded),
    retry: false,
  });
  const recoverM = useMutation({
    mutationFn: (v: { orderKey: string; imageId: string; kind: "card" | "draft" }) => recover({ data: v }),
    onSuccess: (r) => {
      toast.success(r.mode === "edit" ? t("co_open_rule") : t("co_completed_rule"));
      qc.invalidateQueries({ queryKey: ["admin-card-recovery"] });
      qc.invalidateQueries({ queryKey: ["admin-card-order"] });
      qc.invalidateQueries({ queryKey: ["admin-deleted-cards"] });
    },
    onError: (e) => toast.error(e instanceof Error && e.message === "card_expired" ? t("co_reason_expired") : t("co_error")),
  });
  const fmt = (d: string | null) => d
    ? new Date(d).toLocaleString(lang, { year: "numeric", month: "short", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", timeZoneName: "short" })
    : t("co_no_event");

  return (
    <section className="mb-8 rounded-2xl border border-border/60 bg-card p-5" data-testid="card-recovery">
      <h2 className="font-display text-lg font-semibold text-foreground">{t("co_title")}</h2>
      <p className="mt-1 text-sm text-muted-foreground">{t("co_sub")}</p>
      <form className="mt-4 flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); setSubmitted(query.trim()); setPage(0); setExpanded(null); }}>
        <input aria-label={t("co_search")} placeholder={t("co_search")} value={query} onChange={(e) => setQuery(e.target.value)} className="min-w-0 flex-1 rounded-md border border-border/60 bg-background px-3 py-2 text-sm" />
        <button type="submit" className="inline-flex items-center gap-1.5 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground"><Search className="h-4 w-4" /> {t("co_find")}</button>
        {submitted && <button type="button" onClick={() => { setQuery(""); setSubmitted(""); setPage(0); }} className="rounded-md border border-border/60 px-4 py-2 text-sm hover:bg-secondary">{t("co_clear")}</button>}
        <button type="button" onClick={() => {setDirection((d) => d === "desc" ? "asc" : "desc"); setPage(0);}} className="rounded-md border border-border/60 px-4 py-2 text-sm hover:bg-secondary">{t("co_sort")}: {direction === "desc" ? "↓" : "↑"}</button>
      </form>

      {results.isFetching && <Loader2 className="mt-4 h-4 w-4 animate-spin" />}
      {results.error && <div role="alert" className="mt-4 space-y-2 text-sm text-destructive"><p>{results.error.message === "forbidden" ? t("cr_not_allowed") : t("co_error")}</p><button type="button" onClick={() => void results.refetch()} className="rounded-md border border-border/60 px-3 py-1.5">{t("co_retry")}</button></div>}
      {results.data && results.data.total === 0 && <p className="mt-4 text-sm text-muted-foreground">{t("co_empty")}</p>}

      {results.data && <div className="mt-4 grid grid-cols-2 gap-3 rounded-lg border border-border/50 p-3 lg:grid-cols-3">
        <Summary label={t("co_packages")} value={results.data.stats.purchased === null ? t("co_unknown") : String(results.data.stats.purchased)} />
        <Summary label={t("co_images")} value={String(results.data.stats.generated)} />
        <Summary label={t("co_delivered_count")} value={String(results.data.stats.completedCards)} />
        <Summary label={t("co_completed_packages")} value={String(results.data.stats.completedPackages)} />
        <Summary label={t("co_pending")} value={String(results.data.stats.pending)} />
        <Summary label={t("co_remaining")} value={String(results.data.stats.remaining)} />
      </div>}
      <div className="mt-4 space-y-3">
        {(results.data?.rows ?? []).map((order) => (
          <article key={order.key} className="overflow-hidden rounded-xl border border-border/60 bg-background/50">
            <button type="button" onClick={() => {setExpanded((key) => key === order.key ? null : order.key); setItemPage(0);}} aria-expanded={expanded === order.key} className="w-full p-4 text-left hover:bg-secondary/40">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="grid min-w-0 flex-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
                  <Summary label={t("co_order")}><CardIdCell id={order.id} full /></Summary>
                  <Summary label={t("co_user")}>{order.user_id ? <CardIdCell id={order.user_id} full /> : "—"}</Summary>
                  <Summary label={t("co_created")} value={fmt(order.created_at)} />
                  <Summary label={t("co_purchase_date")} value={fmt(order.purchase_at)} />
                  <Summary label={t("co_paid")} value={order.paid_credits === null ? t("co_unknown") : String(order.paid_credits)} />
                  <Summary label={t("co_purchased")} value={order.purchased_generations === null ? t("co_unknown") : String(order.purchased_generations)} />
                  <Summary label={t("co_pending")} value={String(order.pending_count)} />
                  <Summary label={t("co_remaining")} value={String(order.remaining_generations)} />
                  <Summary label={t("co_unfinished")} value={String(order.unfinished_count)} />
                  <Summary label={t("co_status")} value={t(order.status === "in_progress" ? "co_open" : `co_order_${order.status}`)} />
                  <Summary label={t("co_images")} value={String(order.total_images)} />
                  <Summary label={t("co_delivered_count")} value={String(order.completed_count)} />
                  <Summary label={t("co_completed_at")} value={order.completed_at ? fmt(order.completed_at) : t("co_no_completion")} />
                  <Summary label={t("co_deadline")} value={order.purge_after ? fmt(order.purge_after) : t("co_no_deadline")} />
                </div>
                <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-border/60 px-3 py-1.5 text-xs">{expanded === order.key ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}{t(expanded === order.key ? "co_collapse" : "co_expand")}</span>
              </div>
            </button>

            {expanded === order.key && (
              <div className="border-t border-border/60 p-4">
                {order.package_id && <p className="mb-3 break-all text-xs text-muted-foreground">{t("co_package")}: {order.package_id}</p>}
                <p className="mb-4 text-xs text-muted-foreground">{t(order.status === "completed" ? "co_completed_rule" : "co_open_rule")}</p>
                {order.historical_unknown && <p className="mb-4 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">{t("co_identity_unknown")}</p>}
                {details.isPending && <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />{t("co_loading")}</div>}
                {details.error && <div role="alert" className="space-y-2 text-sm text-destructive"><p>{t("co_error")}</p><button type="button" onClick={() => void details.refetch()} className="rounded-md border border-border/60 px-3 py-1.5">{t("co_retry")}</button></div>}
                {details.data?.variants.length === 0 && <p className="text-sm text-muted-foreground">{t("co_no_images")}</p>}
                <div className="space-y-3">
                  {(details.data?.variants ?? []).map((row) => (
                    <div key={`${row.kind}:${row.id}`} className="grid gap-3 rounded-lg border border-border/50 bg-card p-3 md:grid-cols-[auto_minmax(0,1fr)_auto]">
                      <div className="flex items-start gap-3">
                        <CardThumbnail cardId={row.id} draft={row.kind === "draft"} />
                        <div className="min-w-0 md:hidden"><CardIdCell id={row.id} /><Status row={row} /></div>
                      </div>
                      <div className="min-w-0 space-y-2 text-xs">
                        <div className="hidden md:block"><div className="mb-1 text-[11px] text-muted-foreground">{t(row.kind === "draft" ? "co_draft_id" : "co_variant")}</div><CardIdCell id={row.id} full /></div>
                        <div className="hidden md:block"><Status row={row} /></div>
                        {row.kind === "draft" && row.source_card_id && <p className="break-all text-muted-foreground">{t("co_original_id")}: {row.source_card_id}</p>}
                        <p className="font-medium text-foreground">{row.title ?? t("co_no_title")}</p>
                        <p className="text-muted-foreground">{t("co_generated")}: {fmt(row.created_at)}</p>
                        {row.delivered_at && <p className="text-muted-foreground">{t("co_completed_at")}: {fmt(row.delivered_at)}</p>}
                        <p className="text-muted-foreground">{t("co_deadline")}: {row.purge_after ? fmt(row.purge_after) : t("co_no_deadline")}</p>
                        <StorageCell row={row} />
                        {row.kind === "card" && row.session_key && <OrderMusicHistory ownerId={order.user_id} sessionKey={row.session_key} />}
                        {!row.can_recover && row.recovery_reason && <p className="text-muted-foreground"><span className="font-medium text-foreground">{t("co_not_recoverable")}:</span> {t(`co_reason_${row.recovery_reason}`)}</p>}
                      </div>
                      <div className="flex flex-wrap items-start gap-2 md:max-w-56 md:justify-end">
                        {row.can_recover && (
                          <button type="button" onClick={() => recoverM.mutate({ orderKey: order.key, imageId: row.id, kind: row.kind })} disabled={recoverM.isPending} className="inline-flex items-center gap-1.5 rounded-full border border-border/60 px-3 py-1.5 text-xs hover:bg-secondary disabled:opacity-60">
                            <RotateCcw className="h-3.5 w-3.5" />{t(row.recovery_mode === "redownload" ? "co_recover_download" : "co_recover_edit")}
                          </button>
                        )}
                        {row.can_purge && row.status !== "unavailable" && (
                          <button type="button" onClick={() => setPurgeTarget({ orderKey: order.key, row })} className="inline-flex items-center gap-1.5 rounded-full border border-destructive/40 px-3 py-1.5 text-xs text-destructive hover:bg-destructive/10"><Trash2 className="h-3.5 w-3.5" />{t("co_delete")}</button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
                <Paging page={itemPage} total={details.data?.item_total ?? 0} onChange={setItemPage} />
              </div>
            )}
          </article>
        ))}
      </div>
      <Paging page={page} total={results.data?.total ?? 0} onChange={p => {setPage(p);setExpanded(null);}} />
      {purgeTarget && <PurgeDialog orderKey={purgeTarget.orderKey} row={purgeTarget.row} onClose={() => setPurgeTarget(null)} />}
      <RecoveryGrants />
    </section>
  );
}

function Summary({ label, value, children }: { label: string; value?: string; children?: React.ReactNode }) {
  return <div className="min-w-0"><div className="text-[11px] uppercase tracking-wide text-muted-foreground">{label}</div><div className="mt-1 break-words text-xs text-foreground">{children ?? value}</div></div>;
}

function Status({ row }: { row: CreateCardOrderVariant }) {
  const { t } = useI18n();
  return <div className="text-xs font-medium text-foreground">{t(`co_vs_${row.status}`)}{row.selected && row.status !== "selected" ? ` · ${t("co_vs_selected")}` : ""}{row.recovered_at && row.status !== "restored" ? ` · ${t("co_vs_restored")}` : ""}{row.deleted_at && row.status !== "deleted" && row.status !== "unavailable" ? ` · ${t("co_vs_deleted")}` : ""}</div>;
}

function copies(f: CreateCardOrderVariant["storage"]["original"]): string {
  if (!f) return "—";
  return f.location === "r2" ? `R2: ${f.r2} · B2: ${f.b2}` : `Legacy: ${f.legacy}`;
}

function StorageCell({ row }: { row: CreateCardOrderVariant }) {
  const { t } = useI18n();
  const { original, final, verdict } = row.storage;
  const sha = (f: typeof original) => !f || f.location !== "r2" ? null : f.r2Sha && f.b2Sha ? (f.r2Sha === f.b2Sha ? t("cr_sha_ok") : t("cr_sha_bad")) : t("cr_sha_none");
  return <div className="space-y-1" data-testid="card-storage"><div><span className="text-muted-foreground">{t("co_original")}:</span> {copies(original)}{sha(original) ? ` · ${sha(original)}` : ""}</div><div><span className="text-muted-foreground">{t("co_final")}:</span> {final ? `${copies(final)}${sha(final) ? ` · ${sha(final)}` : ""}` : "—"}</div>{verdict === "unknown" && <div className="text-amber-600">{t("cr_check_unknown")}</div>}</div>;
}

function PurgeDialog({ orderKey, row, onClose }: { orderKey: string; row: CreateCardOrderVariant; onClose: () => void }) {
  const { t } = useI18n();
  const qc = useQueryClient();
  const purge = useServerFn(purgeCardVariant);
  const [word, setWord] = useState("");
  const m = useMutation({
    mutationFn: () => purge({ data: { orderKey, imageId: row.id, kind: row.kind, confirm: "DELETE" } }),
    onSuccess: (r) => {
      if (r.outcome === "COMPLETED") { toast.success(t("co_deleted")); onClose(); }
      else if (r.outcome === "REFUSED_RETENTION") toast.success(t("co_draft_retired"));
      else toast.error(`${t("cr_purge_partial")} (${r.outcome}${r.counts ? `, ${r.counts.unresolved} unresolved` : ""})`);
      qc.invalidateQueries({ queryKey: ["admin-card-recovery"] });
      qc.invalidateQueries({ queryKey: ["admin-card-order"] });
      qc.invalidateQueries({ queryKey: ["admin-cleanup"] });
    },
    onError: (e) => toast.error(e instanceof Error && e.message === "card_expired" ? t("co_reason_expired") : t("co_error")),
  });
  const list = [row.storage.original, row.storage.final].filter(Boolean) as NonNullable<CreateCardOrderVariant["storage"]["original"]>[];
  return <div role="dialog" aria-modal="true" aria-label={t("co_confirm_title")} className="fixed inset-0 z-50 grid place-items-center bg-black/50 p-4"><div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl bg-card p-5 shadow-xl"><h3 className="font-display text-lg font-semibold">{t("co_confirm_title")}</h3><p className="mt-1 break-all font-mono text-xs text-muted-foreground">{row.id}</p><p className="mt-3 text-sm">{t("co_confirm_body")}</p>{row.in_use && <p className="mt-3 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs">{t("co_active_warning")}</p>}<ul className="mt-2 space-y-1 text-xs">{list.map((f) => <li key={f.key} className="break-all">{f.location === "r2" ? "R2 + B2 (all versions)" : "Legacy"}: {f.key}</li>)}</ul><input aria-label="DELETE" value={word} onChange={(e) => setWord(e.target.value)} className="mt-3 w-full rounded-md border border-border/60 bg-background px-3 py-2 text-sm" /><div className="mt-4 flex justify-end gap-2"><button type="button" onClick={onClose} className="rounded-md border border-border/60 px-4 py-2 text-sm">{t("co_cancel")}</button><button type="button" disabled={word !== "DELETE" || m.isPending} onClick={() => m.mutate()} className="inline-flex items-center gap-1.5 rounded-md bg-destructive px-4 py-2 text-sm text-destructive-foreground disabled:opacity-50">{m.isPending && <Loader2 className="h-4 w-4 animate-spin" />}{t("co_delete")}</button></div></div></div>;
}

/** Admin/Super Admin only: which assistants hold the recovery permission. */
function RecoveryGrants() {
  const { t } = useI18n();
  const { role } = useAdminRole();
  const canManage = role === "admin" || role === "super_admin";
  const qc = useQueryClient();
  const list = useServerFn(listRecoveryGrants);
  const set = useServerFn(setRecoveryGrant);
  const [userId, setUserId] = useState("");
  const grants = useQuery({ queryKey: ["admin-recovery-grants"], queryFn: () => list(), enabled: canManage, retry: false });
  const m = useMutation({
    mutationFn: (v: { userId: string; grant: boolean }) => set({ data: v }),
    onSuccess: () => { setUserId(""); qc.invalidateQueries({ queryKey: ["admin-recovery-grants"] }); },
    onError: (e) => toast.error(e instanceof Error ? e.message : "error"),
  });
  if (!canManage) return null;
  return <div className="mt-6 border-t border-border/40 pt-4" data-testid="recovery-grants"><h3 className="font-medium text-foreground">{t("cr_grants_title")}</h3><p className="mt-1 text-xs text-muted-foreground">{t("cr_grants_sub")}</p>{grants.isPending ? <div role="status" className="mt-3 flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />{t("cr_grants_loading")}</div> : grants.isError ? <div role="alert" className="mt-3 space-y-2 rounded-xl border border-destructive/40 bg-destructive/5 p-3"><p className="text-sm text-destructive">{t("cr_grants_load_error")}</p><p className="text-xs text-muted-foreground">{grants.error.message}</p><button type="button" onClick={() => void grants.refetch()} disabled={grants.isFetching} className="inline-flex items-center gap-2 rounded-full border border-border/60 px-3 py-1.5 text-xs hover:bg-secondary disabled:opacity-50">{grants.isFetching ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RotateCcw className="h-3.5 w-3.5" />}{t("crt_retry")}</button></div> : <><ul className="mt-3 space-y-2 text-sm">{(grants.data ?? []).map((g) => <li key={g.user_id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2"><span className="min-w-0 truncate">{g.email ?? g.user_id}</span><button type="button" onClick={() => m.mutate({ userId: g.user_id, grant: false })} className="shrink-0 rounded-full border border-border/60 px-3 py-1 text-xs hover:bg-secondary">{t("cr_revoke")}</button></li>)}</ul><form className="mt-3 flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); if (userId.trim()) m.mutate({ userId: userId.trim(), grant: true }); }}><input aria-label={t("cr_user_id")} placeholder={t("cr_user_id")} value={userId} onChange={(e) => setUserId(e.target.value)} className="min-w-0 flex-1 rounded-md border border-border/60 bg-background px-3 py-2 text-sm" /><button type="submit" className="rounded-md border border-border/60 px-4 py-2 text-sm hover:bg-secondary">{t("cr_grant")}</button></form></>}</div>;
}

function Paging({page,total,onChange}:{page:number;total:number;onChange:(page:number)=>void}) {
  const {t} = useI18n(); if (total<=25) return null;
  return <div className="mt-4 flex items-center justify-between gap-2 text-xs"><button type="button" disabled={page===0} onClick={()=>onChange(page-1)} className="rounded-md border border-border px-3 py-2 disabled:opacity-40">{t("co_previous")}</button><span>{page+1} / {Math.ceil(total/25)}</span><button type="button" disabled={(page+1)*25>=total} onClick={()=>onChange(page+1)} className="rounded-md border border-border px-3 py-2 disabled:opacity-40">{t("co_next")}</button></div>;
}
