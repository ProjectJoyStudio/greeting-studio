import { useState } from "react";
import { queryOptions, useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { useI18n } from "@/lib/i18n";
import { useAdminRole } from "@/lib/admin/role";
import { awardRewardCreditsFn, loadRewardCandidatesFn, loadRewardHistoryFn } from "@/lib/admin/reward-candidates.functions";
import { REWARD_PAGE_SIZE, type RewardAwardError, type RewardView } from "@/lib/admin/reward-candidates";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const candidatesQuery = (search: string, view: RewardView, page: number) => queryOptions({
  queryKey: ["admin-reward-candidates", search, view, page],
  queryFn: () => loadRewardCandidatesFn({ data: { search, view, page } }),
  staleTime: 60_000,
});
const historyQuery = (userId: string) => queryOptions({
  queryKey: ["admin-reward-history", userId],
  queryFn: () => loadRewardHistoryFn({ data: { userId } }),
  staleTime: 60_000,
});
// One draft per opened dialog: its operation ID stays the same through every retry, so a repeated
// click or a resent request can never credit the same reward twice.
interface AwardDraft { userId: string; operationId: string; amount: string; reason: string; step: "form" | "confirm"; error: string | null }
const AWARD_ERRORS: Record<RewardAwardError, string> = {
  forbidden: "admin_rewards_denied", invalid: "admin_rewards_err_input", not_eligible: "admin_rewards_err_eligible",
  operation_mismatch: "admin_rewards_err_failed", failed: "admin_rewards_err_failed",
};
const parseAmount = (v: string): number | null => /^[1-9]\d{0,9}$/.test(v.trim()) && Number(v.trim()) <= 2147483647 ? Number(v.trim()) : null;
export const Route = createFileRoute("/admin/reward-candidates")({
  ssr: false,
  validateSearch: (s: Record<string, unknown>): { q?: string; view?: "ranking"; page?: number } => {
    const page = Math.floor(Number(s["page"]));
    return {
      ...(typeof s["q"] === "string" && s["q"].trim() ? { q: s["q"].trim().slice(0, 254) } : {}),
      ...(s["view"] === "ranking" ? { view: "ranking" as const } : {}),
      ...(Number.isFinite(page) && page > 1 && page <= 1_000_000 ? { page } : {}),
    };
  },
  loaderDeps: ({ search }): { q: string; view: RewardView; page: number } => ({ q: search.q ?? "", view: search.view ?? "all", page: search.page ?? 1 }),
  loader: ({ context, deps }) => Promise.all([
    context.queryClient.ensureQueryData(candidatesQuery(deps.q, deps.view, deps.page)),
    context.queryClient.ensureQueryData(historyQuery(UUID.test(deps.q) ? deps.q : "")),
  ]),
  head: () => ({ meta: [
    { title: "Reward candidates — Project Joy Admin" },
    { name: "description", content: "Customer reward recommendations and manual credit rewards." },
    { property: "og:title", content: "Reward candidates — Project Joy Admin" },
    { property: "og:description", content: "Customer reward recommendations and manual credit rewards." },
    { property: "og:type", content: "website" },
    { name: "twitter:card", content: "summary" },
    { name: "robots", content: "noindex, nofollow" },
  ] }),
  component: CandidatesPage,
  errorComponent: CandidatesError,
  notFoundComponent: CandidatesNotFound,
});
function CandidatesError() {
  const { t } = useI18n();
  return <p role="alert" className="text-sm text-muted-foreground">{t("admin_overview_unavailable")}</p>;
}
function CandidatesNotFound() {
  const { t } = useI18n();
  return <p role="alert" className="text-sm text-muted-foreground">{t("admin_overview_unavailable")}</p>;
}
function CandidatesPage() {
  const { t, lang } = useI18n();
  const { role, loading } = useAdminRole();
  const { q = "", view = "all", page = 1 } = Route.useSearch();
  const navigate = Route.useNavigate();
  const { data } = useSuspenseQuery(candidatesQuery(q, view, page));
  // Reward history narrows only for a full User ID; a name or e-mail search leaves it complete.
  const { data: history } = useSuspenseQuery(historyQuery(UUID.test(q) ? q : ""));
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<AwardDraft | null>(null);
  const award = useServerFn(awardRewardCreditsFn);
  const awarding = useMutation({
    mutationFn: (v: { userId: string; amount: number; reason: string; operationId: string }) => award({ data: v }),
    onSuccess: async (result) => {
      if (!result.ok) { setDraft(d => d && { ...d, error: t(AWARD_ERRORS[result.error]) }); return; }
      setDraft(null);
      toast.success(t(result.reused ? "admin_rewards_repeat" : "admin_rewards_done"));
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["admin-reward-candidates"] }),
        queryClient.invalidateQueries({ queryKey: ["admin-reward-history"] }),
      ]);
    },
    onError: () => setDraft(d => d && { ...d, error: t("admin_rewards_err_failed") }),
  });
  if (loading) return <p className="text-sm text-muted-foreground">{t("admin_gate_loading")}</p>;
  if (role !== "super_admin" || !data.allowed) return <p role="alert" className="text-sm text-muted-foreground">{t("admin_rewards_denied")}</p>;
  const number = (n: number | null) => n === null ? t("admin_overview_unavailable") : new Intl.NumberFormat(lang).format(n);
  const creditFields = [
    ["paidCredits", "admin_rewards_paid"], ["purchaseBonus", "admin_rewards_bonus"],
    ["giftCredits", "admin_rewards_gift"], ["promotionalCredits", "admin_rewards_promo"],
    ["adjustments", "admin_rewards_adjust"], ["spentCredits", "admin_rewards_spent"],
  ] as const;
  const pages = Math.max(1, Math.ceil(data.total / REWARD_PAGE_SIZE));
  const statusLabel = (s: string) => s === "active" || s === "suspended" || s === "deleted" ? t(`admin_rewards_status_${s}`) : s;
  const tab = (active: boolean) => `rounded-lg border px-3 py-1.5 text-sm transition ${active ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card hover:bg-muted"}`;
  return <div className="space-y-4">
    <header className="space-y-2">
      <h1 className="font-[Fraunces] text-3xl font-semibold">{t("admin_rewards_title")}</h1>
      <p className="text-sm font-medium text-primary">{t("admin_rewards_note")}</p>
      <p className="max-w-3xl text-xs text-muted-foreground">{t("admin_rewards_basis")}</p>
    </header>
    <nav className="flex flex-wrap gap-2" aria-label={t("admin_rewards_title")}>
      <Link to="/admin/reward-candidates" search={q ? { q } : {}} className={tab(view === "all")} aria-current={view === "all" ? "page" : undefined}>{t("admin_rewards_view_all")}</Link>
      <Link to="/admin/reward-candidates" search={q ? { q, view: "ranking" } : { view: "ranking" }} className={tab(view === "ranking")} aria-current={view === "ranking" ? "page" : undefined}>{t("admin_rewards_view_ranking")}</Link>
    </nav>
    <form key={q} className="flex flex-col gap-2 sm:flex-row" onSubmit={e => {
      e.preventDefault();
      const text = String(new FormData(e.currentTarget).get("q") ?? "").trim();
      void navigate({ search: { ...(text ? { q: text } : {}), ...(view === "ranking" ? { view } : {}) } });
    }}>
      <Input name="q" className="sm:max-w-sm" aria-label={t("admin_rewards_search_any")} placeholder={t("admin_rewards_search_any")} defaultValue={q} maxLength={254} />
      <Button type="submit">{t("admin_rewards_find")}</Button>
      <Button type="button" variant="outline" onClick={e => { e.currentTarget.form?.reset(); void navigate({ search: view === "ranking" ? { view } : {} }); }}>{t("admin_rewards_reset")}</Button>
    </form>
    {data.unavailable ? <p role="alert" className="text-sm text-muted-foreground">{t("admin_overview_unavailable")}</p> : <>
      <p className="text-xs text-muted-foreground">{t(view === "ranking" ? "admin_rewards_ranking_note" : "admin_rewards_all_note")} {t("admin_rewards_total")}: {number(data.total)}</p>
      <div className="rounded-xl border border-border bg-card">
        <Table>
          <TableHeader><TableRow>
            <TableHead>{t("admin_rewards_customer")}</TableHead>
            <TableHead>{t("admin_rewards_status")}</TableHead>
            <TableHead>{t("admin_metric_completed_orders")}</TableHead>
            <TableHead>{t("admin_rewards_days")}</TableHead>
            <TableHead>{t("admin_rewards_last")}</TableHead>
            <TableHead>{t("admin_nav_your_credits")}</TableHead>
            <TableHead />
          </TableRow></TableHeader>
          <TableBody>{data.rows.map(row => <TableRow key={row.userId}>
            <TableCell className="space-y-0.5 text-xs">
              {row.name && <div className="text-sm font-medium break-words">{row.name}</div>}
              <div className="break-all">{row.email === null ? t("admin_overview_unavailable") : row.email}</div>
              <div className="font-mono text-muted-foreground break-all">{row.userId}</div>
            </TableCell>
            <TableCell className="text-xs"><span className={row.status === "active" ? "" : "font-medium text-destructive"}>{statusLabel(row.status)}</span></TableCell>
            <TableCell>{number(row.completedOrders)}</TableCell>
            <TableCell>{number(row.activeDays)}</TableCell>
            <TableCell className="text-xs">{row.lastActivity ? new Intl.DateTimeFormat(lang, { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }).format(new Date(row.lastActivity)) : t(row.activeDays === null ? "admin_overview_unavailable" : "admin_rewards_no_date")}</TableCell>
            <TableCell><dl className="min-w-56 space-y-1 text-xs">{creditFields.map(([key, label]) => <div key={key} className="flex justify-between gap-3"><dt className="text-muted-foreground">{t(label)}</dt><dd>{number(row[key])}</dd></div>)}</dl></TableCell>
            <TableCell><Button type="button" size="sm" variant="outline" disabled={row.status !== "active"} title={row.status !== "active" ? t("admin_rewards_award_blocked") : undefined} onClick={() => setDraft({ userId: row.userId, operationId: crypto.randomUUID(), amount: "", reason: "", step: "form", error: null })}>{t("admin_rewards_award")}</Button></TableCell>
          </TableRow>)}</TableBody>
        </Table>
        {data.rows.length === 0 && <p className="p-5 text-sm text-muted-foreground">{t("admin_rewards_none")}</p>}
      </div>
      {view === "all" && pages > 1 && <nav className="flex flex-wrap items-center gap-3 text-sm" aria-label={t("admin_rewards_page")}>
        <Button type="button" size="sm" variant="outline" disabled={page <= 1} onClick={() => void navigate({ search: prev => ({ ...prev, page: page - 1 > 1 ? page - 1 : undefined }) })}>{t("admin_rewards_prev")}</Button>
        <span className="text-muted-foreground">{t("admin_rewards_page")} {number(page)} / {number(pages)}</span>
        <Button type="button" size="sm" variant="outline" disabled={page >= pages} onClick={() => void navigate({ search: prev => ({ ...prev, page: page + 1 }) })}>{t("admin_rewards_next")}</Button>
      </nav>}
    </>}
    <section className="space-y-2">
      <h2 className="font-[Fraunces] text-xl font-semibold">{t("admin_rewards_history")}</h2>
      {history.unavailable || !history.allowed ? <p role="alert" className="text-sm text-muted-foreground">{t("admin_overview_unavailable")}</p> :
        <div className="rounded-xl border border-border bg-card">
          <Table>
            <TableHeader><TableRow>
              <TableHead>{t("admin_rewards_date")}</TableHead>
              <TableHead>{t("admin_rewards_user")}</TableHead>
              <TableHead>{t("admin_rewards_credits")}</TableHead>
              <TableHead>{t("admin_rewards_reason")}</TableHead>
              <TableHead>{t("admin_rewards_admin")}</TableHead>
              <TableHead>{t("admin_rewards_operation")}</TableHead>
            </TableRow></TableHeader>
            <TableBody>{history.rows.map(h => <TableRow key={h.id}>
              <TableCell className="text-xs">{new Intl.DateTimeFormat(lang, { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }).format(new Date(h.createdAt))}</TableCell>
              <TableCell className="font-mono text-xs">{h.userId}</TableCell>
              <TableCell>{number(h.amount)}</TableCell>
              <TableCell className="max-w-xs whitespace-pre-wrap break-words text-xs">{h.reason ?? t("admin_overview_unavailable")}</TableCell>
              <TableCell className="font-mono text-xs">{h.adminId ?? t("admin_overview_unavailable")}</TableCell>
              <TableCell className="font-mono text-xs">{h.operationId ?? t("admin_overview_unavailable")}</TableCell>
            </TableRow>)}</TableBody>
          </Table>
          {history.rows.length === 0 && <p className="p-5 text-sm text-muted-foreground">{t("admin_rewards_history_empty")}</p>}
        </div>}
    </section>
    <Dialog open={draft !== null} onOpenChange={open => { if (!open && !awarding.isPending) setDraft(null); }}>
      {draft && <DialogContent>
        <DialogHeader>
          <DialogTitle>{t(draft.step === "form" ? "admin_rewards_award" : "admin_rewards_confirm_title")}</DialogTitle>
          <DialogDescription>{draft.step === "form" ? <span className="font-mono text-xs break-all">{draft.userId}</span> : t("admin_rewards_confirm_text")}</DialogDescription>
        </DialogHeader>
        {draft.step === "form" ? <form className="space-y-3" onSubmit={e => {
          e.preventDefault();
          const reason = draft.reason.trim();
          if (parseAmount(draft.amount) === null || !reason || reason.length > 500) { setDraft({ ...draft, error: t("admin_rewards_err_input") }); return; }
          setDraft({ ...draft, reason, amount: draft.amount.trim(), step: "confirm", error: null });
        }}>
          <div className="space-y-1">
            <Label htmlFor="reward-amount">{t("admin_rewards_amount")}</Label>
            <Input id="reward-amount" inputMode="numeric" autoComplete="off" maxLength={10} value={draft.amount} onChange={e => setDraft({ ...draft, amount: e.target.value, error: null })} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="reward-reason">{t("admin_rewards_reason")}</Label>
            <Textarea id="reward-reason" maxLength={500} rows={3} value={draft.reason} onChange={e => setDraft({ ...draft, reason: e.target.value, error: null })} />
          </div>
          {draft.error && <p role="alert" className="text-sm text-destructive">{draft.error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setDraft(null)}>{t("admin_cancel")}</Button>
            <Button type="submit">{t("admin_rewards_continue")}</Button>
          </DialogFooter>
        </form> : <div className="space-y-3">
          <dl className="space-y-2 text-sm">
            <div><dt className="text-xs text-muted-foreground">{t("admin_rewards_user")}</dt><dd className="font-mono text-xs break-all">{draft.userId}</dd></div>
            <div><dt className="text-xs text-muted-foreground">{t("admin_rewards_credits")}</dt><dd className="font-semibold">{number(parseAmount(draft.amount))}</dd></div>
            <div><dt className="text-xs text-muted-foreground">{t("admin_rewards_reason")}</dt><dd className="whitespace-pre-wrap break-words">{draft.reason}</dd></div>
          </dl>
          {draft.error && <p role="alert" className="text-sm text-destructive">{draft.error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={awarding.isPending} onClick={() => setDraft({ ...draft, step: "form", error: null })}>{t("admin_rewards_back")}</Button>
            <Button type="button" disabled={awarding.isPending} onClick={() => {
              const amount = parseAmount(draft.amount);
              if (amount === null || awarding.isPending) return;
              awarding.mutate({ userId: draft.userId, amount, reason: draft.reason, operationId: draft.operationId });
            }}>{t("admin_rewards_confirm")}</Button>
          </DialogFooter>
        </div>}
      </DialogContent>}
    </Dialog>
  </div>;
}
