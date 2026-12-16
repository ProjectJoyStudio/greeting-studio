// Live updates for customer support. A change of a support request (every message,
// status change and read mark updates its row) arrives as a small signal; the page
// then reloads what it shows from the server, so nothing is trusted from the signal
// itself and a missed signal is recovered by the next reload.
import { useEffect, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";

const FALLBACK_MS = 20_000;

/**
 * Calls onChange when a matching support request changes. The database decides who
 * may hear what (own requests for a customer, all for support staff).
 * - Nothing is subscribed while `enabled` is false.
 * - While the tab is hidden, signals are remembered and applied once when it is shown again.
 * - After a reconnect onChange runs once, because signals sent meanwhile are not replayed.
 * - If the live connection cannot be opened, onChange runs every 20 seconds while the tab is visible.
 * Returns whether the live connection is currently open.
 */
export function useSupportLive(filter: string | null, enabled: boolean, onChange: () => void): boolean {
  const [live, setLive] = useState(false);
  const handler = useRef(onChange);
  handler.current = onChange;

  useEffect(() => {
    if (!enabled) { setLive(false); return; }
    let connected = false;
    let everConnected = false;
    let missed = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const ring = () => {
      if (document.hidden) { missed = true; return; }
      if (timer) return; // several changes in a row become one reload
      timer = setTimeout(() => { timer = null; handler.current(); }, 400);
    };
    const onVisible = () => {
      if (!document.hidden && missed) { missed = false; ring(); }
    };
    const options = { schema: "public", table: "support_requests", ...(filter ? { filter } : {}) };
    const channel = supabase
      .channel(`support-${Math.random().toString(36).slice(2)}`)
      .on("postgres_changes", { event: "INSERT", ...options }, ring)
      .on("postgres_changes", { event: "UPDATE", ...options }, ring)
      .subscribe((status) => {
        connected = status === "SUBSCRIBED";
        setLive(connected);
        if (connected) {
          if (everConnected) ring();
          everConnected = true;
        }
      });
    const fallback = setInterval(() => { if (!connected && !document.hidden) handler.current(); }, FALLBACK_MS);
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      clearInterval(fallback);
      if (timer) clearTimeout(timer);
      void supabase.removeChannel(channel);
    };
  }, [filter, enabled]);

  return live;
}
