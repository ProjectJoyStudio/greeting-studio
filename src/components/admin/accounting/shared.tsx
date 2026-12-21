// Shared pieces of the "Accounting" admin pages (Order 35). The generic building blocks are the ones
// other admin sections already use; only the frame, the texts and the query helpers are this section's own.
import { useCallback, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft } from "lucide-react";

import { hint } from "@/components/admin/greeting-calendar/shared";
import type { Tr } from "@/components/admin/charity/shared";
import type { AccountingRead } from "@/lib/accounting/model";
import { useI18n } from "@/lib/i18n";
import type { Lang } from "@/lib/i18n/types";

import { ControlIndicator } from "./control-indicator";
import { ac } from "./i18n";

export { Badge, Loaded, card, chip, hint } from "@/components/admin/greeting-calendar/shared";
export {
  Field, IDLE, Note, StatusLine, area, dangerButton, heading, plainButton, primaryButton, wide, type Status, type Tr,
} from "@/components/admin/charity/shared";

export function useAc(): { t: Tr; lang: Lang } {
  const { lang } = useI18n();
  const t = useCallback((key: string) => ac(lang as Lang, key), [lang]);
  return { t, lang: lang as Lang };
}

const backClass = "inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground";
export function Shell({ t, title, intro, home, children }: { t: Tr; title: string; intro: string; home?: boolean; children: ReactNode }) {
  return (
    <div className="mx-auto w-full max-w-6xl space-y-4">
      {!home && <Link to="/admin/accounting" className={backClass}><ArrowLeft className="h-3.5 w-3.5" /> {t("title")}</Link>}
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3">
        <div className="min-w-0">
          <h1 className="font-[Fraunces] text-2xl font-semibold text-foreground">{title}</h1>
          <p className={`${hint} mt-1 max-w-3xl`}>{intro}</p>
        </div>
        <ControlIndicator t={t} />
      </div>
      {children}
    </div>
  );
}

export const ACCOUNTING_KEY = ["accounting"] as const;
/** One read of the section. Nothing is kept between visits, so a revoked right shows on the next read. */
export function useAccountingQuery<T>(key: readonly unknown[], run: () => Promise<AccountingRead<T>>, enabled = true) {
  return useQuery({ queryKey: [...ACCOUNTING_KEY, ...key], queryFn: run, staleTime: 0, retry: false, enabled });
}
export function useRefreshAccounting() {
  const client = useQueryClient();
  return useCallback(() => client.invalidateQueries({ queryKey: ACCOUNTING_KEY }), [client]);
}
