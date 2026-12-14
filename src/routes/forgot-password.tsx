import { useEffect, useState, type FormEvent } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";

import { AuthField, AuthPrimaryButton, AuthShell } from "@/components/auth/AuthShell";
import { useAuth } from "@/lib/auth/AuthContext";
import { isTransportFailure, safeReturnPath } from "@/lib/auth/password-recovery";
import { useI18n } from "@/lib/i18n";

/** Seconds before another link may be requested (matches the sign-in service's own pause). */
const RESEND_PAUSE = 60;

export const Route = createFileRoute("/forgot-password")({
  validateSearch: (search: Record<string, unknown>): { redirect?: string } => {
    const back = safeReturnPath(search["redirect"]);
    return back ? { redirect: back } : {};
  },
  head: () => ({
    meta: [
      { title: "Forgot password — Project Joy" },
      { name: "description", content: "Recover access to your Project Joy account." },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: ForgotPasswordPage,
});

function ForgotPasswordPage() {
  const { t } = useI18n();
  const { requestPasswordReset } = useAuth();
  const { redirect: back } = Route.useSearch();
  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [wait, setWait] = useState(0);

  useEffect(() => {
    if (wait <= 0) return;
    const timer = window.setTimeout(() => setWait((s) => s - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [wait]);

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (loading || wait > 0) return;
    const email = String(new FormData(e.currentTarget).get("email") ?? "").trim();
    setError(null);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setSent(false);
      setError(t("auth_reset_email_invalid"));
      return;
    }
    setLoading(true);
    try {
      await requestPasswordReset(email, back);
      setSent(true);
      setWait(RESEND_PAUSE);
    } catch (err) {
      if (isTransportFailure(err)) {
        setSent(false);
        setError(t("auth_reset_send_failed"));
      } else {
        // Same answer whether or not the address has an account.
        setSent(true);
        setWait(RESEND_PAUSE);
      }
    } finally {
      setLoading(false);
    }
  }

  return (
    <AuthShell
      title={t("auth_forgot_title")}
      subtitle={t("auth_forgot_sub")}
      footer={
        <Link
          to="/login"
          search={back ? { redirect: back } : {}}
          className="font-medium text-foreground underline-offset-4 hover:underline"
        >
          {t("auth_back_login")}
        </Link>
      }
    >
      <form className="flex flex-col gap-4" onSubmit={handleSubmit} noValidate>
        <AuthField id="email" label={t("auth_field_email")} type="email" autoComplete="email" />
        {back?.startsWith("/gift/") && (
          <p className="text-xs text-muted-foreground">{t("auth_reset_gift_note")}</p>
        )}
        {error && (
          <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
            {error}
          </p>
        )}
        {sent && (
          <p role="status" className="rounded-md border border-primary/30 bg-primary/10 px-3 py-2 text-xs text-foreground">
            {/* Each part has its own element, so a translated page does not crash when the countdown ends. */}
            <span>{t("auth_reset_sent")}</span>
            <span className={wait > 0 ? "" : "hidden"}>
              {" "}
              <span key={wait}>{t("auth_reset_again_in").replace("{n}", String(Math.max(wait, 0)))}</span>
            </span>
          </p>
        )}
        <AuthPrimaryButton busy={loading} disabled={wait > 0}>
          {loading ? t("auth_reset_sending") : t("auth_send_reset")}
        </AuthPrimaryButton>
      </form>
    </AuthShell>
  );
}
