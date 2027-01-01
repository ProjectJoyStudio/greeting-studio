import { useState } from "react";
import { Activity, Boxes, Cpu, ShieldCheck } from "lucide-react";

import { useI18n } from "@/lib/i18n";
import { StorageAdminPanel } from "@/components/admin/storage-admin/StorageAdminPanel";
import { useLocalPlatform } from "./i18n";
import { GeneratorsPanel } from "./GeneratorsPanel";
import { PvgOperationsCard } from "./PvgOperationsCard";
import { SectionAccessPanel } from "@/components/admin/staff-access/SectionAccessPanel";
import { sa } from "@/components/admin/staff-access/i18n";
import { useAdminRole } from "@/lib/admin/role";

type TabKey = "generators" | "storage_mgmt" | "monitoring" | "staff_access";

const TABS: { key: TabKey; icon: typeof Cpu; labelKey: string }[] = [
  { key: "generators", icon: Cpu, labelKey: "tab_generators" },
  { key: "storage_mgmt", icon: Boxes, labelKey: "tab_storage_mgmt" },
  { key: "monitoring", icon: Activity, labelKey: "tab_monitoring" },
];

export function PlatformSettingsPage() {
  const { lang } = useI18n();
  const { t } = useLocalPlatform(lang);
  const [tab, setTab] = useState<TabKey>("generators");
  // Editor section grants are managed by the Super Admin only; the server checks again.
  const { role } = useAdminRole();
  const tabs = role === "super_admin" ? [...TABS, { key: "staff_access" as const, icon: ShieldCheck, labelKey: "" }] : TABS;

  return (
    <div className="space-y-6">
      <h1 className="font-[Fraunces] text-3xl font-semibold text-foreground">{t("title")}</h1>

      <div className="flex flex-wrap gap-1.5 border-b border-border/60 pb-1">
        {tabs.map(({ key, icon: Icon, labelKey }) => {
          const active = tab === key;
          return (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              className={`inline-flex items-center gap-1.5 rounded-t-md border border-b-0 px-3 py-1.5 text-xs font-medium transition ${
                active
                  ? "border-border/60 bg-card text-foreground shadow-sm"
                  : "border-transparent text-muted-foreground hover:text-foreground"
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {key === "staff_access" ? sa(lang, "tab") : t(labelKey)}
            </button>
          );
        })}
      </div>

      {tab === "generators" && <GeneratorsPanel />}

      {tab === "storage_mgmt" && <StorageAdminPanel lang={lang} />}

      {tab === "monitoring" && <PvgOperationsCard />}

      {tab === "staff_access" && role === "super_admin" && <SectionAccessPanel />}
    </div>
  );
}
