import { createFileRoute, Link } from "@tanstack/react-router";

import { DashboardPageHeader } from "@/components/dashboard/DashboardLayout";
import { SupportCenter } from "@/components/support/SupportCenter";
import { useAuth } from "@/lib/auth/AuthContext";
import { useI18n } from "@/lib/i18n";

// Support section of the personal dashboard: the signed-in customer's own requests.
export const Route = createFileRoute("/dashboard/support")({
  validateSearch: (search: Record<string, unknown>): { request?: string } =>
    typeof search["request"] === "string" && /^[0-9a-f-]{36}$/i.test(search["request"]) ? { request: search["request"] } : {},
  head: () => ({
    meta: [
      { title: "Support — Project Joy" },
      { name: "description", content: "Your Project Joy support requests and conversations." },
      { property: "og:title", content: "Support — Project Joy" },
      { property: "og:description", content: "Your Project Joy support requests and conversations." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: SupportPage,
});

function SupportPage() {
  const { t } = useI18n();
  const { isAuthenticated, status } = useAuth();
  const { request } = Route.useSearch();
  return (
    <div>
      <DashboardPageHeader titleKey="support_title" subtitleKey="support_sub" />
      {isAuthenticated ? (
        <div className="flex min-h-[28rem] flex-col rounded-3xl border border-border/60 bg-card/60 p-4 sm:p-6">
          <SupportCenter {...(request ? { initialRequestId: request } : {})} />
        </div>
      ) : status === "loading" ? (
        <div className="h-24 animate-pulse rounded-3xl border border-border/60 bg-card/50" aria-busy="true" />
      ) : (
        <p className="rounded-2xl border border-border/60 bg-card/70 p-6 text-sm text-muted-foreground">
          <span>{t("support_signin")}</span>{" "}
          <Link to="/login" search={{ redirect: "/dashboard/support" }} className="font-medium text-foreground underline underline-offset-4">
            <span>{t("support_login")}</span>
          </Link>
        </p>
      )}
    </div>
  );
}
