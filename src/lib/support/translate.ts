// Browser side of support translation. The conversation is shown first; this hook then
// asks the server to translate what is still waiting and puts the finished texts in
// place, so nothing waits for the translation service and nothing is reloaded.
import { useEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import type { SupportLang, SupportTranslation } from "./model";
import { translateSupportFn } from "./translation.functions";

type Item = { id: string; translation?: SupportTranslation | undefined };
export type TranslateTarget = { kind: "message" | "chat" | "note"; scopeId: string; as: "customer" | "staff"; lang?: SupportLang };

/**
 * Returns `apply(item)`: the item with the newest known translation. One request at a
 * time; the same waiting set is never asked for twice, and after a temporary failure it
 * is asked again at most twice, at the time the server suggests.
 */
export function useSupportTranslations(target: TranslateTarget, items: Item[]) {
  const run = useServerFn(translateSupportFn);
  const [extra, setExtra] = useState<Record<string, SupportTranslation | null>>({});
  const [tick, setTick] = useState(0);
  const asked = useRef("");
  const busy = useRef(false);
  const retries = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const due = items
    .filter((item) => item.translation && item.translation.state !== "done" && item.translation.due && !(item.id in extra))
    .map((item) => item.id).sort().join(",");
  const { kind, scopeId, as, lang } = target;

  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  useEffect(() => {
    if (!due || busy.current || asked.current === due) return;
    asked.current = due;
    busy.current = true;
    void run({ data: { kind, scopeId, as, ...(lang ? { lang } : {}) } })
      .then((result) => {
        if (!result.ok) return;
        if (result.done.length) {
          setExtra((prev) => {
            const next = { ...prev };
            for (const item of result.done) next[item.id] = item.text === null ? null : { state: "done", text: item.text, from: null };
            return next;
          });
        } else if (result.retryIn && retries.current < 2) {
          retries.current += 1;
          timer.current = setTimeout(() => { asked.current = ""; setTick((n) => n + 1); }, result.retryIn * 1000);
        }
      })
      .catch(() => { /* the original stays visible */ })
      .finally(() => { busy.current = false; setTick((n) => n + 1); });
  }, [due, tick, run, kind, scopeId, as, lang]);

  const apply = <T extends Item>(item: T): T => {
    if (!(item.id in extra)) return item;
    const { translation: _stored, ...rest } = item;
    const next = extra[item.id];
    return (next ? { ...rest, translation: next } : rest) as T;
  };
  return apply;
}
