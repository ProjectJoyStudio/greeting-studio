import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Loader2, RotateCcw, Search } from "lucide-react";
import { toast } from "sonner";
import { useI18n } from "@/lib/i18n";
import { useAdminRole } from "@/lib/admin/role";
import {
  findRecoverableCards,
  listRecoveryGrants,
  recoverCard,
  setRecoveryGrant,
} from "@/lib/admin/card-recovery.functions";

/** Create Card recovery by User ID or Card ID within the existing deadline. */
export function CardRecoveryPanel() {
  const { t, lang } = useI18n();
  const qc = useQueryClient();
  const find = useServerFn(findRecoverableCards);
  const recover = useServerFn(recoverCard);
  const [query, setQuery] = useState("");
  const [submitted, setSubmitted] = useState<string | null>(null);

  const results = useQuery({
    queryKey: ["admin-card-recovery", submitted],
    queryFn: () => find({ data: { query: submitted! } }),
    enabled: !!submitted,
    retry: false,
  });
  const recoverM = useMutation({
    mutationFn: (cardId: string) => recover({ data: { cardId } }),
    onSuccess: () => {
      toast.success(t("cr_recovered"));
      qc.invalidateQueries({ queryKey: ["admin-card-recovery"] });
      qc.invalidateQueries({ queryKey: ["admin-deleted-cards"] });
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "error"),
  });
  const fmt = (d: string | null) => (d ? new Date(d).toLocaleString(lang) : "—");

  return (
    <section className="mb-8 rounded-2xl border border-border/60 bg-card p-5" data-testid="card-recovery">
      <h2 className="font-display text-lg font-semibold text-foreground">{t("cr_title")}</h2>
      <p className="mt-1 text-sm text-muted-foreground">{t("cr_sub")}</p>
      <form
        className="mt-4 flex flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          setSubmitted(query.trim() || null);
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
      </form>

      {results.isFetching && <Loader2 className="mt-4 h-4 w-4 animate-spin" />}
      {results.error && <p role="alert" className="mt-4 text-sm text-destructive">{results.error.message === "forbidden" ? t("cr_not_allowed") : results.error.message}</p>}
      {results.data && results.data.length === 0 && <p className="mt-4 text-sm text-muted-foreground">{t("cr_none")}</p>}
      {results.data && results.data.length > 0 && (
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[1050px] text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr>
                <th className="py-2 pr-3">Card ID</th>
                <th className="py-2 pr-3">User ID</th>
                <th className="py-2 pr-3">{t("cr_state")}</th>
                <th className="py-2 pr-3">{t("cr_state_downloaded")}</th>
                <th className="py-2 pr-3">{t("cr_state_deleted")}</th>
                <th className="py-2 pr-3">{t("cr_deadline")}</th>
                <th className="py-2" />
              </tr>
            </thead>
            <tbody>
              {results.data.map((r) => (
                <tr key={r.id} className="border-t border-border/40">
                  <td className="py-2 pr-3 font-mono text-xs">{r.id}</td>
                  <td className="py-2 pr-3 font-mono text-xs">{r.user_id}</td>
                  <td className="py-2 pr-3">
                    <div>{t(`cr_state_${r.state}`)}</div>
                    {r.has_final && <div className="mt-1 text-xs text-muted-foreground">{t("cr_final_saved")}</div>}
                    {r.recovered_at && <div className="mt-1 text-xs text-muted-foreground">{t("cr_repeat_free")}</div>}
                  </td>
                  <td className="py-2 pr-3 text-xs text-muted-foreground">{fmt(r.delivered_at)}</td>
                  <td className="py-2 pr-3 text-xs text-muted-foreground">{fmt(r.deleted_at)}</td>
                  <td className="py-2 pr-3">{fmt(r.purge_after)}</td>
                  <td className="py-2 text-right">
                    {r.recoverable ? (
                      <button
                        type="button"
                        onClick={() => recoverM.mutate(r.id)}
                        disabled={recoverM.isPending}
                        className="inline-flex items-center gap-1.5 rounded-full border border-border/60 px-3 py-1.5 hover:bg-secondary disabled:opacity-60"
                      >
                        <RotateCcw className="h-3.5 w-3.5" /> {t("cr_recover")}
                      </button>
                    ) : r.purge_after && Date.parse(r.purge_after) <= Date.now() ? (
                      <span className="text-xs text-muted-foreground">{t("cr_expired")}</span>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <RecoveryGrants />
    </section>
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
