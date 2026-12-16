import { useEffect, useRef, useState, type PointerEvent } from "react";
import { Link, useRouterState } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { LifeBuoy, X } from "lucide-react";

import { useAuth } from "@/lib/auth/AuthContext";
import { useI18n } from "@/lib/i18n";
import { useSupportLive } from "@/lib/support/live";
import { supportUnreadFn } from "@/lib/support/support.functions";
import { SUPPORT_KEYS, SupportCenter } from "./SupportCenter";

// Floating support button for the customer-facing site. The panel is an overlay, not a
// page: the customer's current page stays loaded underneath, so unsaved work is kept.
// Once opened, the panel stays mounted while hidden, so a half-written message survives
// closing the panel and moving between pages.
//
// The button can be dragged up and down along the edge and remembers its place, so it
// never has to cover a control of an editor; on phones it starts higher and smaller.

const POSITION_KEY = "pj_support_button_bottom";
const MIN_BOTTOM = 12;

/** Pages that belong to staff or to people viewing a shared book, not to the customer's own work. */
function hiddenOn(pathname: string): boolean {
  return pathname.startsWith("/admin") || pathname.startsWith("/memory-book/share") || pathname === "/dashboard/support";
}

const clampBottom = (value: number) => Math.min(Math.max(value, MIN_BOTTOM), Math.max(MIN_BOTTOM, window.innerHeight - 72));

export function SupportWidget() {
  const { t } = useI18n();
  const { isAuthenticated, status, user } = useAuth();
  const client = useQueryClient();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [embedded, setEmbedded] = useState(false);
  const [bottom, setBottom] = useState<number | null>(null);
  const drag = useRef<{ startY: number; startBottom: number; moved: boolean } | null>(null);
  const dragged = useRef(false);
  const hidden = hiddenOn(pathname) || embedded;

  useEffect(() => {
    // A site page shown inside the admin design preview is not a customer session.
    try { setEmbedded(window.parent !== window && window.parent.location.pathname.startsWith("/admin")); } catch { setEmbedded(false); }
    try {
      const saved = Number(window.localStorage.getItem(POSITION_KEY));
      if (Number.isFinite(saved) && saved > 0) setBottom(clampBottom(saved));
    } catch { /* storage unavailable */ }
  }, []);
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const loadUnread = useServerFn(supportUnreadFn);
  const unread = useQuery({
    queryKey: SUPPORT_KEYS.unread,
    queryFn: () => loadUnread(),
    enabled: isAuthenticated && !hidden,
    staleTime: 60_000,
    retry: false,
  });
  // While the panel is closed nothing is subscribed; the counter is refreshed when the
  // customer moves to another page or returns to the tab, at most once a minute.
  useEffect(() => {
    if (isAuthenticated && !hidden) void client.refetchQueries({ queryKey: SUPPORT_KEYS.unread, stale: true });
  }, [pathname, isAuthenticated, hidden, client]);
  // While the panel is closed and the customer has an unfinished request, one small signal per
  // change of an own request refreshes the counter, so a reply shows on the button at once.
  // Without an unfinished request nothing is subscribed; the open panel listens for itself.
  useSupportLive(
    user ? `user_id=eq.${user.id}` : null,
    isAuthenticated && user !== null && !hidden && !open && unread.data?.active === true,
    () => { void client.invalidateQueries({ queryKey: SUPPORT_KEYS.unread }); },
  );
  const count = isAuthenticated ? (unread.data?.unread ?? 0) : 0;

  const onPointerDown = (event: PointerEvent<HTMLButtonElement>) => {
    const current = bottom ?? window.innerHeight - event.currentTarget.getBoundingClientRect().bottom;
    drag.current = { startY: event.clientY, startBottom: current, moved: false };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const onPointerMove = (event: PointerEvent<HTMLButtonElement>) => {
    const state = drag.current;
    if (!state) return;
    const delta = event.clientY - state.startY;
    if (!state.moved && Math.abs(delta) < 8) return;
    state.moved = true;
    setBottom(clampBottom(state.startBottom - delta));
  };
  const onPointerUp = () => {
    const state = drag.current;
    drag.current = null;
    if (!state?.moved) return;
    dragged.current = true;
    try { if (bottom !== null) window.localStorage.setItem(POSITION_KEY, String(Math.round(bottom))); } catch { /* storage unavailable */ }
  };
  const onClick = () => {
    // The click that ends a drag only places the button.
    if (dragged.current) { dragged.current = false; return; }
    setMounted(true);
    setOpen((value) => !value);
  };

  if (hidden) return null;
  return (
    <>
      <section
        aria-label={t("support_title")}
        className={open
          ? "fixed inset-x-2 bottom-2 top-16 z-50 flex flex-col overflow-hidden rounded-2xl border border-border/70 bg-card shadow-warm sm:inset-auto sm:bottom-20 sm:right-4 sm:h-[min(38rem,calc(100dvh-7rem))] sm:w-[25rem]"
          : "hidden"}
      >
        <header className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 border-b border-border/60 px-4 py-3">
          <div className="min-w-0">
            <h2 className="truncate font-display text-base font-semibold text-foreground">{t("support_title")}</h2>
            <Link to="/dashboard/support" onClick={() => setOpen(false)} className={isAuthenticated ? "text-xs text-muted-foreground underline underline-offset-4 hover:text-foreground" : "hidden"}>
              <span>{t("support_full_page")}</span>
            </Link>
          </div>
          <button type="button" onClick={() => setOpen(false)} aria-label={t("support_close")} className="rounded-lg p-1.5 text-muted-foreground hover:bg-secondary hover:text-foreground">
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </header>
        <div className="flex min-h-0 flex-1 flex-col p-4">
          {isAuthenticated ? (
            mounted ? <SupportCenter active={open} /> : null
          ) : status === "loading" ? (
            <div className="h-20 animate-pulse rounded-2xl border border-border/60 bg-card/50" aria-busy="true" />
          ) : (
            <p className="rounded-2xl border border-border/60 bg-background/60 p-4 text-sm text-muted-foreground">
              <span>{t("support_signin")}</span>{" "}
              <Link to="/login" search={{ redirect: pathname }} className="font-medium text-foreground underline underline-offset-4">
                <span>{t("support_login")}</span>
              </Link>
            </p>
          )}
        </div>
      </section>

      <button
        type="button"
        onClick={onClick} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp}
        aria-label={t(open ? "support_close" : "support_open")} aria-expanded={open} title={t("support_move_hint")}
        className={`fixed right-3 z-40 grid h-11 w-11 touch-none place-items-center rounded-full bg-primary text-primary-foreground shadow-warm transition-colors hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:right-4 sm:h-12 sm:w-12 ${bottom === null ? "bottom-[calc(5.5rem+env(safe-area-inset-bottom,0px))] sm:bottom-4" : ""}`}
        {...(bottom === null ? {} : { style: { bottom: `${bottom}px` } })}
      >
        <LifeBuoy className="h-5 w-5" aria-hidden="true" />
        <span className={count > 0 ? "absolute -right-1 -top-1 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-destructive px-1 text-xs font-semibold text-destructive-foreground" : "hidden"}>
          {count > 99 ? "99+" : count}
        </span>
      </button>
    </>
  );
}
