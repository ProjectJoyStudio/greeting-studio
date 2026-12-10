import type { TickerState } from "@/lib/announcement-ticker/model";

const TONE: Record<TickerState, string> = {
  draft: "border-border/60 bg-muted text-muted-foreground",
  scheduled: "border-sky-300/60 bg-sky-50 text-sky-900",
  published: "border-emerald-300/60 bg-emerald-50 text-emerald-900",
  unpublished: "border-amber-300/60 bg-amber-50 text-amber-900",
  finished: "border-border/60 bg-secondary text-secondary-foreground",
};

export function StateBadge({ t, state }: { t: (key: string) => string; state: TickerState }) {
  return <span className={`inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-[11px] font-medium ${TONE[state]}`}>{t(`state_${state}`)}</span>;
}
