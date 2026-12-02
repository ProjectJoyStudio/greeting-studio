import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Loader2, RotateCcw, Search, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useI18n } from "@/lib/i18n";
import { useAdminRole } from "@/lib/admin/role";
import {
  findRecoverableCards,
  listRecoveryGrants,
  purgeCardPermanently,
  type RecoverableCardRow,
  recoverCard,
  setRecoveryGrant,
} from "@/lib/admin/card-recovery.functions";
import { CardIdCell, CardThumbnail } from "./CardThumbnail";

/** Create Card recovery by User ID or Card ID within the existing deadline. */
export function CardRecoveryPanel() {
  const { t, lang } = useI18n();
  const qc = useQueryClient();
  const find = useServerFn(findRecoverableCards);
  const recover = useServerFn(recoverCard);
  const [query, setQuery] = useState("");
  const [submitted, setSubmitted] = useState<string>("");
  const [purgeTarget, setPurgeTarget] = useState<RecoverableCardRow | null>(null);

  const results = useQuery({
    queryKey: ["admin-card-recovery", submitted],
    queryFn: () => find({ data: { query: submitted ?? "" } }),
    retry: false,
  });
  const recoverM = useMutation({
    mutationFn: (cardId: string) => recover({ data: { cardId } }),
    onSuccess: (r) => {
      toast.success(r.verdict === "original_only" ? `${t("cr_recovered")} — ${t("cr_original_only")}` : t("cr_recovered"));
      qc.invalidateQueries({ queryKey: ["admin-card-recovery"] });
      qc.invalidateQueries({ queryKey: ["admin-deleted-cards"] });
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "error"),
  });
  const fmt = (d: string | null) => (d ? new Date(d).toLocaleString(lang) : t("cr_no_event"));

  return (
    <section className="mb-8 rounded-2xl border border-border/60 bg-card p-5" data-testid="card-recovery">
      <h2 className="font-display text-lg font-semibold text-foreground">{t("cr_title")}</h2>
      <p className="mt-1 text-sm text-muted-foreground">{t("cr_sub")}</p>
      <form
        className="mt-4 flex flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          setSubmitted(query.trim());
        }}
      >
        <input
          aria-label={t("cr_placeholder")}
          placeholder={t("cr_placeholder")}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className="min-w-0 flex-1 rounded-md border border-border/60 bg-background px-3 py-2 text-sm"
        />
        <button type="submit" className="inline-flex items-center gap-1.5 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground">
          <Search className="h-4 w-4" /> {t("cr_search")}
        </button>
        {submitted && (
          <button type="button" onClick={() => { setQuery(""); setSubmitted(""); }} className="rounded-md border border-border/60 px-4 py-2 text-sm hover:bg-secondary">
            {t("cr_cancel_search")}
          </button>
        )}
      </form>

      {results.isFetching && <Loader2 className="mt-4 h-4 w-4 animate-spin" />}
      {results.error && <p role="alert" className="mt-4 text-sm text-destructive">{results.error.message === "forbidden" ? t("cr_not_allowed") : results.error.message}</p>}
      {results.data && results.data.length === 0 && <p className="mt-4 text-sm text-muted-foreground">{t("cr_none")}</p>}
      {results.data && results.data.length > 0 && (
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[1300px] text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr>
                <th className="py-2 pr-3" />
                <th className="py-2 pr-3">Card ID</th>
                <th className="py-2 pr-3">User ID</th>
                <th className="py-2 pr-3">{t("cr_state")}</th>
                <th className="py-2 pr-3">{t("cr_created")}</th>
                <th className="py-2 pr-3">{t("cr_event")}</th>
                <th className="py-2 pr-3">{t("cr_state_deleted")}</th>
                <th className="py-2 pr-3">{t("cr_storage")}</th>
                <th className="py-2 pr-3">{t("cr_backup")}</th>
                <th className="py-2 pr-3">{t("cr_deadline")}</th>
                <th className="py-2" />
              </tr>
            </thead>
            <tbody>
              {results.data.map((r) => (
                <tr key={r.id} className="border-t border-border/40">
                  <td className="py-2 pr-3"><CardThumbnail cardId={r.id} draft={r.kind === "draft"} /></td>
                  <td className="py-2 pr-3"><CardIdCell id={r.id} />{r.source_card_id && <div className="mt-1 font-mono text-[11px] text-muted-foreground">{t("cr_draft_source")}: {r.source_card_id.slice(0, 8)}</div>}</td>
                  <td className="py-2 pr-3 font-mono text-xs">{r.user_id}</td>
                  <td className="py-2 pr-3">
                    <div>{t(`cr_state_${r.state}`)}{r.is_shared ? ` · ${t("cr_state_shared")}` : ""}</div>
                    {r.has_final && <div className="mt-1 text-xs text-muted-foreground">{t("cr_final_saved")}</div>}
                    {r.recovered_at && <div className="mt-1 text-xs text-muted-foreground">{t("cr_repeat_free")}</div>}
                    {r.kind === "draft" && <div className="mt-1 text-xs text-muted-foreground">{t("cr_draft_readonly")}</div>}
                  </td>
                  <td className="py-2 pr-3 text-xs text-muted-foreground">{fmt(r.created_at)}</td>
                  <td className="py-2 pr-3 text-xs text-muted-foreground">{r.event_at ? fmt(r.event_at) : t("cr_no_event")}</td>
                  <td className="py-2 pr-3 text-xs text-muted-foreground">{r.deleted_at ? fmt(r.deleted_at) : t("cr_not_deleted")}</td>
                  <td className="py-2 pr-3"><StorageCell row={r} /></td>
                  <td className="py-2 pr-3 text-xs"><BackupCell row={r} /></td>
                  <td className="py-2 pr-3">{r.purge_after ? fmt(r.purge_after) : <span className="text-xs text-amber-600">{t("cr_no_deadline")}</span>}</td>
                  <td className="space-y-1 py-2 text-right">
                    {r.storage.verdict === "none" ? (
                      <span className="block text-xs text-destructive">{t("cr_no_file")}</span>
                    ) : r.recoverable ? (
                      <button
                        type="button"
                        onClick={() => recoverM.mutate(r.id)}
                        disabled={recoverM.isPending}
                        className="inline-flex items-center gap-1.5 rounded-full border border-border/60 px-3 py-1.5 hover:bg-secondary disabled:opacity-60"
                      >
                        <RotateCcw className="h-3.5 w-3.5" /> {t("cr_recover")}
                      </button>
                    ) : null}
                    {r.can_purge && r.storage.verdict !== "none" && (
                      <button
                        type="button"
                        onClick={() => setPurgeTarget(r)}
                        className="inline-flex items-center gap-1.5 rounded-full border border-destructive/40 px-3 py-1.5 text-destructive hover:bg-destructive/10"
                      >
                        <Trash2 className="h-3.5 w-3.5" /> {t("cr_purge")}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {purgeTarget && <PurgeDialog row={purgeTarget} onClose={() => setPurgeTarget(null)} />}
      <RecoveryGrants />
    </section>
  );
}

function BackupCell({ row }: { row: RecoverableCardRow }) {
  const { t } = useI18n();
  const f = row.storage.final ?? row.storage.original;
  if (!f) return <span className="text-muted-foreground">{t("cr_no_file")}</span>;
  if (f.location !== "r2") return <span className="text-muted-foreground">{t("cr_backup_legacy")}</span>;
  return <span>{f.backupStatus ?? `B2: ${f.b2}`}</span>;
}

function copies(f: RecoverableCardRow["storage"]["original"]): string {
  if (!f) return "not recorded";
  return f.location === "r2" ? `R2: ${f.r2} · B2: ${f.b2}` : `Legacy: ${f.legacy}`;
}

function StorageCell({ row }: { row: RecoverableCardRow }) {
  const { t } = useI18n();
  const { original, final, verdict } = row.storage;
  const sha = (f: typeof original) =>
    !f || f.location !== "r2" ? null : f.r2Sha && f.b2Sha ? (f.r2Sha === f.b2Sha ? t("cr_sha_ok") : t("cr_sha_bad")) : t("cr_sha_none");
  return (
    <div className="space-y-1 text-xs" data-testid="card-storage">
      <div><span className="text-muted-foreground">Original:</span> {copies(original)}{sha(original) ? ` · ${sha(original)}` : ""}</div>
      <div><span className="text-muted-foreground">{t("cr_final_text")}:</span> {final ? `${copies(final)}${sha(final) ? ` · ${sha(final)}` : ""}` : t("cr_no_final")}</div>
      {verdict === "original_only" && <div className="text-amber-600">{t("cr_original_only")}</div>}
      {verdict === "unknown" && <div className="text-amber-600">{t("cr_check_unknown")}</div>}
    </div>
  );
}

function PurgeDialog({ row, onClose }: { row: RecoverableCardRow; onClose: () => void }) {
  const { t } = useI18n();
  const qc = useQueryClient();
  const purge = useServerFn(purgeCardPermanently);
  const [word, setWord] = useState("");
  const m = useMutation({
    mutationFn: () => purge({ data: { cardId: row.id, confirm: "DELETE" } }),
    onSuccess: (r) => {
      if (r.outcome === "COMPLETED") {
        toast.success(t("cr_purge_done"));
        onClose();
      } else toast.error(`${t("cr_purge_partial")} (${r.outcome}${r.counts ? `, ${r.counts.unresolved} unresolved` : ""})`);
      qc.invalidateQueries({ queryKey: ["admin-card-recovery"] });
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "error"),
  });
  const list = [row.storage.original, row.storage.final].filter(Boolean) as NonNullable<RecoverableCardRow["storage"]["original"]>[];
  return (
    <div role="dialog" aria-modal="true" aria-label={t("cr_purge_title")} className="fixed inset-0 z-50 grid place-items-center bg-black/50 p-4">
      <div className="w-full max-w-lg rounded-2xl bg-card p-5 shadow-xl">
        <h3 className="font-display text-lg font-semibold">{t("cr_purge_title")}</h3>
        <p className="mt-1 font-mono text-xs text-muted-foreground">{row.id}</p>
        <p className="mt-3 text-sm">{t("cr_purge_body")}</p>
        <ul className="mt-2 space-y-1 text-xs">
          {list.map((f) => (
            <li key={f.key} className="break-all">
              {f.location === "r2" ? "R2 + B2 (all versions)" : "Legacy"}: {f.key}
            </li>
          ))}
        </ul>
        <input aria-label="DELETE" value={word} onChange={(e) => setWord(e.target.value)} className="mt-3 w-full rounded-md border border-border/60 bg-background px-3 py-2 text-sm" />
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded-md border border-border/60 px-4 py-2 text-sm">{t("cr_purge_cancel")}</button>
          <button type="button" disabled={word !== "DELETE" || m.isPending} onClick={() => m.mutate()} className="inline-flex items-center gap-1.5 rounded-md bg-destructive px-4 py-2 text-sm text-destructive-foreground disabled:opacity-50">
            {m.isPending && <Loader2 className="h-4 w-4 animate-spin" />} {t("cr_purge")}
          </button>
        </div>
      </div>
    </div>
  );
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
  const grants = useQuery({
    queryKey: ["admin-recovery-grants"],
    queryFn: () => list(),
    enabled: canManage,
    retry: false,
  });
  const m = useMutation({
    mutationFn: (v: { userId: string; grant: boolean }) => set({ data: v }),
    onSuccess: () => {
      setUserId("");
      qc.invalidateQueries({ queryKey: ["admin-recovery-grants"] });
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "error"),
  });
  if (!canManage) return null;
  return (
    <div className="mt-6 border-t border-border/40 pt-4" data-testid="recovery-grants">
      <h3 className="font-medium text-foreground">{t("cr_grants_title")}</h3>
      <p className="mt-1 text-xs text-muted-foreground">{t("cr_grants_sub")}</p>
      {grants.isPending ? (
        <div role="status" className="mt-3 flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> {t("cr_grants_loading")}
        </div>
      ) : grants.isError ? (
        <div role="alert" className="mt-3 space-y-2 rounded-xl border border-destructive/40 bg-destructive/5 p-3">
          <p className="text-sm text-destructive">{t("cr_grants_load_error")}</p>
          <p className="text-xs text-muted-foreground">{grants.error.message}</p>
          <button
            type="button"
            onClick={() => void grants.refetch()}
            disabled={grants.isFetching}
            className="inline-flex items-center gap-2 rounded-full border border-border/60 px-3 py-1.5 text-xs hover:bg-secondary disabled:opacity-50"
          >
            {grants.isFetching ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RotateCcw className="h-3.5 w-3.5" />}
            {t("crt_retry")}
          </button>
        </div>
      ) : (
        <>
          <ul className="mt-3 space-y-2 text-sm">
            {(grants.data ?? []).map((g) => (
              <li key={g.user_id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
                <span className="min-w-0 truncate">{g.email ?? g.user_id}</span>
                <button type="button" onClick={() => m.mutate({ userId: g.user_id, grant: false })} className="shrink-0 rounded-full border border-border/60 px-3 py-1 text-xs hover:bg-secondary">
                  {t("cr_revoke")}
                </button>
              </li>
            ))}
          </ul>
          <form
            className="mt-3 flex flex-wrap gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (userId.trim()) m.mutate({ userId: userId.trim(), grant: true });
            }}
          >
            <input aria-label={t("cr_user_id")} placeholder={t("cr_user_id")} value={userId} onChange={(e) => setUserId(e.target.value)} className="min-w-0 flex-1 rounded-md border border-border/60 bg-background px-3 py-2 text-sm" />
            <button type="submit" className="rounded-md border border-border/60 px-4 py-2 text-sm hover:bg-secondary">{t("cr_grant")}</button>
          </form>
        </>
      )}
    </div>
  );
}
