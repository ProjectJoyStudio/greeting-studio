import { createFileRoute } from "@tanstack/react-router";

import { DashboardPageHeader } from "@/components/dashboard/DashboardLayout";
import { useEffect, useState } from "react";
import { Copy } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useI18n } from "@/lib/i18n";

export const Route = createFileRoute("/dashboard/profile")({
  component: ProfilePage,
});

function ProfilePage() {
  const { t } = useI18n();
  return (
    <div>
      <DashboardPageHeader titleKey="profile_title" subtitleKey="profile_sub" />
      <CustomerIdCard />
      <form
        className="rounded-2xl border border-border/60 bg-card/70 p-6 backdrop-blur"
        onSubmit={(e) => e.preventDefault()}
      >
        <div className="grid gap-5 sm:grid-cols-2">
          <label className="block sm:col-span-2">
            <span className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
              {t("profile_avatar")}
            </span>
            <div className="mt-2 flex items-center gap-3">
              <span className="grid h-14 w-14 place-items-center rounded-full bg-gold-gradient text-lg font-semibold text-primary-foreground shadow-warm">
                PJ
              </span>
              <button
                type="button"
                className="rounded-full border border-border/70 bg-background px-4 py-2 text-sm text-foreground transition hover:bg-secondary"
              >
                {t("common_edit")}
              </button>
            </div>
          </label>
          <label className="block">
            <span className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
              {t("profile_display_name")}
            </span>
            <input
              type="text"
              className="mt-1 w-full rounded-lg border border-border/70 bg-background/70 px-3 py-2.5 text-sm outline-none focus:border-primary/60 focus:ring-2 focus:ring-primary/20"
            />
          </label>
          <label className="block">
            <span className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
              {t("email")}
            </span>
            <input
              type="email"
              className="mt-1 w-full rounded-lg border border-border/70 bg-background/70 px-3 py-2.5 text-sm outline-none focus:border-primary/60 focus:ring-2 focus:ring-primary/20"
            />
          </label>
          <label className="block sm:col-span-2">
            <span className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
              {t("profile_bio")}
            </span>
            <textarea
              rows={3}
              className="mt-1 w-full rounded-lg border border-border/70 bg-background/70 px-3 py-2.5 text-sm outline-none focus:border-primary/60 focus:ring-2 focus:ring-primary/20"
            />
          </label>
        </div>
        <div className="mt-6 flex justify-end">
          <button
            type="submit"
            className="inline-flex items-center justify-center rounded-full bg-gold-gradient px-4 py-2 text-sm font-medium text-primary-foreground shadow-warm transition hover:opacity-95"
          >
            {t("profile_save")}
          </button>
        </div>
      </form>
    </div>
  );
}
/** Shows the signed-in user's own permanent account ID (never anyone else's). */
function CustomerIdCard() {
  const { t } = useI18n();
  const [id, setId] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    void supabase.auth.getUser().then(({ data }) => { if (alive) setId(data.user?.id ?? null); });
    return () => { alive = false; };
  }, []);
  if (!id) return null;
  return (
    <div className="mb-4 rounded-2xl border border-border/60 bg-card/70 p-4 sm:p-5" data-testid="customer-id-card">
      <div className="text-xs font-medium uppercase tracking-wider text-muted-foreground">{t("profile_customer_id")}</div>
      <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
        <code className="min-w-0 break-all rounded-lg bg-muted px-3 py-2 text-sm">{id}</code>
        <button
          type="button"
          onClick={() => { void navigator.clipboard.writeText(id).then(() => toast.success(t("profile_copied")), () => {}); }}
          className="inline-flex min-h-11 items-center justify-center gap-2 rounded-full border border-border/70 bg-background px-4 py-2 text-sm hover:bg-secondary"
        >
          <Copy className="h-4 w-4" />{t("profile_copy_id")}
        </button>
      </div>
      <p className="mt-2 text-xs text-muted-foreground">{t("profile_customer_id_hint")}</p>
    </div>
  );
}
