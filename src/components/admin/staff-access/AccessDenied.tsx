import { ShieldAlert } from "lucide-react";

import { useI18n } from "@/lib/i18n";
import { sa } from "./i18n";

/** Shown to an Editor who opens an administration address they were not granted. */
export function AccessDenied({ nothingGranted = false }: { nothingGranted?: boolean }) {
  const { lang } = useI18n();
  return (
    <div role="alert" className="mx-auto mt-10 max-w-md rounded-2xl border border-border/60 bg-card p-8 text-center">
      <ShieldAlert className="mx-auto h-8 w-8 text-muted-foreground" aria-hidden />
      <h1 className="mt-3 font-[Fraunces] text-2xl font-semibold text-foreground">{sa(lang, "denied_title")}</h1>
      <p className="mt-2 text-sm text-muted-foreground">{sa(lang, "denied_body")}</p>
      {nothingGranted && <p className="mt-2 text-sm text-muted-foreground">{sa(lang, "denied_none")}</p>}
    </div>
  );
}
