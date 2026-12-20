// The page frame of a person who holds accounting access but no administrative role (an assistant, an
// external accountant): Accounting only, nothing of the admin panel. Whether the person has access is
// decided on the server; everyone else gets the usual "no access" screen.
import type { ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Calculator, LogOut } from "lucide-react";

import { AdminGate } from "@/components/admin/AdminLayout";
import { LanguageSelector } from "@/components/site/LanguageSelector";
import { loadMyAccountingRightsFn } from "@/lib/accounting/accounting.functions";
import { inAccounting } from "@/lib/accounting/model";
import { useAdminRole } from "@/lib/admin/role";
import { useI18n } from "@/lib/i18n";

import { ACCOUNTING_KEY, useAc } from "./shared";

export function AccountingStaffShell({ children }: { children: ReactNode }) {
  const { t } = useAc();
  const { t: site } = useI18n();
  const { email, signOut } = useAdminRole();
  const load = useServerFn(loadMyAccountingRightsFn);
  const rights = useQuery({ queryKey: [...ACCOUNTING_KEY, "my-rights"], queryFn: () => load(), staleTime: 0, retry: false });
  if (rights.isPending) return <p className="p-8 text-center text-sm text-muted-foreground">{t("loading")}</p>;
  if (!rights.data || !inAccounting(rights.data)) return <AdminGate>{null}</AdminGate>;
  return (
    <div className="min-h-screen bg-gradient-to-b from-amber-50/60 via-background to-rose-50/40">
      <header className="flex flex-wrap items-center gap-3 border-b border-border/60 bg-card/80 px-4 py-3 backdrop-blur lg:px-8">
        <Link to="/admin/accounting" className="flex min-w-0 items-center gap-2 font-[Fraunces] text-lg font-semibold text-foreground">
          <Calculator className="h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
          <span className="truncate">{t("title")}</span>
        </Link>
        <div className="ml-auto flex flex-wrap items-center gap-3">
          <LanguageSelector />
          <span className="hidden text-xs text-muted-foreground sm:inline">{email ?? ""}</span>
          <button type="button" onClick={() => void signOut()} className="inline-flex items-center gap-1.5 rounded-md border border-border/60 bg-background px-2.5 py-1.5 text-xs text-foreground transition hover:bg-muted/50">
            <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{site("admin_logout")}</span>
          </button>
        </div>
      </header>
      <main className="min-w-0 px-4 py-6 lg:px-8 lg:py-8">{children}</main>
    </div>
  );
}
