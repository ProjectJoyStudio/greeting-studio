// Accounting: the landing page (Order 35). Six subsections; Income (Order 35.1), Expenses (Order 35.2), Charity Accounting
// (Order 35.3) and Settings and Access are built. The others are named as not built and show no figure and no control — nothing is estimated or simulated.
import type { ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { FileText, HeartHandshake, LayoutDashboard, Settings, ShieldCheck, TrendingDown, TrendingUp } from "lucide-react";

import { loadAccountingHomeFn } from "@/lib/accounting/accounting.functions";
import {
  ACCOUNTING_SECTIONS, permissionWorks, sectionState, type AccountingRights, type AccountingSectionKey,
} from "@/lib/accounting/model";

import { Badge, Loaded, Note, Shell, card, heading, hint, useAccountingQuery, useAc, type Tr } from "./shared";

const icon = "h-5 w-5";
const ICONS: Record<AccountingSectionKey, ReactNode> = {
  overview: <LayoutDashboard className={icon} />,
  income: <TrendingUp className={icon} />,
  expenses: <TrendingDown className={icon} />,
  charity: <HeartHandshake className={icon} />,
  documents: <FileText className={icon} />,
  control: <ShieldCheck className={icon} />,
  settings: <Settings className={icon} />,
};

function SectionCard({ sectionKey, rights, t }: { sectionKey: AccountingSectionKey; rights: AccountingRights; t: Tr }) {
  const state = sectionState(rights, sectionKey);
  const body = (
    <div className={`${card} flex h-full items-start gap-3 ${state === "open" ? "transition hover:border-primary/60" : "opacity-70"}`}>
      <span className={`shrink-0 rounded-lg p-2 ${state === "open" ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground"}`}>{ICONS[sectionKey]}</span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold text-foreground">{t(`sec_${sectionKey}`)}</span>
        <span className={`${hint} mt-0.5 block`}>{t(`sec_${sectionKey}_text`)}</span>
        <span className="mt-2 block">
          <Badge tone={state === "open" ? "good" : "muted"}>{t(`state_${state}`)}</Badge>
        </span>
      </span>
    </div>
  );
  // Only a built subsection the caller may use is a link.
  if (state === "open" && sectionKey === "settings") return <Link to="/admin/accounting/settings">{body}</Link>;
  if (state === "open" && sectionKey === "income") return <Link to="/admin/accounting/income">{body}</Link>;
  if (state === "open" && sectionKey === "expenses") return <Link to="/admin/accounting/expenses">{body}</Link>;
  if (state === "open" && sectionKey === "charity") return <Link to="/admin/accounting/charity">{body}</Link>;
  if (state === "open" && sectionKey === "documents") return <Link to="/admin/accounting/documents">{body}</Link>;
  if (state === "open" && sectionKey === "control") return <Link to="/admin/accounting/control">{body}</Link>;
  if (state === "open" && sectionKey === "overview") return <Link to="/admin/accounting/overview">{body}</Link>;
  return <div aria-disabled="true">{body}</div>;
}

function YourAccess({ rights, t }: { rights: AccountingRights; t: Tr }) {
  return (
    <section className={card} aria-label={t("your_access")}>
      <h2 className={heading}>{t("your_access")}</h2>
      {rights.superAdmin ? (
        <p className="mt-2 text-sm text-foreground">{t("super_admin_access")}</p>
      ) : (
        <ul className="mt-2 space-y-1 text-sm text-foreground">
          {rights.permissions.map((permission) => {
            const works = permissionWorks(permission);
            return (
              <li key={permission} className="flex flex-wrap items-center gap-2">
                <span className="min-w-0">{t(`perm_${permission}`)}</span>
                {!works && <span className={hint}>({t("perm_future")})</span>}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

export function AccountingHome() {
  const { t } = useAc();
  const load = useServerFn(loadAccountingHomeFn);
  const q = useAccountingQuery(["home"], () => load());
  return (
    <Shell t={t} title={t("title")} intro={t("intro")} home>
      <Loaded q={q} t={t}>
        {(data) => (
          <>
            <nav aria-label={t("title")} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {ACCOUNTING_SECTIONS.map((s) => <SectionCard key={s.key} sectionKey={s.key} rights={data.rights} t={t} />)}
            </nav>
            <p className="text-sm">
              <Link to="/admin/accounting/reports" className="text-primary underline-offset-2 hover:underline">{t("rep_title")}</Link>
              <span className={hint}> — {t("rep_home_note")}</span>
            </p>
            <Note>{t("home_note")}</Note>
            <div className="grid gap-3 lg:grid-cols-2">
              <YourAccess rights={data.rights} t={t} />
              <section className={card}>
                <dl className="grid grid-cols-2 gap-3">
                  <div className="min-w-0">
                    <dt className={hint}>{t("reporting_currency")}</dt>
                    <dd className="text-sm font-medium text-foreground">{data.reportingCurrency}</dd>
                  </div>
                  <div className="min-w-0">
                    <dt className={hint}>{t("time_zone")}</dt>
                    <dd className="break-words text-sm font-medium text-foreground">{data.timeZone}</dd>
                  </div>
                </dl>
              </section>
            </div>
          </>
        )}
      </Loaded>
    </Shell>
  );
}
