// The Financial Control indicator shown on every Accounting page (Order 35.6). The server answers only a
// person who may view Financial Control, and counts only warnings from sections that person may open; for
// anyone else nothing is rendered. Its colour comes from recorded warnings and checks only: opening a page
// or marking a warning as seen never changes it, and without a completed check it is never green.
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ShieldCheck } from "lucide-react";

import { controlStatus, type ControlLevel } from "@/lib/accounting/control";
import { loadControlFn } from "@/lib/accounting/control.functions";
import type { Tr } from "@/components/admin/charity/shared";

export const LEVEL_TONE: Record<ControlLevel, { text: string; dot: string }> = {
  red: { text: "text-red-700", dot: "bg-red-600" },
  yellow: { text: "text-amber-700", dot: "bg-amber-500" },
  green: { text: "text-emerald-700", dot: "bg-emerald-500" },
  unknown: { text: "text-muted-foreground", dot: "bg-slate-400" },
  off: { text: "text-muted-foreground", dot: "bg-slate-300" },
};

export function ControlIndicator({ t }: { t: Tr }) {
  const load = useServerFn(loadControlFn);
  const { data } = useQuery({
    // Under the section's key, so every recorded change in Accounting refreshes it.
    queryKey: ["accounting", "control", "indicator"],
    queryFn: () => load({ data: { view: "summary", level: null, rule: null, page: 1 } }),
    staleTime: 60_000, refetchInterval: 5 * 60_000, refetchIntervalInBackground: false, retry: false,
  });
  if (!data?.ok) return null;
  const status = controlStatus(data.data);
  const open = data.data.red + data.data.yellow;
  const tone = LEVEL_TONE[status.level];
  const label = `${t("fc_title")}: ${t(`fc_status_${status.level}`)}${open > 0 ? ` (${open})` : ""}`;
  return (
    <Link to="/admin/accounting/control" aria-label={label} title={label}
      className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border border-border/60 bg-background px-2.5 py-1 text-xs ${tone.text}`}>
      <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
      <span className={`h-2 w-2 rounded-full ${tone.dot}`} aria-hidden="true" />
      <span>{open > 0 ? open : t(`fc_status_${status.level}_short`)}</span>
    </Link>
  );
}
