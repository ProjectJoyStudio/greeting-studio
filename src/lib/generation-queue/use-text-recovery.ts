import { useCallback, useEffect, useRef } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";

import { useI18n } from "@/lib/i18n";
import { watchGenerationJob } from "./client";
import { acknowledgeGeneratedText, getGenerationJob, getPendingGeneratedText } from "./queue.functions";

/**
 * Brings back a generated text that finished while the customer was away.
 *
 * Runs once per opened order, after the screen has loaded its saved text:
 *  • a request that is still waiting is followed, never started again;
 *  • a finished text goes into the editor only when the editor is empty;
 *  • text the customer already has is never replaced — the finished text is
 *    offered with one button instead, and the customer decides;
 *  • only the newest request of the order counts; each result is offered once.
 *
 * Returns `shown(jobId)`: call it when a result was delivered in the ordinary
 * way, so it is not offered again on the next visit.
 */
export function useGeneratedTextRecovery(options: {
  functionIds: string[];
  /** The order, draft or project the texts belong to. */
  subject: string | null | undefined;
  /** True once the screen holds the saved text of that order. */
  ready: boolean;
  current: () => string;
  apply: (text: string) => void;
}): (jobId: string | null | undefined) => void {
  const pending = useServerFn(getPendingGeneratedText);
  const acknowledge = useServerFn(acknowledgeGeneratedText);
  const read = useServerFn(getGenerationJob);
  const { t } = useI18n();
  const latest = useRef(options);
  latest.current = options;
  const checked = useRef<string | null>(null);
  const functions = options.functionIds.join(",");
  const { subject, ready } = options;

  const shown = useCallback(
    (jobId: string | null | undefined) => {
      if (jobId) void acknowledge({ data: { jobId } }).catch(() => undefined);
    },
    [acknowledge],
  );

  useEffect(() => {
    if (!ready || !subject || checked.current === subject) return;
    checked.current = subject;
    const stop = new AbortController();
    void (async () => {
      try {
        const ask = () => pending({ data: { functionIds: functions.split(","), subject } });
        let found = await ask();
        if (found.status === "waiting" && found.jobId) {
          toast.message(t("gq_waiting"), { duration: 12_000 });
          const ended = await watchGenerationJob(found.jobId, read, { signal: stop.signal });
          if (!ended || stop.signal.aborted) return;
          found = await ask();
        }
        if (stop.signal.aborted || found.status !== "ready" || !found.jobId || !found.text) return;
        const text = found.text;
        const now = latest.current.current().trim();
        shown(found.jobId);
        if (now === text.trim()) return;
        if (!now) {
          latest.current.apply(text);
          toast.success(t("gq_text_restored"));
          return;
        }
        // The customer's own words stay: the finished text is only offered.
        toast.message(t("gq_text_ready"), {
          duration: 60_000,
          action: { label: t("gq_text_use"), onClick: () => latest.current.apply(text) },
        });
      } catch {
        /* nothing is changed when the saved result cannot be read */
      }
    })();
    return () => stop.abort();
  }, [ready, subject, functions, pending, read, shown, t]);

  return shown;
}
