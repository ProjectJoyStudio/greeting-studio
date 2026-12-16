import { useEffect, useState } from "react";
import { Link, useRouterState } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { LifeBuoy, X } from "lucide-react";

import { useAuth } from "@/lib/auth/AuthContext";
import { useI18n } from "@/lib/i18n";
import { supportUnreadFn } from "@/lib/support/support.functions";
import { SUPPORT_KEYS, SupportCenter } from "./SupportCenter";

// Floating support button for the customer-facing site. The panel is an overlay, not a
// page: the customer's current page stays loaded underneath, so unsaved work is kept.
// Once opened, the panel stays mounted while hidden, so a half-written message survives
// closing the panel and moving between pages.

/** Pages that belong to staff or to people viewing a shared book, not to the customer's own work. */
function hiddenOn(pathname: string): boolean {
  return pathname.startsWith("/admin") || pathname.startsWith("/memory-book/share") || pathname === "/dashboard/support";
}

export function SupportWidget() {
  const { t } = useI18n();
  const { isAuthenticated, status } = useAuth();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [embedded, setEmbedded] = useState(false);
  const hidden = hiddenOn(pathname) || embedded;

  useEffect(() => {
    // A site page shown inside the admin design preview is not a customer session.
    try { setEmbedded(window.parent !== window && window.parent.location.pathname.startsWith("/admin")); } catch { setEmbedded(false); }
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
  const count = isAuthenticated ? (unread.data?.unread ?? 0) : 0;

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
            mounted ? <SupportCenter /> : null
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
        onClick={() => { setMounted(true); setOpen((value) => !value); }}
        aria-label={t(open ? "support_close" : "support_open")} aria-expanded={open}
        className="fixed right-4 z-40 grid h-12 w-12 place-items-center rounded-full bg-primary text-primary-foreground shadow-warm transition hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        style={{ bottom: "calc(1rem + env(safe-area-inset-bottom, 0px))" }}
      >
        <LifeBuoy className="h-5 w-5" aria-hidden="true" />
        <span className={count > 0 ? "absolute -right-1 -top-1 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-destructive px-1 text-xs font-semibold text-destructive-foreground" : "hidden"}>
          {count > 99 ? "99+" : count}
        </span>
      </button>
    </>
  );
}
