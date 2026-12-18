// Shared pieces of the AI Content Marking Management pages (order 31). The generic admin
// building blocks (cards, tiles, pager, period filter) are the ones the Greeting Calendar
// administration already uses; only the frame, texts and state badges are this section's own.
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ArrowLeft } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import type { Lang } from "@/lib/i18n/types";
import { Badge, hint } from "@/components/admin/greeting-calendar/shared";
import { NO_MARK_ADMIN_RIGHTS, type MarkAdminRights, type MarkPatch, type MarkResult, type MarkSearch, type MarkState } from "@/lib/content-marking/admin-model";
import { loadMyMarkingAdminRights } from "@/lib/content-marking/admin.functions";
import { cm } from "./i18n";

export {
  Badge, F, Fields, Id, Loaded, Pager, RangeBar, Tile, card, chip, coded, field, fmt, hint, link, tiles, useBounds,
} from "@/components/admin/greeting-calendar/shared";

export type Tr = (key: string) => string;
export type PageProps = { search: MarkSearch; setSearch: (patch: MarkPatch) => void };

export function useMark(): { t: Tr; lang: Lang } {
  const { lang } = useI18n();
  const t = useCallback((key: string) => cm(lang as Lang, key), [lang]);
  return { t, lang: lang as Lang };
}

const backClass = "inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground";
export function Shell({ t, title, intro, back, actions, children }: {
  t: Tr; title: string; intro?: string | undefined; back?: ReactNode; actions?: ReactNode; children: ReactNode;
}) {
  return (
    <div className="mx-auto w-full max-w-6xl space-y-4">
      {back === undefined
        ? <Link to="/admin/content-marking" className={backClass}><ArrowLeft className="h-3.5 w-3.5" /> {t("title")}</Link>
        : back}
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3">
        <div className="min-w-0">
          <h1 className="font-[Fraunces] text-2xl font-semibold text-foreground">{title}</h1>
          {intro && <p className={`${hint} mt-1 max-w-3xl`}>{intro}</p>}
        </div>
        {actions}
      </div>
      {children}
    </div>
  );
}

export function useMarkQuery<T>(key: readonly unknown[], run: () => Promise<MarkResult<T>>, options: { refreshMs?: number } = {}) {
  return useQuery({
    queryKey: ["content-marking-admin", ...key],
    queryFn: run,
    staleTime: 15_000,
    // An automatic refresh runs only while the page is open and its tab is visible.
    ...(options.refreshMs ? { refetchInterval: options.refreshMs, refetchIntervalInBackground: false } : {}),
  });
}

/** The caller's rights, for showing controls only. Every action is authorized again on the server. */
export function useMarkRights(): MarkAdminRights | null {
  const load = useServerFn(loadMyMarkingAdminRights);
  const [rights, setRights] = useState<MarkAdminRights | null>(null);
  useEffect(() => {
    let active = true;
    void load().then((r) => { if (active) setRights(r); }).catch(() => { if (active) setRights(NO_MARK_ADMIN_RIGHTS); });
    return () => { active = false; };
  }, [load]);
  return rights;
}

const stateTone = (state: MarkState) => (state === "configured" ? "good" : state === "unverified" ? "warn" : state === "unavailable" ? "bad" : "muted");
export const StateBadge = ({ state, t }: { state: MarkState; t: Tr }) => <Badge tone={stateTone(state)}>{t(`state_${state}`)}</Badge>;

export const heading = "text-sm font-semibold text-foreground";
export const primaryButton = "h-9 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground disabled:opacity-40";
export const plainButton = "rounded-md border border-border/60 bg-background px-3 py-1.5 text-xs text-foreground disabled:opacity-40";
export const th = "px-2 py-1.5 text-left text-[11px] font-medium text-muted-foreground";
export const td = "px-2 py-1.5 text-sm text-foreground tabular-nums";

/** A compact table that scrolls sideways on a narrow screen instead of squeezing its columns. */
export function Table({ head, children }: { head: string[]; children: ReactNode }) {
  return (
    <div className="overflow-x-auto rounded-2xl border border-border/60 bg-card/90">
      <table className="w-full min-w-[36rem] border-collapse">
        <thead><tr className="border-b border-border/60">{head.map((h) => <th key={h} scope="col" className={th}>{h}</th>)}</tr></thead>
        <tbody className="divide-y divide-border/40">{children}</tbody>
      </table>
    </div>
  );
}

export const money = (amount: number | null | undefined, currency: string | null | undefined, lang: Lang): string => {
  if (amount === null || amount === undefined) return "—";
  const value = new Intl.NumberFormat(lang, { minimumFractionDigits: 2, maximumFractionDigits: 4 }).format(amount);
  return currency ? `${value} ${currency}` : value;
};
export const duration = (ms: number | null | undefined, t: Tr): string =>
  ms === null || ms === undefined ? t("na") : ms < 1000 ? `${ms} ${t("ms")}` : `${(ms / 1000).toFixed(1)} ${t("sec")}`;
