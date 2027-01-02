import { useEffect, useRef } from "react";
import { CAPTCHA_ACTION } from "@/lib/entitlements/protection";

interface TurnstileApi {
  render(target: HTMLElement, options: Record<string, unknown>): string;
  remove(widgetId: string): void;
}
declare global {
  interface Window { turnstile?: TurnstileApi }
}

const SCRIPT_URL = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
let loading: Promise<TurnstileApi> | null = null;

/** Loaded only when the robot check is switched on, so nothing external is requested otherwise. */
function loadTurnstile(): Promise<TurnstileApi> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  loading ??= new Promise<TurnstileApi>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = SCRIPT_URL;
    script.async = true;
    script.onload = () => (window.turnstile ? resolve(window.turnstile) : reject(new Error("captcha_unavailable")));
    script.onerror = () => { loading = null; script.remove(); reject(new Error("captcha_unavailable")); };
    document.head.appendChild(script);
  });
  return loading;
}

/**
 * Cloudflare Turnstile challenge for the first free card. A token is single-use:
 * the parent raises `round` after every claim request to get a fresh challenge.
 */
export function FirstFreeCaptcha({ siteKey, lang, round, label, onToken, onUnavailable }: {
  siteKey: string; lang: string; round: number; label: string;
  onToken: (token: string | null) => void; onUnavailable: () => void;
}) {
  const holder = useRef<HTMLDivElement>(null);
  const handlers = useRef({ onToken, onUnavailable });
  handlers.current = { onToken, onUnavailable };
  useEffect(() => {
    let cancelled = false;
    let widgetId: string | null = null;
    let api: TurnstileApi | null = null;
    handlers.current.onToken(null);
    loadTurnstile().then(turnstile => {
      if (cancelled || !holder.current) return;
      api = turnstile;
      widgetId = turnstile.render(holder.current, {
        sitekey: siteKey, action: CAPTCHA_ACTION, language: lang,
        callback: (token: string) => handlers.current.onToken(token),
        "expired-callback": () => handlers.current.onToken(null),
        "timeout-callback": () => handlers.current.onToken(null),
        "error-callback": () => { handlers.current.onToken(null); handlers.current.onUnavailable(); },
      });
    }).catch(() => { if (!cancelled) handlers.current.onUnavailable(); });
    return () => {
      cancelled = true;
      if (api && widgetId) { try { api.remove(widgetId); } catch { /* already removed */ } }
    };
  }, [siteKey, lang, round]);
  return (
    <div className="space-y-1">
      <p className="text-xs text-muted-foreground">{label}</p>
      <div ref={holder} className="min-h-[65px] max-w-full overflow-hidden" />
    </div>
  );
}
