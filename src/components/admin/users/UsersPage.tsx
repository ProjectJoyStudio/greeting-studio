// Admin → Customers: a read-only list of all real registered accounts, including staff, with a compact
// detail view. Nothing on this page changes an account, a balance or an order.
import { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { getRouteApi, Link } from "@tanstack/react-router";
import { RefreshCw } from "lucide-react";

import { FirstFreePanel } from "./FirstFreePanel";
import { useLocalUsers, type LocalUsers } from "./i18n";
import { useI18n } from "@/lib/i18n";
import type { Lang } from "@/lib/i18n/types";
import { useAdminRole } from "@/lib/admin/role";
import { loadCustomerDetailsFn, loadCustomersFn } from "@/lib/admin/customers.functions";
import {
  CUSTOMER_PAGE_SIZE, CUSTOMER_STATUS_FILTERS,
  type CustomerCredits, type CustomerDetails, type CustomerProducts, type CustomerStatusFilter,
} from "@/lib/admin/customers";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

const route = getRouteApi("/admin/users");
const KNOWN_STATUS = new Set(["active", "suspended", "deleted"]);

export function UsersPage() {
  const { t, lang } = useI18n();
  const L = useLocalUsers(lang);
  const { role, loading: roleLoading } = useAdminRole();
  const { q = "", status = "all", page = 1 } = route.useSearch();
  const navigate = route.useNavigate();
  const [opened, setOpened] = useState<string | null>(null);
  // The server decides again; this only avoids a request that is certain to be refused.
  const mayRead = role === "admin" || role === "super_admin";
  const list = useQuery({
    queryKey: ["admin-customers", q, status, page],
    queryFn: () => loadCustomersFn({ data: { search: q, status, page } }),
    enabled: mayRead,
    placeholderData: keepPreviousData,
    staleTime: 0,
  });
  const data = list.data;
  const number = (n: number) => new Intl.NumberFormat(lang).format(n);
  const statusLabel = (s: string | null) => s === null ? L("unavailable") : KNOWN_STATUS.has(s) ? t(`admin_rewards_status_${s}`) : s;
  const filterLabel = (s: CustomerStatusFilter) => s === "all" ? L("st_all") : s === "none" ? L("st_none") : statusLabel(s);
  const pages = Math.max(1, Math.ceil((data?.total ?? 0) / CUSTOMER_PAGE_SIZE));
  const go = (next: { q?: string; status?: CustomerStatusFilter; page?: number }) => {
    const text = next.q ?? q;
    const filter = next.status ?? status;
    const target = next.page ?? 1;
    void navigate({ search: { ...(text ? { q: text } : {}), ...(filter !== "all" ? { status: filter } : {}), ...(target > 1 ? { page: target } : {}) } });
  };

  return (
    <div className="space-y-6">
      <header className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3">
        <div className="min-w-0">
          <h1 className="font-[Fraunces] text-2xl font-semibold text-foreground sm:text-3xl">{L("title")}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{L("subtitle")}</p>
        </div>
        <Button type="button" variant="outline" size="sm" className="shrink-0" disabled={!mayRead || list.isFetching} onClick={() => void list.refetch()}>
          <RefreshCw className={`h-4 w-4 ${list.isFetching ? "animate-spin" : ""}`} /> {L("refresh")}
        </Button>
      </header>

      <FirstFreePanel />

      {roleLoading ? <p className="text-sm text-muted-foreground">{L("loading")}</p>
        : !mayRead || data?.allowed === false ? <p role="alert" className="text-sm text-muted-foreground">{L("denied")}</p>
        : <section className="space-y-4" aria-label={L("title")}>
          <form key={q} className="flex flex-col gap-2 sm:flex-row sm:flex-wrap" onSubmit={e => {
            e.preventDefault();
            go({ q: String(new FormData(e.currentTarget).get("q") ?? "").trim() });
          }}>
            <Input name="q" className="sm:max-w-sm" aria-label={L("search")} placeholder={L("search")} defaultValue={q} maxLength={254} />
            <Button type="submit">{L("find")}</Button>
            <Button type="button" variant="outline" onClick={e => { e.currentTarget.form?.reset(); void navigate({ search: {} }); }}>{L("reset")}</Button>
            <Select value={status} onValueChange={v => go({ status: CUSTOMER_STATUS_FILTERS.find(s => s === v) ?? "all" })}>
              <SelectTrigger className="sm:w-56" aria-label={L("status_filter")}><SelectValue /></SelectTrigger>
              <SelectContent>
                {CUSTOMER_STATUS_FILTERS.map(s => <SelectItem key={s} value={s}>{filterLabel(s)}</SelectItem>)}
              </SelectContent>
            </Select>
          </form>
          <p className="text-xs text-muted-foreground">{L("note")}</p>

          {list.isError || data?.unavailable ? <p role="alert" className="text-sm text-muted-foreground">{L("unavailable")}</p>
            : !data ? <p className="text-sm text-muted-foreground">{L("loading")}</p>
            : <>
              <p className="text-xs text-muted-foreground">{L("found")}: {number(data.total)}</p>
              <div className="rounded-xl border border-border bg-card">
                <Table>
                  <TableHeader><TableRow>
                    <TableHead>{L("col_customer")}</TableHead>
                    <TableHead>{L("col_registered")}</TableHead>
                    <TableHead>{L("col_status")}</TableHead>
                    <TableHead className="text-right">{L("col_credits")}</TableHead>
                    <TableHead className="text-right">{L("col_orders")}</TableHead>
                    <TableHead />
                  </TableRow></TableHeader>
                  <TableBody>
                    {data.rows.map(row => <TableRow key={row.userId}>
                      <TableCell className="space-y-0.5 text-xs">
                        <div className={row.name ? "text-sm font-medium text-foreground" : "text-sm text-muted-foreground"}>{row.name || L("not_provided")}</div>
                        <span className="inline-block rounded border border-border bg-muted px-1.5 py-0.5 text-xs font-medium text-foreground">{L(`role_${row.role}`)}</span>
                        <div className="break-all text-muted-foreground">{row.email || L("not_provided")}</div>
                        <div className="break-all font-mono text-[11px] text-muted-foreground">{row.userId}</div>
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-xs">{date(row.registeredAt, lang, L)}</TableCell>
                      <TableCell className="text-xs">
                        <div>{statusLabel(row.status)}</div>
                        {row.signInBlocked && <div className="text-destructive">{L("sign_in_blocked")}</div>}
                      </TableCell>
                      <TableCell className="text-right font-medium">{row.credits ? number(total(row.credits)) : L("unavailable")}</TableCell>
                      <TableCell className="text-right">{row.completedOrders === null ? L("unavailable") : number(row.completedOrders)}</TableCell>
                      <TableCell className="text-right">
                        <Button type="button" variant="outline" size="sm" onClick={() => setOpened(row.userId)}>{L("details")}</Button>
                      </TableCell>
                    </TableRow>)}
                    {data.rows.length === 0 && <TableRow><TableCell colSpan={6} className="py-8 text-center text-sm text-muted-foreground">{L("empty")}</TableCell></TableRow>}
                  </TableBody>
                </Table>
              </div>
              <nav className="flex flex-wrap items-center justify-between gap-2" aria-label={L("page_of", { n: page, m: pages })}>
                <span className="text-xs text-muted-foreground">{L("page_of", { n: page, m: pages })}</span>
                <span className="flex gap-2">
                  <Button type="button" variant="outline" size="sm" disabled={page <= 1} onClick={() => go({ page: page - 1 })}>{L("prev")}</Button>
                  <Button type="button" variant="outline" size="sm" disabled={page >= pages} onClick={() => go({ page: page + 1 })}>{L("next")}</Button>
                </span>
              </nav>
            </>}
        </section>}

      {opened && <CustomerDialog userId={opened} L={L} lang={lang} statusLabel={statusLabel} number={number} onClose={() => setOpened(null)} />}
    </div>
  );
}

const total = (c: CustomerCredits) => c.bonus + c.purchased;
function date(iso: string | null, lang: Lang, L: LocalUsers, withTime = false): string {
  if (!iso || !Number.isFinite(Date.parse(iso))) return L("unavailable");
  return withTime ? new Date(iso).toLocaleString(lang, { dateStyle: "medium", timeStyle: "short" }) : new Date(iso).toLocaleDateString(lang, { dateStyle: "medium" });
}

// Each product keeps its own administration section; this page only points to it.
const PRODUCTS = [
  { key: "cards", label: "p_cards", to: "/admin/user-drafts" },
  { key: "live", label: "p_live", to: "/admin/user-live-cards" },
  { key: "video", label: "p_video", to: "/admin/user-video-greetings" },
  { key: "books", label: "p_books", to: "/admin/memory-book" },
  { key: "other", label: "p_other", to: null },
] as const satisfies readonly { key: keyof CustomerProducts; label: string; to: string | null }[];

function CustomerDialog({ userId, L, lang, statusLabel, number, onClose }: {
  userId: string; L: LocalUsers; lang: Lang; statusLabel: (s: string | null) => string; number: (n: number) => string; onClose: () => void;
}) {
  const details = useQuery({
    queryKey: ["admin-customer", userId],
    queryFn: () => loadCustomerDetailsFn({ data: { userId } }),
    staleTime: 0,
  });
  const data = details.data;
  return (
    <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{L("d_title")}</DialogTitle>
          <DialogDescription>{L("d_readonly")}</DialogDescription>
        </DialogHeader>
        {details.isError || data?.unavailable ? <p role="alert" className="text-sm text-muted-foreground">{L("unavailable")}</p>
          : !data ? <p className="text-sm text-muted-foreground">{L("loading")}</p>
          : !data.allowed ? <p role="alert" className="text-sm text-muted-foreground">{L("denied")}</p>
          : !data.customer ? <p role="alert" className="text-sm text-muted-foreground">{L("d_missing")}</p>
          : <CustomerBody c={data.customer} L={L} lang={lang} statusLabel={statusLabel} number={number} />}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>{L("close")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CustomerBody({ c, L, lang, statusLabel, number }: {
  c: CustomerDetails; L: LocalUsers; lang: Lang; statusLabel: (s: string | null) => string; number: (n: number) => string;
}) {
  const count = (n: number | null) => n === null ? L("unavailable") : number(n);
  return (
    <div className="space-y-4 text-sm">
      <Block title={L("d_profile")}>
        <Line label={L("d_name")} value={c.name || L("not_provided")} />
        <Line label={L("d_email")} value={c.email || L("not_provided")} />
        <Line label={L("d_role")} value={L(`role_${c.role}`)} />
        <Line label={L("d_email_confirmed")} value={L(c.emailConfirmed ? "yes" : "no")} />
        <Line label={L("d_id")} value={c.userId} mono />
        <Line label={L("col_registered")} value={date(c.registeredAt, lang, L, true)} />
        <Line label={L("col_status")} value={c.signInBlocked ? `${statusLabel(c.status)} · ${L("sign_in_blocked")}` : statusLabel(c.status)} />
        <Line label={L("d_profile_record")} value={L(c.hasProfile ? "d_exists" : "d_absent")} />
        <Line label={L("d_language")} value={c.language ? c.language.toUpperCase() : L("not_provided")} />
      </Block>
      <Block title={L("d_credits")}>
        {c.credits ? <>
          <Line label={L("d_bonus")} value={number(c.credits.bonus)} />
          <Line label={L("d_purchased")} value={number(c.credits.purchased)} />
          <Line label={L("d_total")} value={number(total(c.credits))} />
          <Line label={L("d_reserved")} value={number(c.credits.reserved)} />
        </> : <p className="text-muted-foreground">{L("unavailable")}</p>}
      </Block>
      <Block title={L("d_activity")}>
        <Line label={L("d_days")} value={count(c.activeDays)} />
        <Line label={L("d_last")} value={c.activeDays === null ? L("unavailable") : c.lastActivity ? date(c.lastActivity, lang, L, true) : L("d_none")} />
        <p className="text-xs text-muted-foreground">{L("d_activity_note")}</p>
      </Block>
      <Block title={L("d_orders")}>
        <Line label={L("d_completed")} value={count(c.completedOrders)} />
        {c.products ? <Table>
          <TableHeader><TableRow>
            <TableHead>{L("d_product")}</TableHead>
            <TableHead className="text-right">{L("d_completed")}</TableHead>
            <TableHead className="text-right">{L("d_unfinished")}</TableHead>
            <TableHead className="text-right">{L("d_section")}</TableHead>
          </TableRow></TableHeader>
          <TableBody>
            {PRODUCTS.map(p => {
              const figures = c.products?.[p.key];
              if (!figures) return null;
              return <TableRow key={p.key}>
                <TableCell>{L(p.label)}</TableCell>
                <TableCell className="text-right">{number(figures.completed)}</TableCell>
                <TableCell className="text-right">{number(Math.max(0, figures.started - figures.completed))}</TableCell>
                <TableCell className="text-right">{p.to ? <Link to={p.to} className="text-primary underline-offset-2 hover:underline">{L("d_open")}</Link> : "—"}</TableCell>
              </TableRow>;
            })}
          </TableBody>
        </Table> : <p className="text-muted-foreground">{L("unavailable")}</p>}
        <p className="text-xs text-muted-foreground">{L("d_orders_note")}</p>
      </Block>
    </div>
  );
}

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2 rounded-lg border border-border bg-card p-4">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{title}</h3>
      {children}
    </section>
  );
}
function Line({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] gap-3">
      <span className="text-muted-foreground">{label}</span>
      <span className={`min-w-0 break-words text-right text-foreground ${mono ? "break-all font-mono text-xs" : ""}`}>{value}</span>
    </div>
  );
}
