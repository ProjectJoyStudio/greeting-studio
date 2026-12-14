import { useEffect, useState, type FormEvent } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";

import { AuthField, AuthPrimaryButton, AuthShell } from "@/components/auth/AuthShell";
import { useAuth } from "@/lib/auth/AuthContext";
import { isTransportFailure, safeReturnPath } from "@/lib/auth/password-recovery";
import { useI18n } from "@/lib/i18n";

const MIN_PASSWORD = 6;

export const Route = createFileRoute("/reset-password")({
  validateSearch: (search: Record<string, unknown>): { redirect?: string } => {
    const back = safeReturnPath(search["redirect"]);
    return back ? { redirect: back } : {};
  },
  head: () => ({
    meta: [
      { title: "Reset password — Project Joy" },
      { name: "description", content: "Set a new password for your Project Joy account." },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: ResetPasswordPage,
});

function ResetPasswordPage() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const { isAuthenticated, passwordRecovery, updatePassword } = useAuth();
  const { redirect: back } = Route.useSearch();
  // The link itself said it is wrong or expired, or no recovery session appeared in time.
  const [linkFailed, setLinkFailed] = useState(false);
  const [timedOut, setTimedOut] = useState(false);
  // Latched, so the form stays while the visitor types and while the page leaves after saving.
  const [opened, setOpened] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // The form opens only for a session that came from a recovery link, never for an ordinary sign-in.
  const ready = !linkFailed && opened;
  const invalid = linkFailed || (!opened && timedOut);

  useEffect(() => {
    if (passwordRecovery && isAuthenticated) setOpened(true);
  }, [passwordRecovery, isAuthenticated]);

  useEffect(() => {
    const hash = new URLSearchParams(window.location.hash.replace(/^#/, ""));
    const query = new URLSearchParams(window.location.search);
    if (hash.has("error") || hash.has("error_code") || query.has("error") || query.has("error_code")) {
      setLinkFailed(true);
      return;
    }
    const expected = hash.get("type") === "recovery" || query.has("code");
    const timer = window.setTimeout(() => setTimedOut(true), expected ? 10000 : 2500);
    return () => window.clearTimeout(timer);
  }, []);

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (loading) return;
    const form = new FormData(e.currentTarget);
    const password = String(form.get("password") ?? "");
    const confirm = String(form.get("password_confirm") ?? "");
    setError(null);
    if (password.length < MIN_PASSWORD) {
      setError(t("auth_reset_too_short"));
      return;
    }
    if (password !== confirm) {
      setError(t("auth_reset_mismatch"));
      return;
    }
    setLoading(true);
    try {
      await updatePassword(password);
      toast.success(t("auth_reset_done"));
      // Back to the page the visitor came from (a gift is only shown, never activated here).
      navigate({ to: safeReturnPath(back) ?? "/dashboard" });
    } catch (err) {
      const e2 = err as { code?: string; status?: number; name?: string } | null;
      if (e2?.code === "same_password") setError(t("auth_reset_same"));
      else if (e2?.code === "weak_password") setError(t("auth_reset_weak"));
      else if (e2?.name === "AuthSessionMissingError" || e2?.status === 401 || e2?.status === 403) setLinkFailed(true);
      else setError(t(isTransportFailure(err) ? "auth_reset_send_failed" : "auth_reset_failed"));
    } finally {
      setLoading(false);
    }
  }

  return (
    <AuthShell
      title={t("auth_reset_title")}
      subtitle={t("auth_reset_sub")}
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
      {ready ? (
        <form className="flex flex-col gap-4" onSubmit={handleSubmit} noValidate>
          <AuthField
            id="password"
            label={t("auth_field_password")}
            type="password"
            autoComplete="new-password"
          />
          <AuthField
            id="password_confirm"
            label={t("auth_field_password_confirm")}
            type="password"
            autoComplete="new-password"
          />
          {back?.startsWith("/gift/") && (
            <p className="text-xs text-muted-foreground">{t("auth_reset_gift_note")}</p>
          )}
          {error && (
            <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              {error}
            </p>
          )}
          <AuthPrimaryButton busy={loading}>
            {loading ? t("auth_reset_saving") : t("auth_reset_password")}
          </AuthPrimaryButton>
        </form>
      ) : invalid ? (
        <div className="flex flex-col gap-4">
          <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
            {t("auth_reset_link_invalid")}
          </p>
          <Link
            to="/forgot-password"
            search={back ? { redirect: back } : {}}
            className="inline-flex w-full items-center justify-center rounded-full bg-gold-gradient px-4 py-2.5 text-sm font-medium text-primary-foreground shadow-warm transition hover:opacity-95"
          >
            {t("auth_reset_request_new")}
          </Link>
        </div>
      ) : (
        <p role="status" className="text-sm text-muted-foreground">
          {t("auth_reset_checking")}
        </p>
      )}
    </AuthShell>
  );
}
