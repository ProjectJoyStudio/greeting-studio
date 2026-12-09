// Super Admin only: which staff member (Admin or Editor) holds which generator permission. Each tick
// is one audited grant or revoke; the server refuses anyone else.

import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { ShieldCheck } from "lucide-react";

import type { Lang } from "@/lib/i18n/types";
import { loadGeneratorGrants, setGeneratorGrantState } from "@/lib/admin/generators/generators.functions";
import { GENERATOR_PERMISSIONS, type GeneratorGrantRow, type GeneratorPermission } from "@/lib/admin/generators/permissions";
import { gp } from "./generators-pool-i18n";

export function GeneratorPermissionsSection({ lang }: { lang: Lang }) {
  const t = (key: string) => gp(lang, key);
  const load = useServerFn(loadGeneratorGrants);
  const change = useServerFn(setGeneratorGrantState);
  const [rows, setRows] = useState<GeneratorGrantRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [pending, setPending] = useState<string | null>(null);

  async function reload() {
    try {
      const result = await load();
      setRows(result.ok ? result.rows : null);
      setFailed(!result.ok);
    } catch {
      setRows(null);
      setFailed(true);
    }
  }

  useEffect(() => {
    void reload();
  }, []);

  async function toggle(userId: string, permission: GeneratorPermission, grant: boolean) {
    setPending(`${userId}:${permission}`);
    try {
      const result = await change({ data: { userId, permission, grant } });
      setFailed(!result.ok);
    } catch {
      setFailed(true);
    } finally {
      // The ticks always show what is stored, never what was clicked.
      await reload();
      setPending(null);
    }
  }

  return (
    <section className="rounded-2xl border border-border/60 bg-card/80 p-5 shadow-sm">
      <h4 className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
        <ShieldCheck className="h-4 w-4" />
        {t("pm_title")}
      </h4>
      <p className="mt-1 text-xs text-muted-foreground">{t("pm_hint")}</p>
      {failed && <p role="alert" className="mt-2 text-xs text-destructive">{t("pm_unavailable")}</p>}
      {rows && rows.length === 0 && <p className="mt-2 text-xs text-muted-foreground">{t("pm_none")}</p>}
      {rows && rows.length > 0 && (
        <ul className="mt-3 space-y-3">
          {rows.map((row) => (
            <li key={row.userId} className="rounded-lg border border-border/50 bg-background px-3 py-2">
              <p className="break-all text-xs font-medium text-foreground">{row.email ?? row.userId}</p>
              <p className="text-[11px] text-muted-foreground">
                {t(`pm_role_${row.role}`)}{row.permissions.length === 0 ? ` · ${t("pm_no_grants")}` : ""}
              </p>
              <div className="mt-2 flex flex-wrap gap-x-4 gap-y-2">
                {GENERATOR_PERMISSIONS.map((permission) => (
                  <label key={permission} className="inline-flex items-center gap-1.5 text-xs text-foreground">
                    <input
                      type="checkbox" className="h-3.5 w-3.5"
                      checked={row.permissions.includes(permission)}
                      disabled={pending !== null}
                      onChange={(e) => void toggle(row.userId, permission, e.target.checked)}
                    />
                    {t(`pm_${permission}`)}
                  </label>
                ))}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
