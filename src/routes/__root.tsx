import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Outlet,
  Link,
  createRootRouteWithContext,
  useRouter,
  HeadContent,
  Scripts,
  type ErrorComponentProps,
} from "@tanstack/react-router";
import { useEffect, useState, type ReactNode } from "react";

import appCss from "../styles.css?url";
import { logCatastrophicError, newErrorId } from "../lib/error-diagnostics";
import { reportLovableError } from "../lib/lovable-error-reporting";

import { I18nProvider, useI18n } from "@/lib/i18n";
import { AuthProvider } from "../lib/auth/AuthContext";
import { AdminRoleProvider } from "../lib/admin/role";
import { EconomyProvider } from "../lib/admin/economy";
import { Toaster } from "../components/ui/sonner";
import { SupportWidget } from "../components/support/SupportWidget";
import { AssistanceBar } from "../components/support/AssistanceBar";
import { rememberSupportError } from "../lib/support/model";

function NotFoundComponent() {
  const { t } = useI18n();
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-7xl font-bold text-foreground">404</h1>
        <h2 className="mt-4 text-xl font-semibold text-foreground">{t("nf_title")}</h2>
        <p className="mt-2 text-sm text-muted-foreground">{t("nf_body")}</p>
        <div className="mt-6">
          <Link
            to="/"
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            {t("nf_home")}
          </Link>
        </div>
      </div>
    </div>
  );
}

function ErrorComponent({ error: caughtError, reset }: ErrorComponentProps) {
  const error = caughtError instanceof Error ? caughtError : new Error(String(caughtError));
  console.error(error);
  const router = useRouter();
  const [errorId] = useState(() => newErrorId());
  useEffect(() => {
    // Kept for this tab, so a support request opened afterwards carries the reference.
    rememberSupportError(errorId);
    logCatastrophicError({
      errorId,
      source: "react-root-boundary",
      error,
      extra: {
        path: typeof window === "undefined" ? undefined : window.location.pathname,
      },
    });
    reportLovableError(error, {
      boundary: "tanstack_root_error_component",
      errorId,
      source: "react-root-boundary",
    });
  }, [error, errorId]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-xl font-semibold tracking-tight text-foreground">
          This page didn't load
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Something went wrong on our end. You can try refreshing or head back home.
        </p>
        <p className="mt-4 text-sm text-foreground">
          Error ID:{" "}
          <code className="select-all rounded bg-muted px-1.5 py-0.5 font-mono text-sm">
            {errorId}
          </code>
        </p>
        <p className="mt-1 text-xs text-muted-foreground">
          Please send this ID to support so we can locate the problem.
        </p>

        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <button
            onClick={() => {
              router.invalidate();
              reset();
            }}
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Try again
          </button>
          <a
            href="/"
            className="inline-flex items-center justify-center rounded-md border border-input bg-background px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-accent"
          >
            Go home
          </a>
        </div>
      </div>
    </div>
  );
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: "Project Joy — Digital greetings crafted with warmth" },
      { name: "description", content: "Beautifully designed digital greetings for birthdays, holidays and every moment worth celebrating — in English, Russian, German and Ukrainian." },
      { name: "author", content: "Project Joy" },
      { property: "og:title", content: "Project Joy — Digital greetings crafted with warmth" },
      { property: "og:description", content: "Beautifully designed digital greetings in four languages." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [
      {
        rel: "stylesheet",
        href: appCss,
      },
      { rel: "icon", href: "/favicon.ico", type: "image/x-icon" },
      { rel: "preconnect", href: "https://fonts.googleapis.com" },
      { rel: "preconnect", href: "https://fonts.gstatic.com", crossOrigin: "anonymous" },
      {
        rel: "stylesheet",
        href: "https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,400;9..144,500;9..144,600;9..144,700&family=Inter:wght@400;500;600;700&family=Caveat:wght@400;500;600;700&family=Bad+Script&family=Great+Vibes&family=Lobster&family=Marck+Script&family=Playfair:wght@400;500;600;700&display=swap",
      },
    ],
  }),
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

function RootShell({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();

  return (
    <QueryClientProvider client={queryClient}>
      <I18nProvider>
        <AuthProvider>
          <AdminRoleProvider>
            <EconomyProvider>
              {/* Required: nested routes render here. Removing <Outlet /> breaks all child routes. */}
              <AssistanceBar />
              <Outlet />
              <SupportWidget />
              <Toaster position="top-center" richColors />
            </EconomyProvider>
          </AdminRoleProvider>
        </AuthProvider>
      </I18nProvider>
    </QueryClientProvider>
  );
}
