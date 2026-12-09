import { useCallback } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";

import { useI18n } from "@/lib/i18n";
import { settleQueued } from "./client";
import { getGenerationJob } from "./queue.functions";

/**
 * For a screen that starts a generation: when the server answers "queued", the
 * customer is told once that the request is saved, the stored job is followed,
 * and `again` — the very same call with the very same attempt id — returns its
 * real outcome. Repeating that call never generates anything a second time.
 */
export function useQueuedGeneration() {
  const read = useServerFn(getGenerationJob);
  const { t } = useI18n();
  return useCallback(
    <T,>(first: T, again: () => Promise<T>): Promise<T> =>
      settleQueued(first, read, {
        onWaiting: () => toast.message(t("gq_waiting"), { duration: 12_000 }),
        finish: (job) => {
          // The request was closed unsent; the repeated call reports what the product recorded for it.
          if (job.code === "queue_expired") toast.error(t("gq_expired"), { duration: 15_000 });
          return again();
        },
      }),
    [read, t],
  );
}
