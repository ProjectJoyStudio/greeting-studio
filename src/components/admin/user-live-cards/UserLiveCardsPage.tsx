import { useCallback, useEffect, useState, type ReactNode } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Loader2, RotateCcw, Search, Send, ShieldCheck, Trash2, Undo2, X } from "lucide-react";
import { toast } from "sonner";
import { ManualPurgeDialog, useManualPurgeMessages } from "@/components/admin/cleanup/ManualPurgeDialog";
import { useI18n } from "@/lib/i18n";
import {
  adminDeliverLiveGreeting,
  adminPurgeLiveGreeting,
  adminReturnLiveGreetingToUser,
} from "@/lib/admin/user-live-cards.functions";
import {
  getUserLiveOrder,
  loadLiveGrants,
  loadMyLiveRights,
  restoreUserLiveOrder,
  searchUserLiveOrders,
  setLiveGrantState,
  trashUserLiveOrder,
} from "@/lib/admin/live-orders/orders.functions";
import {
  LIVE_PERMISSIONS,
  LIVE_STAGES,
  PAGE_SIZE,
  SEARCH_FIELDS,
  backupState,
  generationState,
  liveErrorCode,
  mayLive,
  type LiveAnimation,
  type LiveFile,
  type LiveGrantRow,
  type LiveOrderDetails,
  type LiveOrderRow,
  type LivePermission,
  type LiveRights,
  type LiveStage,
  type SearchField,
} from "@/lib/admin/live-orders/model";
import { hasLiveAdminText, liveAdminText } from "./i18n";
import { LiveRetentionSettingsPanel } from "./LiveRetentionSettingsPanel";
import { ProblemAnimationsPanel } from "./ProblemAnimationsPanel";

type T = ReturnType<typeof liveAdminText>;
type StageFilter = LiveStage | "deleted_any" | "";
interface Applied { field: SearchField; value: string; stage: StageFilter; page: number }

const card = "rounded-2xl border border-border/60 bg-card p-5";
const pill = "inline-flex items-center gap-1.5 rounded-full border border-border/60 px-3 py-1.5 text-xs font-medium hover:bg-secondary disabled:opacity-50";
const field = "rounded-lg border border-border/60 bg-background px-3 py-2 text-sm";

/** Administration workspace for every customer's Live Cards. */
export function UserLiveCardsPage() {
  const { t: tt, lang } = useI18n();
  const t = liveAdminText(lang);
  const loadRights = useServerFn(loadMyLiveRights);
  const rightsQuery = useQuery({ queryKey: ["admin-live-rights"], queryFn: () => loadRights(), retry: false });
  const rights = rightsQuery.data;

  return (
    <div>
      <h1 className="font-[Fraunces] text-2xl font-semibold text-foreground">{tt("ulc_title")}</h1>
      <p className="mt-1 text-sm text-muted-foreground">{t("sub")}</p>
      {rightsQuery.isPending ? (
        <p role="status" className="mt-6 flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> {t("loading")}
        </p>
      ) : !rights || !mayLive(rights, "live_view") ? (
        <p role="alert" className={`${card} mt-6 text-sm text-muted-foreground`}>{t("no_access")}</p>
      ) : (
        <>
          <Orders rights={rights} t={t} />
          {rights.superAdmin && <Permissions t={t} />}
          {(rights.superAdmin || rights.role === "admin") && (
            <div className="mt-8">
              <LiveRetentionSettingsPanel />
              <ProblemAnimationsPanel />
            </div>
          )}
        </>
      )}
    </div>
  );
}

function Orders({ rights, t }: { rights: LiveRights; t: T }) {
  const { lang } = useI18n();
  const search = useServerFn(searchUserLiveOrders);
  const [by, setBy] = useState<SearchField>("email");
  const [value, setValue] = useState("");
  const [applied, setApplied] = useState<Applied>({ field: "email", value: "", stage: "", page: 0 });
  const [open, setOpen] = useState<LiveOrderRow | null>(null);

  const query = useQuery({
    queryKey: ["admin-live-orders", applied],
    queryFn: async () => {
      const result = await search({
        data: { field: applied.value ? applied.field : null, value: applied.value, stage: applied.stage || null, page: applied.page },
      });
      // A refusal or a fault is an error state, never an empty list.
      if (!result.ok) throw new Error(result.code);
      return result;
    },
    placeholderData: keepPreviousData,
    retry: false,
  });

  const date = (v: string | null) => (v ? new Date(v).toLocaleString(lang) : "—");
  const pages = Math.max(1, Math.ceil((query.data?.total ?? 0) / PAGE_SIZE));
  const searching = Boolean(applied.value || applied.stage);

  return (
    <section className="mt-6">
      <form
        className={`${card} flex flex-wrap items-end gap-3`}
        onSubmit={(e) => {
          e.preventDefault();
          setApplied((a) => ({ ...a, field: by, value: value.trim(), page: 0 }));
        }}
      >
        <label className="grid gap-1 text-xs font-medium text-foreground">
          {t("search_by")}
          <select value={by} onChange={(e) => setBy(e.target.value as SearchField)} className={field}>
            {SEARCH_FIELDS.map((f) => <option key={f} value={f}>{t(`f_${f}`)}</option>)}
          </select>
        </label>
        <label className="grid min-w-0 flex-1 basis-56 gap-1 text-xs font-medium text-foreground">
          {t("search_value")}
          <input value={value} onChange={(e) => setValue(e.target.value)} className={`${field} w-full`} autoComplete="off" spellCheck={false} />
        </label>
        <label className="grid gap-1 text-xs font-medium text-foreground">
          {t("stage_filter")}
          <select
            value={applied.stage}
            onChange={(e) => setApplied((a) => ({ ...a, stage: e.target.value as StageFilter, page: 0 }))}
            className={field}
          >
            <option value="">{t("stage_all")}</option>
            {LIVE_STAGES.map((s) => <option key={s} value={s}>{t(`stage_${s}`)}</option>)}
            <option value="deleted_any">{t("stage_deleted_any")}</option>
          </select>
        </label>
        <button type="submit" className="inline-flex items-center gap-2 rounded-full bg-primary px-4 py-2 text-sm font-medium text-primary-foreground">
          <Search className="h-4 w-4" /> {t("search")}
        </button>
        {searching && (
          <button
            type="button"
            className={pill}
            onClick={() => {
              setValue("");
              setApplied({ field: by, value: "", stage: "", page: 0 });
            }}
          >
            {t("reset")}
          </button>
        )}
      </form>

      {query.isPending ? (
        <p role="status" className="mt-4 flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> {t("loading")}
        </p>
      ) : query.isError ? (
        <div role="alert" className="mt-4 space-y-2 rounded-2xl border border-destructive/40 bg-destructive/5 p-4">
          <p className="text-sm text-destructive">
            {liveErrorCode(query.error.message) === "unavailable" ? t("load_error") : t(`e_${liveErrorCode(query.error.message)}`)}
          </p>
          <button type="button" className={pill} onClick={() => void query.refetch()} disabled={query.isFetching}>
            {query.isFetching ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RotateCcw className="h-3.5 w-3.5" />} {t("retry")}
          </button>
        </div>
      ) : (
        <>
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-sm text-muted-foreground">
            <p data-testid="live-orders-total">{t("total", { n: query.data.total })}</p>
            {query.data.total > PAGE_SIZE && (
              <div className="flex items-center gap-2">
                <button type="button" className={pill} disabled={applied.page === 0 || query.isFetching} onClick={() => setApplied((a) => ({ ...a, page: a.page - 1 }))}>
                  {t("prev")}
                </button>
                <span className="text-xs">{t("page", { a: applied.page + 1, b: pages })}</span>
                <button type="button" className={pill} disabled={applied.page + 1 >= pages || query.isFetching} onClick={() => setApplied((a) => ({ ...a, page: a.page + 1 }))}>
                  {t("next")}
                </button>
              </div>
            )}
          </div>
          {query.data.rows.length === 0 ? (
            <p className={`${card} mt-3 text-center text-sm text-muted-foreground`}>{searching ? t("empty_search") : t("empty")}</p>
          ) : (
            <div className="mt-3 overflow-x-auto rounded-2xl border border-border/60 bg-card/70">
              <table className="w-full min-w-[1180px] text-left text-xs">
                <thead className="border-b border-border/60 text-muted-foreground">
                  <tr>
                    {["c_user", "c_card", "c_dates", "c_stage", "c_generation", "c_delivery", "c_deadline", "c_recovery", "c_storage", "c_backup"].map((k) => (
                      <th key={k} className="p-3 font-medium">{t(k)}</th>
                    ))}
                    <th className="p-3" />
                  </tr>
                </thead>
                <tbody>
                  {query.data.rows.map((row) => {
                    const deadline = row.stage === "deleted" ? row.recoveryDeadline : row.retentionDeadline ?? row.recoveryHoldUntil;
                    const backup = backupState(row);
                    return (
                      <tr key={`${row.userId}:${row.key}`} className="border-b border-border/40 align-top last:border-0">
                        <td className="max-w-[200px] p-3">
                          <p className="truncate text-foreground">{row.email ?? "—"}</p>
                          <p className="break-all text-muted-foreground">{row.userId}</p>
                        </td>
                        <td className="max-w-[170px] p-3">
                          <p className="break-all text-foreground">{row.key}</p>
                          <p className="text-muted-foreground">{t("parts", { i: row.images, a: row.animations, p: row.photos })}</p>
                        </td>
                        <td className="p-3 text-muted-foreground">
                          <p>{date(row.createdAt)}</p>
                          <p>{date(row.updatedAt)}</p>
                        </td>
                        <td className="p-3 text-foreground">
                          {t(`stage_${row.stage}`)}
                          {row.deletedItems > 0 && row.deletedItems < row.items && (
                            <p className="text-muted-foreground">{t("deleted_part", { n: row.deletedItems, m: row.items })}</p>
                          )}
                          {row.deletedAt && <p className="text-muted-foreground">{date(row.deletedAt)}</p>}
                        </td>
                        <td className="p-3 text-muted-foreground">
                          <p className="text-foreground">{t(`gen_${generationState(row)}`)}</p>
                          {row.durationSeconds !== null && <p>{t("seconds", { n: row.durationSeconds })}</p>}
                        </td>
                        <td className="p-3 text-muted-foreground">
                          {row.firstDeliveredAt ? date(row.firstDeliveredAt) : t("not_delivered")}
                          {row.deliveryChannel && <p>{row.deliveryChannel}</p>}
                        </td>
                        <td className="p-3 text-muted-foreground">{deadline ? date(deadline) : t("no_deadline")}</td>
                        <td className="p-3 text-muted-foreground">
                          {row.stage === "deleted" || row.deletedItems > 0 ? (
                            <>
                              <span className="text-foreground">{row.recoverable ? t("yes") : t("no")}</span>
                              {row.recoverable && row.recoveryDeadline && <p>{t("until", { d: date(row.recoveryDeadline) })}</p>}
                            </>
                          ) : "—"}
                        </td>
                        <td className="p-3 text-muted-foreground">
                          {row.providers.length === 0 ? t("st_none") : row.providers.map((p) => t(p === "r2" ? "st_r2" : "st_legacy")).join(" + ")}
                        </td>
                        <td className="p-3 text-muted-foreground">
                          {backup === "pending" ? t("b_pending", { n: row.b2Verified, m: row.r2Files }) : t(`b_${backup}`)}
                        </td>
                        <td className="p-3 text-right">
                          <button type="button" onClick={() => setOpen(row)} className="rounded-full bg-primary px-3 py-1.5 font-medium text-primary-foreground">
                            {t("open")}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
      {open && <OrderDialog row={open} rights={rights} t={t} onClose={() => setOpen(null)} />}
    </section>
  );
}

function OrderDialog({ row, rights, t, onClose }: { row: LiveOrderRow; rights: LiveRights; t: T; onClose: () => void }) {
  const { t: tt, lang } = useI18n();
  const qc = useQueryClient();
  const load = useServerFn(getUserLiveOrder);
  const restoreFn = useServerFn(restoreUserLiveOrder);
  const trashFn = useServerFn(trashUserLiveOrder);
  const purgeFn = useServerFn(adminPurgeLiveGreeting);
  const deliverFn = useServerFn(adminDeliverLiveGreeting);
  const returnFn = useServerFn(adminReturnLiveGreetingToUser);
  const [ask, setAsk] = useState<"restore" | "trash" | "purge" | null>(null);
  const [typed, setTyped] = useState("");
  const [deliverTo, setDeliverTo] = useState<LiveAnimation | null>(null);
  const [email, setEmail] = useState("");
  const mp = useManualPurgeMessages();
  const detailKey = ["admin-live-order", row.userId, row.key];

  const query = useQuery({
    queryKey: detailKey,
    queryFn: async () => {
      const result = await load({ data: { userId: row.userId, key: row.key } });
      if (!result.ok) throw new Error(result.code);
      return result.order;
    },
    retry: false,
  });

  const refresh = () => {
    setAsk(null);
    setTyped("");
    setDeliverTo(null);
    void qc.invalidateQueries({ queryKey: ["admin-live-orders"] });
    void qc.invalidateQueries({ queryKey: detailKey });
  };
  const refuse = (e: unknown) => {
    const code = e instanceof Error ? e.message : "";
    if (code === "user_not_found") toast.error(tt("ulc_user_not_found"));
    else if (code === "generation_incomplete") toast.error(tt("ulc_not_generated"));
    else toast.error(t(`e_${liveErrorCode(code)}`));
  };

  // Success is reported only from the server's confirmed answer.
  const restore = useMutation({
    mutationFn: async () => {
      const result = await restoreFn({ data: { userId: row.userId, key: row.key } });
      if (!result.ok) throw new Error(result.code);
      return result;
    },
    onSuccess: (r) => {
      if (r.notRestored > 0) toast.warning(t("t_partial", { n: r.notRestored }));
      else toast.success(t("t_restored"));
      if (r.unconfirmedFiles > 0) toast.warning(t("t_unconfirmed", { n: r.unconfirmedFiles }));
      refresh();
    },
    onError: (e) => { refuse(e); refresh(); },
  });
  const trash = useMutation({
    mutationFn: async () => {
      const result = await trashFn({ data: { userId: row.userId, key: row.key, confirm: "DELETE" } });
      if (!result.ok) throw new Error(result.code);
    },
    onSuccess: () => { toast.success(t("t_deleted")); refresh(); },
    onError: refuse,
  });
  const purge = useMutation({
    mutationFn: (v: { animationId: string; confirm: string }) => purgeFn({ data: v }),
    onSuccess: (r) => { mp.report(r); refresh(); },
    onError: (e) => mp.error(e),
  });
  const deliver = useMutation({
    mutationFn: (v: { id: string; email: string }) => deliverFn({ data: { animationId: v.id, email: v.email } }),
    onSuccess: () => { toast.success(tt("ulc_delivered_toast")); refresh(); },
    onError: refuse,
  });
  const giveBack = useMutation({
    mutationFn: (id: string) => returnFn({ data: { animationId: id } }),
    onSuccess: () => { toast.success(tt("ulc_returned_toast")); refresh(); },
    onError: refuse,
  });

  const order = query.data;
  const date = (v: string | null) => (v ? new Date(v).toLocaleString(lang) : "—");
  const closed = row.stage === "purging" || row.stage === "removed";
  const canRestore = mayLive(rights, "live_recover") && row.recoverable && !closed;
  const canTrash = mayLive(rights, "live_delete") && !closed && row.stage !== "deleted" && row.orderId !== null;
  const purgeAnimation = order?.animations[0]?.id ?? null;
  const canPurge = mayLive(rights, "live_delete") && row.stage === "deleted" && row.managed && purgeAnimation !== null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label={t("d_title")}>
      <div className="max-h-[92vh] w-full max-w-4xl overflow-y-auto rounded-2xl border border-border/60 bg-card p-5 shadow-xl">
        <div className="mb-4 flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h3 className="font-[Fraunces] text-lg font-semibold text-foreground">{t("d_title")} · {t(`stage_${row.stage}`)}</h3>
            <p className="break-all text-xs text-muted-foreground">{row.key}</p>
          </div>
          <button type="button" onClick={onClose} aria-label={t("close")} className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-border/60 hover:bg-secondary">
            <X className="h-4 w-4" />
          </button>
        </div>

        {(canRestore || canTrash || canPurge) && (
          <div className="mb-4 flex flex-wrap gap-2">
            {canRestore && (
              <button type="button" className={`${pill} border-primary/50 text-primary`} onClick={() => setAsk("restore")}>
                <RotateCcw className="h-3.5 w-3.5" /> {t("a_restore")}
              </button>
            )}
            {canTrash && (
              <button type="button" className={`${pill} border-destructive/40 text-destructive`} onClick={() => { setTyped(""); setAsk("trash"); }}>
                <Trash2 className="h-3.5 w-3.5" /> {t("a_delete")}
              </button>
            )}
            {canPurge && (
              <button type="button" className={`${pill} border-destructive/40 text-destructive`} onClick={() => setAsk("purge")}>
                <Trash2 className="h-3.5 w-3.5" /> {tt("ulc_purge")}
              </button>
            )}
          </div>
        )}
        {ask === "restore" && (
          <Confirm text={t("a_restore_q")} pending={restore.isPending} confirm={t("a_restore")} cancel={t("cancel")} onCancel={() => setAsk(null)} onConfirm={() => restore.mutate()} />
        )}
        {ask === "trash" && (
          <Confirm text={t("a_delete_q")} pending={trash.isPending} confirm={t("confirm")} cancel={t("cancel")} danger disabled={typed !== "DELETE"} onCancel={() => setAsk(null)} onConfirm={() => trash.mutate()}>
            <input value={typed} onChange={(e) => setTyped(e.target.value)} aria-label="DELETE" className={`${field} mt-2 w-40`} autoComplete="off" />
          </Confirm>
        )}

        {query.isPending ? (
          <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> {t("loading")}</p>
        ) : query.isError || !order ? (
          <div role="alert" className="space-y-2 rounded-xl border border-destructive/40 bg-destructive/5 p-4">
            <p className="text-sm text-destructive">{query.error && liveErrorCode(query.error.message) !== "unavailable" ? t(`e_${liveErrorCode(query.error.message)}`) : t("d_error")}</p>
            <button type="button" className={pill} onClick={() => void query.refetch()}><RotateCcw className="h-3.5 w-3.5" /> {t("retry")}</button>
          </div>
        ) : (
          <Details
            order={order}
            row={row}
            t={t}
            date={date}
            actions={(a) =>
              mayLive(rights, "live_recover") && a.status === "ready" && !a.removedAt && !closed ? (
                <div className="mt-2 flex flex-wrap gap-2">
                  <button type="button" className={pill} onClick={() => { setDeliverTo(a); setEmail(order.email ?? ""); }}>
                    <Send className="h-3.5 w-3.5" /> {a.deliveredAt ? tt("ulc_retry_delivery") : tt("ulc_send_to_user")}
                  </button>
                  <button type="button" className={pill} disabled={giveBack.isPending} onClick={() => giveBack.mutate(a.id)}>
                    <Undo2 className="h-3.5 w-3.5" /> {tt("ulc_return_to_user")}
                  </button>
                </div>
              ) : null
            }
          />
        )}
      </div>

      {deliverTo && order && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-background/80 p-5 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-border/60 bg-card p-6 shadow-xl">
            <h3 className="font-[Fraunces] text-lg font-semibold text-foreground">{deliverTo.deliveredAt ? tt("ulc_retry_delivery") : tt("ulc_send_to_user")}</h3>
            <p className="mt-2 text-sm text-muted-foreground">{tt("ulc_deliver_desc")}</p>
            <label className="mt-4 block text-xs font-medium text-foreground" htmlFor="ulc-email">{tt("ulc_deliver_email")}</label>
            <input id="ulc-email" value={email} onChange={(e) => setEmail(e.target.value)} className={`${field} mt-1 w-full`} />
            <div className="mt-6 flex justify-end gap-3">
              <button type="button" onClick={() => setDeliverTo(null)} className={pill}>{t("cancel")}</button>
              <button
                type="button"
                disabled={deliver.isPending}
                onClick={() => deliver.mutate({ id: deliverTo.id, email: email.trim() === (order.email ?? "") ? "" : email.trim() })}
                className="inline-flex items-center gap-2 rounded-full bg-primary px-5 py-2 text-sm font-medium text-primary-foreground disabled:opacity-60"
              >
                {deliver.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} {tt("ulc_deliver_confirm")}
              </button>
            </div>
          </div>
        </div>
      )}
      {ask === "purge" && purgeAnimation && (
        <ManualPurgeDialog
          purgeAfter={row.recoveryDeadline}
          allowEarly={false}
          pending={purge.isPending}
          onCancel={() => setAsk(null)}
          onConfirm={(input) => purge.mutate({ animationId: purgeAnimation, confirm: input.confirm })}
        />
      )}
    </div>
  );
}

function Confirm(props: {
  text: string; confirm: string; cancel: string; pending: boolean; danger?: boolean; disabled?: boolean;
  onConfirm: () => void; onCancel: () => void; children?: ReactNode;
}) {
  return (
    <div role="alertdialog" className="mb-4 rounded-xl border border-border/60 bg-background p-4 text-sm">
      <p className="text-foreground">{props.text}</p>
      {props.children}
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          disabled={props.pending || props.disabled}
          onClick={props.onConfirm}
          className={`inline-flex items-center gap-2 rounded-full px-4 py-1.5 text-xs font-medium disabled:opacity-50 ${props.danger ? "bg-destructive text-destructive-foreground" : "bg-primary text-primary-foreground"}`}
        >
          {props.pending && <Loader2 className="h-3.5 w-3.5 animate-spin" />} {props.confirm}
        </button>
        <button type="button" onClick={props.onCancel} className={pill}>{props.cancel}</button>
      </div>
    </div>
  );
}

function Details({ order, row, t, date, actions }: {
  order: LiveOrderDetails; row: LiveOrderRow; t: T; date: (v: string | null) => string; actions: (a: LiveAnimation) => ReactNode;
}) {
  const state = (s: string) => (hasLiveAdminText(`s_${s}`) ? t(`s_${s}`) : s);
  const fileOf = (itemId: string, role: LiveFile["role"]) => order.files.find((f) => f.itemId === itemId && f.role === role) ?? null;
  const o = order.order;
  return (
    <div className="space-y-5 text-xs">
      <dl className="grid gap-3 text-muted-foreground sm:grid-cols-2">
        <Item label={t("c_user")} value={order.email ?? "—"} />
        <Item label={t("f_user")} value={order.userId} />
        <Item label={t("d_order_id")} value={o?.id ?? "—"} />
        <Item label={t("c_dates")} value={`${date(row.createdAt)} / ${date(row.updatedAt)}`} />
        <Item label={t("d_first_delivery")} value={row.firstDeliveredAt ? `${date(row.firstDeliveredAt)}${row.deliveryChannel ? ` · ${row.deliveryChannel}` : ""}` : t("not_delivered")} />
        <Item label={t("d_retention")} value={o?.retentionDeadline ? date(o.retentionDeadline) : t("no_deadline")} />
        <Item label={t("d_deleted")} value={date(row.deletedAt)} />
        <Item label={t("d_recovery_deadline")} value={date(row.recoveryDeadline)} />
        {o?.recoveryHoldUntil && <Item label={t("d_hold")} value={date(o.recoveryHoldUntil)} />}
        {o?.cleanupStatus && <Item label={t("d_removal")} value={`${o.cleanupStatus}${o.cleanupError ? ` · ${o.cleanupError}` : ""}`} />}
      </dl>
      {!o?.managed && <p className="text-muted-foreground">{t("d_legacy")}</p>}
      {!order.mediaAllowed && <p className="rounded-lg border border-border/60 p-3 text-muted-foreground">{t("d_no_media")}</p>}

      {order.photos.length > 0 && (
        <section>
          <h4 className="mb-2 text-sm font-semibold text-foreground">{t("d_photos")}</h4>
          <ul className="grid gap-3 sm:grid-cols-2">
            {order.photos.map((photo) => (
              <li key={photo.id} className="rounded-lg border border-border/60 p-3">
                <Preview file={fileOf(photo.id, "photo")} kind="image" empty={t("d_no_file")} />
                <p className="mt-2 break-all text-foreground">{photo.id}</p>
                <p className="text-muted-foreground">{t("d_photo_faces", { n: photo.faces })} · {date(photo.createdAt)}</p>
                {!photo.active && <p className="text-muted-foreground">{t("d_photo_removed")}</p>}
              </li>
            ))}
          </ul>
        </section>
      )}

      {order.images.length > 0 && (
        <section>
          <h4 className="mb-2 text-sm font-semibold text-foreground">{t("d_images")}</h4>
          <ul className="grid gap-3 sm:grid-cols-2">
            {order.images.map((image) => {
              const file = fileOf(image.id, "image");
              return (
                <li key={image.id} className="grid grid-cols-[auto_minmax(0,1fr)] gap-3 rounded-xl border border-border/60 p-3">
                  <Preview file={file} kind="image" empty={t("d_no_file")} />
                  <div className="min-w-0 text-muted-foreground">
                    <p className="break-all text-foreground">{image.id}</p>
                    <p>{state(image.status)} · {date(image.createdAt)}</p>
                    {image.deletedAt && <p>{t("d_deleted")}: {date(image.deletedAt)}</p>}
                    {image.prompt && <p className="mt-1 line-clamp-3">{t("d_prompt")}: {image.prompt}</p>}
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {order.animations.length > 0 && (
        <section>
          <h4 className="mb-2 text-sm font-semibold text-foreground">{t("d_animations")}</h4>
          <ul className="space-y-3">
            {order.animations.map((a) => {
              const music = fileOf(a.id, "music");
              return (
                <li key={a.id} className="rounded-xl border border-border/60 p-3 text-muted-foreground">
                  <p className="break-all text-foreground">{a.id}</p>
                  <p>
                    {state(a.status)}
                    {a.durationSeconds !== null && ` · ${t("seconds", { n: a.durationSeconds })}`}
                    {a.aspectRatio && ` · ${a.aspectRatio}`} · {t("d_created")}: {date(a.createdAt)}
                    {a.finalizedAt && ` · ${t("d_finalized")}: ${date(a.finalizedAt)}`}
                  </p>
                  {(a.generatorKey || a.generatorModel) && <p>{t("d_engine")}: {[a.generatorKey, a.generatorModel].filter(Boolean).join(" · ")}</p>}
                  {a.waitingUntil && <p>{t("d_waiting")} {date(a.waitingUntil)}</p>}
                  {a.reviewRequired && <p className="text-foreground">{t("gen_review")}{a.reviewReason ? ` · ${a.reviewReason}` : ""}</p>}
                  {(a.errorCode || a.errorMessage) && <p className="text-destructive">{t("d_failure")}: {[a.errorCode, a.errorMessage].filter(Boolean).join(" · ")}</p>}
                  {a.deletedAt && <p>{t("d_deleted")}: {date(a.deletedAt)}</p>}
                  {a.greetingText && <p className="mt-1 whitespace-pre-wrap">{t("d_greeting")}: {a.greetingText}</p>}
                  {a.prompt && <p className="mt-1 line-clamp-3">{t("d_prompt")}: {a.prompt}</p>}
                  <div className="mt-3 grid gap-3 sm:grid-cols-2">
                    <Media label={t("r_animation")} file={fileOf(a.id, "animation")} kind="video" empty={t("d_no_file")} />
                    <Media label={t("r_final")} file={fileOf(a.id, "final")} kind="video" empty={t("d_no_file")} />
                  </div>
                  {music && (
                    <div className="mt-3">
                      <p className="mb-1 font-medium text-foreground">{t("r_music")}</p>
                      {music.url ? <audio src={music.url} controls preload="none" className="w-full" /> : <p>{t("d_no_file")}</p>}
                    </div>
                  )}
                  {actions(a)}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <section>
        <h4 className="text-sm font-semibold text-foreground">{t("d_files")}</h4>
        <p className="mb-2 mt-1 text-muted-foreground">{t("d_files_note")}</p>
        {order.files.length === 0 ? (
          <p className="text-muted-foreground">{t("st_none")}</p>
        ) : (
          <ul className="space-y-2">
            {order.files.map((f) => (
              <li key={`${f.role}:${f.itemId}:${f.key}`} className="rounded-lg border border-border/60 p-3 text-muted-foreground">
                <p className="font-medium text-foreground">{t(`r_${f.role}`)} · {t(f.provider === "r2" ? "st_r2" : "st_legacy")}</p>
                <p className="break-all">{f.key}</p>
                <p className={f.primary === "recorded" ? "" : "text-destructive"}>
                  {f.primary === "other" ? t("p_other", { s: f.primaryRaw ?? "—" }) : t(`p_${f.primary}`)}
                  {f.sizeBytes !== null && ` · ${f.sizeBytes.toLocaleString()} B`}
                </p>
                <p className={f.backup === "failed" ? "text-destructive" : ""}>
                  {t(`k_${f.backup}`)}
                  {f.backup === "verified" && f.backupVerifiedAt && ` · ${date(f.backupVerifiedAt)}`}
                  {f.checksumMatch !== null && ` · ${t(f.checksumMatch ? "sum_match" : "sum_mismatch")}`}
                  {f.backupError && ` · ${f.backupError}`}
                </p>
                {f.checksum && <p className="break-all">SHA-256: {f.checksum}</p>}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function Item({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="font-medium text-foreground">{label}</dt>
      <dd className="break-words">{value}</dd>
    </div>
  );
}

function Preview({ file, kind, empty }: { file: LiveFile | null; kind: "image" | "video"; empty: string }) {
  if (!file?.url) return <div className="flex h-24 w-24 items-center justify-center rounded-lg bg-muted p-2 text-center text-[10px] text-muted-foreground">{empty}</div>;
  return kind === "image"
    ? <img src={file.url} alt="" loading="lazy" className="h-24 w-24 rounded-lg bg-muted object-cover" />
    : <video src={file.url} controls playsInline preload="none" className="max-h-64 w-full rounded-lg bg-black" />;
}

function Media({ label, file, kind, empty }: { label: string; file: LiveFile | null; kind: "video"; empty: string }) {
  return (
    <div className="min-w-0">
      <p className="mb-1 font-medium text-foreground">{label}</p>
      {file?.url ? <Preview file={file} kind={kind} empty={empty} /> : <p>{empty}</p>}
    </div>
  );
}

/** Super Admin only: who may work with customers' Live Cards. Each tick is one audited grant or revoke. */
function Permissions({ t }: { t: T }) {
  const load = useServerFn(loadLiveGrants);
  const change = useServerFn(setLiveGrantState);
  const [rows, setRows] = useState<LiveGrantRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [pending, setPending] = useState(false);

  const reload = useCallback(async () => {
    try {
      const result = await load();
      setRows(result.ok ? result.rows : null);
      setFailed(!result.ok);
    } catch {
      setRows(null);
      setFailed(true);
    }
  }, [load]);

  useEffect(() => {
    void reload();
  }, [reload]);

  async function toggle(userId: string, permission: LivePermission, grant: boolean) {
    setPending(true);
    let ok = false;
    try {
      ok = (await change({ data: { userId, permission, grant } })).ok;
    } catch {
      ok = false;
    }
    // The ticks always show what is stored, never what was clicked.
    await reload();
    if (!ok) setFailed(true);
    setPending(false);
  }

  return (
    <section className={`${card} mt-8`}>
      <h2 className="flex items-center gap-1.5 text-sm font-semibold text-foreground"><ShieldCheck className="h-4 w-4" /> {t("perm_title")}</h2>
      <p className="mt-1 text-xs text-muted-foreground">{t("perm_hint")}</p>
      {failed && <p role="alert" className="mt-2 text-xs text-destructive">{t("perm_unavailable")}</p>}
      {rows && rows.length === 0 && <p className="mt-2 text-xs text-muted-foreground">{t("perm_none")}</p>}
      {rows && rows.length > 0 && (
        <ul className="mt-3 space-y-3">
          {rows.map((r) => (
            <li key={r.userId} className="rounded-lg border border-border/50 bg-background px-3 py-2">
              <p className="truncate text-xs font-medium text-foreground">{r.email ?? r.userId} · {t(`role_${r.role}`)}</p>
              <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1.5">
                {LIVE_PERMISSIONS.map((permission) => (
                  <label key={permission} className="flex items-center gap-1.5 text-xs text-foreground">
                    <input type="checkbox" checked={r.permissions.includes(permission)} disabled={pending} onChange={(e) => void toggle(r.userId, permission, e.target.checked)} />
                    {t(`perm_${permission}`)}
                  </label>
                ))}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
