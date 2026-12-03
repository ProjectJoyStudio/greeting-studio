import { useI18n } from "@/lib/i18n";
import { CardRecoveryPanel } from "@/components/admin/card-recovery/CardRecoveryPanel";
import { CardRetentionSettingsPanel } from "@/components/admin/card-retention/CardRetentionSettingsPanel";

/** One Create Card Admin surface: global retention and unified order management. */
export function DeletedCardsPage() {
  const { t } = useI18n();
  return (
    <div>
      <h1 className="font-[Fraunces] text-2xl font-semibold text-foreground">{t("dc_title")}</h1>
      <p className="mt-1 text-sm text-muted-foreground">{t("co_sub")}</p>
      <div className="mt-6">
        <CardRetentionSettingsPanel />
        <CardRecoveryPanel />
      </div>
    </div>
  );
}
