import { useEffect, useState, type ReactNode } from "react";
import { Link, useRouterState } from "@tanstack/react-router";
import {
  LayoutDashboard,
  Coins,
  Users,
  BookOpen,
  Bell,
  Settings,
  Home,
  LogOut,
  ImageOff,
  Film,
  Clapperboard,
  Trash2,
  ShieldCheck,
  Menu,
  FlaskConical,
  Mic2,
  Music2,
  Sparkles,
  Gift,
  X,
  Cpu,
  Activity,
  MessageSquareText,
  CalendarClock,
  LifeBuoy,
  BadgeCheck,
  Landmark,
  HeartHandshake,
  Calculator,
} from "lucide-react";
import { useServerFn } from "@tanstack/react-start";
import { loadMyGeneratorRights } from "@/lib/admin/generators/generators.functions";
import { gp } from "@/components/admin/platform-settings/generators-pool-i18n";
import { gi } from "@/components/admin/generator-incidents/i18n";
import { at } from "@/components/admin/announcement-ticker/i18n";
import { loadMyTickerRights } from "@/lib/announcement-ticker/ticker.functions";
import { sd } from "@/components/admin/site-design/i18n";
import { loadMySiteDesignRights } from "@/lib/site-design/site-design.functions";
import { gc } from "@/components/admin/gift-cards/i18n";
import { loadMyGiftDesignRights } from "@/lib/gift-cards/gift-cards.functions";
import { gcal } from "@/components/admin/greeting-calendar/i18n";
import { loadMyCalendarAdminRights } from "@/lib/greeting-calendar/admin.functions";
import { cs } from "@/components/admin/customer-support/i18n";
import { cm } from "@/components/admin/content-marking/i18n";
import { loadMyMarkingAdminRights } from "@/lib/content-marking/admin.functions";
import { MarkWarningBell } from "@/components/admin/content-marking/bell";
import { FinanceBell } from "@/components/admin/provider-finance/bell";
import { pf } from "@/components/admin/provider-finance/i18n";
import { ch } from "@/components/admin/charity/i18n";
import { ac } from "@/components/admin/accounting/i18n";
import { loadMyAccountingRightsFn } from "@/lib/accounting/accounting.functions";
import { inAccounting } from "@/lib/accounting/model";
import { loadMyProviderFinanceRights } from "@/lib/provider-finance/admin.functions";
import { useSupportDesk } from "@/lib/support/desk";
import { deskAttention } from "@/lib/support/operators-model";
import type { Lang } from "@/lib/i18n/types";

import { useI18n } from "@/lib/i18n";
import { sw } from "@/lib/showcase/i18n";
import { useAdminRole } from "@/lib/admin/role";
import { accessForPath, mayOpen } from "@/lib/admin/sections";
import { useStaffAccess } from "@/lib/admin/useStaffAccess";
import { LanguageSelector } from "@/components/site/LanguageSelector";

interface NavItem {
  to: string;
  key: string;
  icon: typeof LayoutDashboard;
}

const NAV: NavItem[] = [
  { to: "/admin", key: "admin_nav_overview", icon: LayoutDashboard },
  { to: "/admin/homepage-hero", key: "admin_nav_hero_showcase", icon: Home },
  { to: "/admin/studio-promos", key: "spw_admin_title", icon: Clapperboard },
  { to: "/admin/pricing", key: "pp_title", icon: Coins },
  { to: "/admin/users", key: "admin_nav_users", icon: Users },
  { to: "/admin/catalog", key: "admin_nav_catalog", icon: BookOpen },
  { to: "/admin/memory-book", key: "mb_admin_title", icon: BookOpen },
  { to: "/admin/user-drafts", key: "ud_title", icon: ImageOff },
  { to: "/admin/user-live-cards", key: "admin_nav_user_live_cards", icon: Film },
  { to: "/admin/user-video-greetings", key: "admin_nav_user_video_greetings", icon: Clapperboard },
  { to: "/admin/deleted-cards", key: "dc_title", icon: Trash2 },
  { to: "/admin/deleted-live-cards", key: "dlc_title", icon: Trash2 },
  { to: "/admin/deleted-video-drafts", key: "pvo_admin_title", icon: Trash2 },
  { to: "/admin/activity-log", key: "al_title", icon: ShieldCheck },
  { to: "/admin/dev-credits", key: "admin_nav_dev_credits", icon: FlaskConical },
  { to: "/admin/your-credits", key: "admin_nav_your_credits", icon: Coins },
  { to: "/admin/voice-settings", key: "admin_nav_voice_settings", icon: Mic2 },
  { to: "/admin/music", key: "mus_admin_title", icon: Music2 },
  { to: "/admin/notifications", key: "admin_nav_notifications", icon: Bell },
  { to: "/admin/platform-settings", key: "admin_nav_platform", icon: Settings },
];

export function AdminGate({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const { isAdmin, loading, role, email, error, refreshRole } = useAdminRole();
  if (isAdmin) return <>{children}</>;
  const message = loading
    ? t("admin_gate_loading")
    : error
      ? error
      : email
        ? t("admin_gate_denied")
        : t("admin_gate_signed_out");
  return (
    <div className="flex min-h-screen items-center justify-center bg-gradient-to-b from-amber-50/60 via-background to-rose-50/40 px-4">
      <div className="w-full max-w-md rounded-2xl border border-border/60 bg-card/90 p-8 shadow-lg backdrop-blur">
        <h1 className="font-[Fraunces] text-2xl font-semibold text-foreground">
          {t("admin_enable_gate_title")}
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">{t("admin_enable_gate_body")}</p>
        <div className="mt-6 rounded-lg border border-border/60 bg-background px-4 py-3 text-sm">
          {email && <div className="font-medium text-foreground">{email}</div>}
          {role && <div className="mt-1 text-xs text-muted-foreground">{t(`admin_role_${role}`)}</div>}
          <p className="mt-2 text-muted-foreground">{message}</p>
        </div>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          {email ? (
            <button
              type="button"
              onClick={() => void refreshRole()}
              className="rounded-md border border-border/60 bg-background px-3 py-2 text-xs text-foreground transition hover:bg-muted/50"
            >
              {t("admin_refresh_permissions")}
            </button>
          ) : (
            <Link
              to="/login"
              className="rounded-md bg-primary px-3 py-2 text-xs font-medium text-primary-foreground transition hover:opacity-90"
            >
              {t("admin_sign_in")}
            </Link>
          )}
          <Link to="/" className="rounded-md border border-border/60 bg-background px-3 py-2 text-xs text-muted-foreground transition hover:bg-muted/50 hover:text-foreground">
            {t("admin_return_home")}
          </Link>
        </div>
      </div>
    </div>
  );
}

export function AdminLayout({ children }: { children: ReactNode }) {
  const { t, lang } = useI18n();
  const { role, email, signOut } = useAdminRole();
  const [mobileOpen, setMobileOpen] = useState(false);
  // Each entry is shown only to those who may open its address: Admins and the Super Admin as
  // before, an Editor only with the individual grant. The server and the database decide again.
  const { access: staffAccess } = useStaffAccess();
  const mayShow = (to: string) =>
    role === "super_admin" || role === "admin"
      ? mayOpen({ role, sections: [], permissions: [] }, accessForPath(to))
      : mayOpen(staffAccess, accessForPath(to));
  // Staff holding individual generator permissions get a direct entry to the
  // generator controls. It is a convenience only: the server authorizes.
  const myGeneratorRights = useServerFn(loadMyGeneratorRights);
  const [generatorEntry, setGeneratorEntry] = useState(false);
  useEffect(() => {
    if (role !== "editor" && role !== "admin") { setGeneratorEntry(false); return; }
    let active = true;
    void myGeneratorRights()
      .then((rights) => { if (active) setGeneratorEntry(rights.permissions.length > 0); })
      .catch(() => { if (active) setGeneratorEntry(false); });
    return () => { active = false; };
  }, [role, myGeneratorRights]);
  // The ticker entry is shown only to those the server lets in (Super Admin
  // or the one ticker permission); the page and its actions check again.
  const myTickerRights = useServerFn(loadMyTickerRights);
  const [tickerEntry, setTickerEntry] = useState(false);
  useEffect(() => {
    if (role !== "editor" && role !== "admin" && role !== "super_admin") { setTickerEntry(false); return; }
    let active = true;
    void myTickerRights()
      .then((rights) => { if (active) setTickerEntry(rights.allowed); })
      .catch(() => { if (active) setTickerEntry(false); });
    return () => { active = false; };
  }, [role, myTickerRights]);
  // The same rule for the Website Design Studio and its one permission.
  const mySiteDesignRights = useServerFn(loadMySiteDesignRights);
  const [siteDesignEntry, setSiteDesignEntry] = useState(false);
  useEffect(() => {
    if (role !== "editor" && role !== "admin" && role !== "super_admin") { setSiteDesignEntry(false); return; }
    let active = true;
    void mySiteDesignRights()
      .then((rights) => { if (active) setSiteDesignEntry(rights.allowed); })
      .catch(() => { if (active) setSiteDesignEntry(false); });
    return () => { active = false; };
  }, [role, mySiteDesignRights]);
  // The same rule for the gift card design library and its one permission.
  const myGiftDesignRights = useServerFn(loadMyGiftDesignRights);
  const [giftDesignEntry, setGiftDesignEntry] = useState(false);
  useEffect(() => {
    if (role !== "editor" && role !== "admin" && role !== "super_admin") { setGiftDesignEntry(false); return; }
    let active = true;
    void myGiftDesignRights()
      .then((rights) => { if (active) setGiftDesignEntry(rights.allowed); })
      .catch(() => { if (active) setGiftDesignEntry(false); });
    return () => { active = false; };
  }, [role, myGiftDesignRights]);
  // The same rule for the Greeting Calendar administration (Admins, or the one permission).
  const myCalendarRights = useServerFn(loadMyCalendarAdminRights);
  const [calendarEntry, setCalendarEntry] = useState(false);
  useEffect(() => {
    if (role !== "editor" && role !== "admin" && role !== "super_admin") { setCalendarEntry(false); return; }
    let active = true;
    void myCalendarRights()
      .then((rights) => { if (active) setCalendarEntry(rights.allowed); })
      .catch(() => { if (active) setCalendarEntry(false); });
    return () => { active = false; };
  }, [role, myCalendarRights]);
  // The same rule for AI Content Marking Management (Admins, or the one viewing permission).
  const myMarkingRights = useServerFn(loadMyMarkingAdminRights);
  const [markingEntry, setMarkingEntry] = useState(false);
  // Marking expense warnings are financial data: shown to Admins and the Super Admin only.
  const [markingManage, setMarkingManage] = useState(false);
  useEffect(() => {
    if (role !== "editor" && role !== "admin" && role !== "super_admin") { setMarkingEntry(false); setMarkingManage(false); return; }
    let active = true;
    void myMarkingRights()
      .then((rights) => { if (active) { setMarkingEntry(rights.view); setMarkingManage(rights.manage); } })
      .catch(() => { if (active) { setMarkingEntry(false); setMarkingManage(false); } });
    return () => { active = false; };
  }, [role, myMarkingRights]);
  // Provider Finance Management: the Super Admin, or an Admin holding the individual permission.
  const myFinanceRights = useServerFn(loadMyProviderFinanceRights);
  const [financeEntry, setFinanceEntry] = useState(false);
  useEffect(() => {
    if (role !== "admin" && role !== "super_admin") { setFinanceEntry(false); return; }
    let active = true;
    void myFinanceRights()
      .then((rights) => { if (active) setFinanceEntry(rights.view); })
      .catch(() => { if (active) setFinanceEntry(false); });
    return () => { active = false; };
  }, [role, myFinanceRights]);
  // Accounting: the Super Admin always; anyone else only with an individual grant, whatever their role.
  const myAccountingRights = useServerFn(loadMyAccountingRightsFn);
  const [accountingEntry, setAccountingEntry] = useState(false);
  useEffect(() => {
    if (role === "super_admin") { setAccountingEntry(true); return; }
    if (!role) { setAccountingEntry(false); return; }
    let active = true;
    void myAccountingRights()
      .then((rights) => { if (active) setAccountingEntry(inAccounting(rights)); })
      .catch(() => { if (active) setAccountingEntry(false); });
    return () => { active = false; };
  }, [role, myAccountingRights]);
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  // Customer Support: administrators and operators with individual permissions, decided on
  // the server. The same light request brings the personal counters for the menu indicator.
  const supportDesk = useSupportDesk(pathname.startsWith("/admin/customer-support"), Boolean(role)).data;
  const supportEntry = Boolean(supportDesk?.staff);
  const supportAttention = deskAttention(supportDesk);

  useEffect(() => {
    setMobileOpen(false);
  }, [pathname]);

  return (
    <div className="flex min-h-screen bg-gradient-to-b from-amber-50/40 via-background to-background">
      {/* Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 w-64 shrink-0 border-r border-border/60 bg-card/95 backdrop-blur transition-transform lg:static lg:translate-x-0 ${
          mobileOpen ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        <div className="flex h-16 items-center justify-between border-b border-border/60 px-5">
          <Link to="/admin" className="font-[Fraunces] text-lg font-semibold text-foreground">
            {t("admin_title")}
          </Link>
          <button
            type="button"
            onClick={() => setMobileOpen(false)}
            className="lg:hidden text-muted-foreground hover:text-foreground"
            aria-label={t("menu_close")}
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <nav className="flex flex-col gap-0.5 p-3 text-sm">
          {role === "super_admin" && (
            <Link to="/admin/reward-candidates" className={`flex items-center gap-2.5 rounded-lg px-3 py-2 transition ${pathname.startsWith("/admin/reward-candidates") ? "bg-primary/10 text-primary" : "text-muted-foreground hover:bg-muted/50 hover:text-foreground"}`}>
              <Gift className="h-4 w-4" /><span>{t("admin_rewards_title")}</span>
            </Link>
          )}
          {role === "super_admin" && (
            <Link to="/admin/showcase-works" className={`flex items-center gap-2.5 rounded-lg px-3 py-2 transition ${pathname.startsWith("/admin/showcase-works") ? "bg-primary/10 text-primary" : "text-muted-foreground hover:bg-muted/50 hover:text-foreground"}`}>
              <Film className="h-4 w-4" /><span>{sw(lang, "title")}</span>
            </Link>
          )}
          {NAV.filter(({ to }) => mayShow(to)).map(({ to, key, icon: Icon }) => {
            const active = to === "/admin" ? pathname === "/admin" : pathname.startsWith(to);
            return (
              <Link
                key={to}
                to={to}
                className={`flex items-center gap-2.5 rounded-lg px-3 py-2 transition ${
                  active
                    ? "bg-primary/10 text-primary"
                    : "text-muted-foreground hover:bg-muted/50 hover:text-foreground"
                }`}
              >
                <Icon className="h-4 w-4" />
                <span>{t(key)}</span>
              </Link>
            );
          })}
{mayShow("/admin/generator-incidents") && (
            <Link
              to="/admin/generator-incidents"
              className={`flex items-center gap-2.5 rounded-lg px-3 py-2 transition ${
                pathname.startsWith("/admin/generator-incidents")
                  ? "bg-primary/10 text-primary"
                  : "text-muted-foreground hover:bg-muted/50 hover:text-foreground"
              }`}
            >
              <Activity className="h-4 w-4" />
              <span>{gi(lang as Lang, "title")}</span>
            </Link>
          )}
          {tickerEntry && (
            <Link
              to="/admin/announcement-ticker"
              className={`flex items-center gap-2.5 rounded-lg px-3 py-2 transition ${
                pathname.startsWith("/admin/announcement-ticker")
                  ? "bg-primary/10 text-primary"
                  : "text-muted-foreground hover:bg-muted/50 hover:text-foreground"
              }`}
            >
              <MessageSquareText className="h-4 w-4" />
              <span>{at(lang as Lang, "title")}</span>
            </Link>
          )}
          {siteDesignEntry && (
            <Link
              to="/admin/site-design"
              className={`flex items-center gap-2.5 rounded-lg px-3 py-2 transition ${
                pathname.startsWith("/admin/site-design")
                  ? "bg-primary/10 text-primary"
                  : "text-muted-foreground hover:bg-muted/50 hover:text-foreground"
              }`}
            >
              <Sparkles className="h-4 w-4" />
              <span>{sd(lang as Lang, "title")}</span>
            </Link>
          )}
          {giftDesignEntry && (
            <Link
              to="/admin/gift-cards"
              className={`flex items-center gap-2.5 rounded-lg px-3 py-2 transition ${
                pathname.startsWith("/admin/gift-cards")
                  ? "bg-primary/10 text-primary"
                  : "text-muted-foreground hover:bg-muted/50 hover:text-foreground"
              }`}
            >
              <Gift className="h-4 w-4" />
              <span>{gc(lang as Lang, "title")}</span>
            </Link>
          )}
          {calendarEntry && (
            <Link
              to="/admin/greeting-calendar"
              className={`flex items-center gap-2.5 rounded-lg px-3 py-2 transition ${
                pathname.startsWith("/admin/greeting-calendar")
                  ? "bg-primary/10 text-primary"
                  : "text-muted-foreground hover:bg-muted/50 hover:text-foreground"
              }`}
            >
              <CalendarClock className="h-4 w-4" />
              <span>{gcal(lang as Lang, "title")}</span>
            </Link>
          )}
          {markingEntry && (
            <Link
              to="/admin/content-marking"
              className={`flex items-center gap-2.5 rounded-lg px-3 py-2 transition ${
                pathname.startsWith("/admin/content-marking")
                  ? "bg-primary/10 text-primary"
                  : "text-muted-foreground hover:bg-muted/50 hover:text-foreground"
              }`}
            >
              <BadgeCheck className="h-4 w-4 shrink-0" />
              <span>{cm(lang as Lang, "title")}</span>
            </Link>
          )}
          {financeEntry && (
            <Link
              to="/admin/provider-finance"
              className={`flex items-center gap-2.5 rounded-lg px-3 py-2 transition ${
                pathname.startsWith("/admin/provider-finance")
                  ? "bg-primary/10 text-primary"
                  : "text-muted-foreground hover:bg-muted/50 hover:text-foreground"
              }`}
            >
              <Landmark className="h-4 w-4 shrink-0" />
              <span>{pf(lang as Lang, "title")}</span>
            </Link>
          )}
          {accountingEntry && (
            <Link
              to="/admin/accounting"
              className={`flex items-center gap-2.5 rounded-lg px-3 py-2 transition ${
                pathname.startsWith("/admin/accounting")
                  ? "bg-primary/10 text-primary"
                  : "text-muted-foreground hover:bg-muted/50 hover:text-foreground"
              }`}
            >
              <Calculator className="h-4 w-4 shrink-0" />
              <span>{ac(lang as Lang, "title")}</span>
            </Link>
          )}
          {/* JOY Charity Donation Box: Admins and the Super Admin. The entry is a convenience; the server authorizes every page. */}
          {(role === "admin" || role === "super_admin") && (
            <Link
              to="/admin/charity"
              className={`flex items-center gap-2.5 rounded-lg px-3 py-2 transition ${
                pathname.startsWith("/admin/charity")
                  ? "bg-primary/10 text-primary"
                  : "text-muted-foreground hover:bg-muted/50 hover:text-foreground"
              }`}
            >
              <HeartHandshake className="h-4 w-4 shrink-0" />
              <span>{ch(lang as Lang, "title")}</span>
            </Link>
          )}
          {supportEntry && (
            <Link
              to="/admin/customer-support"
              className={`flex items-center gap-2.5 rounded-lg px-3 py-2 transition ${
                pathname.startsWith("/admin/customer-support")
                  ? "bg-primary/10 text-primary"
                  : "text-muted-foreground hover:bg-muted/50 hover:text-foreground"
              }`}
            >
              <LifeBuoy className="h-4 w-4" />
              <span>{cs(lang as Lang, "title")}</span>
              <span
                className={supportAttention > 0 ? "ml-auto rounded-full bg-destructive px-1.5 py-0.5 text-[11px] font-medium leading-none text-white" : "hidden"}
                aria-label={cs(lang as Lang, "unread_mine")}
              >
                {supportAttention}
              </span>
            </Link>
          )}
          {generatorEntry && (
            <Link
              to="/admin/generators"
              className={`flex items-center gap-2.5 rounded-lg px-3 py-2 transition ${
                pathname.startsWith("/admin/generators")
                  ? "bg-primary/10 text-primary"
                  : "text-muted-foreground hover:bg-muted/50 hover:text-foreground"
              }`}
            >
              <Cpu className="h-4 w-4" />
              <span>{gp(lang as Lang, "pm_staff_nav")}</span>
            </Link>
          )}
        </nav>
      </aside>

      {mobileOpen && (
        <div
          className="fixed inset-0 z-30 bg-black/30 lg:hidden"
          onClick={() => setMobileOpen(false)}
        />
      )}

      {/* Main */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex h-16 items-center gap-3 border-b border-border/60 bg-background/85 px-4 backdrop-blur lg:px-6">
          <button
            type="button"
            onClick={() => setMobileOpen(true)}
            className="lg:hidden text-muted-foreground"
            aria-label={t("menu_open")}
          >
            <Menu className="h-5 w-5" />
          </button>
          <div className="ml-auto flex items-center gap-3">
            <FinanceBell enabled={financeEntry} />
            <MarkWarningBell enabled={markingManage} />
            <button
              type="button"
              className="text-muted-foreground hover:text-foreground"
              aria-label={t("admin_notifications")}
              title={t("admin_notifications")}
            >
              <Bell className="h-5 w-5" />
            </button>
            <LanguageSelector />
            <div className="hidden text-right text-xs sm:block">
              <div className="font-medium text-foreground">{email ?? t("admin_profile")}</div>
              <div className="text-muted-foreground">{role ? t(`admin_role_${role}`) : ""}</div>
            </div>
            <button
              type="button"
              onClick={() => void signOut()}
              className="inline-flex items-center gap-1.5 rounded-md border border-border/60 bg-background px-2.5 py-1.5 text-xs text-foreground transition hover:bg-muted/50"
            >
              <LogOut className="h-3.5 w-3.5" />
              {t("admin_logout")}
            </button>
          </div>
        </header>
        <main className="min-w-0 flex-1 px-4 py-6 lg:px-8 lg:py-8">{children}</main>
      </div>
    </div>
  );
}
