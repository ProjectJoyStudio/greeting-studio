import type { ReactNode } from "react";
import { useRouterState } from "@tanstack/react-router";
import { Header } from "./Header";
import { Footer } from "./Footer";
import { AnnouncementTicker } from "./AnnouncementTicker";
import { SiteDesignLayer } from "./SiteDesignLayer";

export function SiteLayout({ children }: { children: ReactNode }) {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const compactNavigation = pathname === "/video-greeting" || pathname === "/video-greeting-setup";
  return (
    <div className="flex min-h-screen flex-col">
      <Header compactNavigation={compactNavigation} />
      <AnnouncementTicker />
      <SiteDesignLayer />
      <main className="flex-1">{children}</main>
      <Footer compact={pathname === "/"} />
    </div>
  );
}