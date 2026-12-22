import { queryOptions, useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useI18n } from "@/lib/i18n";
import { useAdminRole } from "@/lib/admin/role";
import { loadRewardCandidatesFn } from "@/lib/admin/reward-candidates.functions";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

const candidatesQuery = (userId: string) => queryOptions({
  queryKey: ["admin-reward-candidates", userId],
  queryFn: () => loadRewardCandidatesFn({ data: { userId } }),
  staleTime: 60_000,
});
export const Route = createFileRoute("/admin/reward-candidates")({
  ssr: false,
  validateSearch: (s: Record<string, unknown>): { userId?: string } => typeof s["userId"] === "string" && s["userId"] ? { userId: s["userId"] } : {},
  loaderDeps: ({ search }) => ({ userId: search.userId ?? "" }),
  loader: ({ context, deps }) => context.queryClient.ensureQueryData(candidatesQuery(deps.userId)),
  head: () => ({ meta: [
    { title: "Reward candidates — Project Joy Admin" },
    { name: "description", content: "Read-only customer reward recommendations based on recorded activity." },
    { property: "og:title", content: "Reward candidates — Project Joy Admin" },
    { property: "og:description", content: "Read-only customer reward recommendations based on recorded activity." },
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
  const { userId = "" } = Route.useSearch();
  const navigate = Route.useNavigate();
  const { data } = useSuspenseQuery(candidatesQuery(userId));
  if (loading) return <p className="text-sm text-muted-foreground">{t("admin_gate_loading")}</p>;
  if (role !== "super_admin" || !data.allowed) return <p role="alert" className="text-sm text-muted-foreground">{t("admin_rewards_denied")}</p>;
  const number = (n: number | null) => n === null ? t("admin_overview_unavailable") : new Intl.NumberFormat(lang).format(n);
  const creditFields = [
    ["paidCredits", "admin_rewards_paid"], ["purchaseBonus", "admin_rewards_bonus"],
    ["giftCredits", "admin_rewards_gift"], ["promotionalCredits", "admin_rewards_promo"],
    ["adjustments", "admin_rewards_adjust"], ["spentCredits", "admin_rewards_spent"],
  ] as const;
  return <div className="space-y-4">
    <header className="space-y-2">
      <h1 className="font-[Fraunces] text-3xl font-semibold">{t("admin_rewards_title")}</h1>
      <p className="text-sm font-medium text-primary">{t("admin_rewards_note")}</p>
      <p className="max-w-3xl text-xs text-muted-foreground">{t("admin_rewards_basis")}</p>
    </header>
    <form key={userId} className="flex flex-col gap-2 sm:flex-row" onSubmit={e => {
      e.preventDefault();
      const draft = String(new FormData(e.currentTarget).get("userId") ?? "").trim();
      void navigate({ search: draft ? { userId: draft } : {} });
    }}>
      <Input name="userId" className="sm:max-w-sm" aria-label={t("admin_rewards_search")} placeholder={t("admin_rewards_search")} defaultValue={userId} maxLength={36} />
      <Button type="submit">{t("admin_rewards_find")}</Button>
      <Button type="button" variant="outline" onClick={e => { e.currentTarget.form?.reset(); void navigate({ search: {} }); }}>{t("admin_rewards_reset")}</Button>
    </form>
    {data.unavailable ? <p role="alert" className="text-sm text-muted-foreground">{t("admin_overview_unavailable")}</p> : <>
      <p className="text-xs text-muted-foreground">{t("admin_rewards_limit")}</p>
      <div className="rounded-xl border border-border bg-card">
        <Table>
          <TableHeader><TableRow>
            <TableHead>{t("admin_rewards_user")}</TableHead>
            <TableHead>{t("admin_metric_completed_orders")}</TableHead>
            <TableHead>{t("admin_rewards_days")}</TableHead>
            <TableHead>{t("admin_rewards_last")}</TableHead>
            <TableHead>{t("admin_nav_your_credits")}</TableHead>
          </TableRow></TableHeader>
          <TableBody>{data.rows.map(row => <TableRow key={row.userId}>
            <TableCell className="font-mono text-xs">{row.userId}</TableCell>
            <TableCell>{number(row.completedOrders)}</TableCell>
            <TableCell>{number(row.activeDays)}</TableCell>
            <TableCell className="text-xs">{row.lastActivity ? new Intl.DateTimeFormat(lang, { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }).format(new Date(row.lastActivity)) : t(row.activeDays === null ? "admin_overview_unavailable" : "admin_rewards_no_date")}</TableCell>
            <TableCell><dl className="min-w-56 space-y-1 text-xs">{creditFields.map(([key, label]) => <div key={key} className="flex justify-between gap-3"><dt className="text-muted-foreground">{t(label)}</dt><dd>{number(row[key])}</dd></div>)}</dl></TableCell>
          </TableRow>)}</TableBody>
        </Table>
        {data.rows.length === 0 && <p className="p-5 text-sm text-muted-foreground">{t("admin_rewards_empty")}</p>}
      </div>
    </>}
  </div>;
}
