import type { TickerState, TickerTranslationState } from "@/lib/announcement-ticker/model";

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

const TRANSLATION_TONE: Record<Exclude<TickerTranslationState, "not_needed">, string> = {
  not_translated: "border-border/60 bg-muted text-muted-foreground",
  in_progress: "border-sky-300/60 bg-sky-50 text-sky-900",
  ready: "border-emerald-300/60 bg-emerald-50 text-emerald-900",
  failed: "border-destructive/40 bg-destructive/5 text-destructive",
  outdated: "border-amber-300/60 bg-amber-50 text-amber-900",
};

/** State of the five translations of a message written in Russian; nothing for a message without a Russian text. */
export function TranslationBadge({ t, state }: { t: (key: string) => string; state: TickerTranslationState }) {
  if (state === "not_needed") return null;
  return <span className={`inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-[11px] font-medium ${TRANSLATION_TONE[state]}`}>{t(`tr_state_${state}`)}</span>;
}
