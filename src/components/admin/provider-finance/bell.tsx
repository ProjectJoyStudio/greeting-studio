// The provider finance indicator of the admin header (order 33.2). Shown only to administrators
// who may view provider finance (the server answers nobody else), on every admin page. Red while
// a low-balance or quota warning is open, amber while only data warnings are open (unknown,
// outdated, incomplete, failed update), green only when no warning is open. Opening the page or
// reading a notification never changes its colour: only the recorded warnings do.
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Landmark } from "lucide-react";
import { loadProviderFinanceBellFn } from "@/lib/provider-finance/admin.functions";
import { FINANCE_QUERY_KEY, usePf } from "./shared";

export function FinanceBell({ enabled }: { enabled: boolean }) {
  const { t } = usePf();
  const load = useServerFn(loadProviderFinanceBellFn);
  const { data } = useQuery({
    // Under the section's key, so every recorded change in the section refreshes the indicator.
    queryKey: [...FINANCE_QUERY_KEY, "bell"],
    queryFn: () => load(),
    enabled,
    staleTime: 60_000,
    // Looked at again every five minutes, only while an admin page is open and visible.
    refetchInterval: 5 * 60_000,
    refetchIntervalInBackground: false,
    retry: false,
  });
  if (!enabled || !data?.ok) return null;
  const { funds, other, accounts } = data.data;
  if (accounts === 0 && funds === 0 && other === 0) return null;
  const state = funds > 0 ? "funds" : other > 0 ? "other" : "ok";
  const open = funds > 0 ? funds : other;
  const label = state === "ok" ? t("bell_ok") : `${t(`bell_${state}`)}: ${open}`;
  const tone = state === "funds" ? "text-red-600 hover:text-red-700" : state === "other" ? "text-amber-600 hover:text-amber-700" : "text-emerald-600 hover:text-emerald-700";
  const dot = state === "funds" ? "bg-red-600" : state === "other" ? "bg-amber-500" : "bg-emerald-500";
  return (
    <Link to="/admin/provider-finance/warnings" className={`relative ${tone}`} aria-label={label} title={label}>
      <Landmark className="h-5 w-5" />
      {state === "ok"
        ? <span className={`absolute -right-1 -top-1 h-2.5 w-2.5 rounded-full ${dot}`} />
        : <span className={`absolute -right-1.5 -top-1.5 min-w-4 rounded-full ${dot} px-1 text-center text-[10px] font-semibold leading-4 text-white`}>{open}</span>}
    </Link>
  );
}
