// Shared pieces of the "JOY Charity Donation Box" admin pages (Order 34.1). The generic building blocks
// are the ones the Greeting Calendar administration already uses; only the frame, the texts, the period
// bar and the six-language text editor are this section's own.
import { useCallback, useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ArrowLeft, Languages } from "lucide-react";

import { card, chip, field, hint } from "@/components/admin/greeting-calendar/shared";
import {
  CHARITY_RANGES, rangeOf, type AdminRead, type CharityPatch, type CharitySearch,
} from "@/lib/charity/admin-model";
import { translateCharityTextFn } from "@/lib/charity/admin.functions";
import type { CharityTexts } from "@/lib/charity/model";
import { CHARITY_ILLUSTRATION_KEY, CHARITY_STATE_KEY } from "@/lib/charity/public-state";
import { useI18n } from "@/lib/i18n";
import { LANGS, type Lang } from "@/lib/i18n/types";

import { ch } from "./i18n";

export { Badge, F, Fields, Loaded, Pager, Tile, card, chip, field, fmt, hint, link, tiles } from "@/components/admin/greeting-calendar/shared";

export type Tr = (key: string) => string;
export type PageProps = { search: CharitySearch; setSearch: (patch: CharityPatch) => void };

export function useCh(): { t: Tr; lang: Lang } {
  const { lang } = useI18n();
  const t = useCallback((key: string) => ch(lang as Lang, key), [lang]);
  return { t, lang: lang as Lang };
}

export const heading = "text-sm font-semibold text-foreground";
export const primaryButton = "min-h-9 rounded-md bg-primary px-4 py-1.5 text-sm font-medium text-primary-foreground disabled:opacity-40";
export const plainButton = "min-h-8 rounded-md border border-border/60 bg-background px-3 py-1.5 text-xs text-foreground disabled:opacity-40";
export const dangerButton = "min-h-8 rounded-md border border-destructive/50 bg-background px-3 py-1.5 text-xs text-destructive disabled:opacity-40";
export const wide = "h-9 w-full rounded-md border border-border/60 bg-background px-2 text-sm text-foreground";
export const area = "min-h-24 w-full rounded-md border border-border/60 bg-background p-2 text-sm text-foreground";

const backClass = "inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground";
export function Shell({ t, title, intro, home, children }: { t: Tr; title: string; intro: string; home?: boolean; children: ReactNode }) {
  return (
    <div className="mx-auto w-full max-w-6xl space-y-4">
      {!home && <Link to="/admin/charity" className={backClass}><ArrowLeft className="h-3.5 w-3.5" /> {t("title")}</Link>}
      <div className="min-w-0">
        <h1 className="font-[Fraunces] text-2xl font-semibold text-foreground">{title}</h1>
        <p className={`${hint} mt-1 max-w-3xl`}>{intro}</p>
      </div>
      {children}
    </div>
  );
}

export function Field({ label, note, children }: { label: string; note?: string | undefined; children: ReactNode }) {
  return (
    <label className="block min-w-0 text-xs text-muted-foreground">
      <span className="mb-1 block">{label}</span>
      {children}
      {note && <span className="mt-1 block text-[11px]">{note}</span>}
    </label>
  );
}

export type Status = { kind: "idle" } | { kind: "saved" } | { kind: "error"; code: string };
export const IDLE: Status = { kind: "idle" };
/** The reason in words; an unknown code is reported as a failure, never as success. */
export const errorText = (t: Tr, code: string): string => {
  const text = t(`err_${code}`);
  return text === `err_${code}` ? t("err_failed") : text;
};
export const StatusLine = ({ status, t }: { status: Status; t: Tr }) =>
  status.kind === "saved" ? <p role="status" className="text-xs text-primary">{t("saved")}</p>
    : status.kind === "error" ? <p role="alert" className="text-xs text-destructive">{errorText(t, status.code)}</p> : null;

export const CHARITY_ADMIN_KEY = ["charity-admin"] as const;
/** One read of the section; every page refreshes from the stored values after a change. */
export function useCharityQuery<T>(key: readonly unknown[], run: () => Promise<AdminRead<T>>) {
  return useQuery({ queryKey: [...CHARITY_ADMIN_KEY, ...key], queryFn: run, staleTime: 15_000 });
}
export function useRefreshCharity() {
  const client = useQueryClient();
  return useCallback(async () => {
    await Promise.all([
      client.invalidateQueries({ queryKey: CHARITY_ADMIN_KEY }),
      client.invalidateQueries({ queryKey: CHARITY_STATE_KEY }),
      client.invalidateQueries({ queryKey: CHARITY_ILLUSTRATION_KEY }),
      client.invalidateQueries({ queryKey: ["charity-public-reports"] }),
    ]);
  }, [client]);
}

export const credits = (value: number, lang: Lang): string => new Intl.NumberFormat(lang).format(value);
/** A recorded EUR equivalent, shown exactly as saved. */
export const eur = (value: string | null | undefined): string => `${value && value !== "" ? value : "0"} EUR`;

export function RangeBar({ t, search, setSearch }: PageProps & { t: Tr }) {
  const current = rangeOf(search);
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {CHARITY_RANGES.map((r) => (
        <button key={r} type="button" aria-pressed={current === r} className={chip(current === r)}
          onClick={() => setSearch({ range: r === "all" ? undefined : r, page: undefined, ...(r === "custom" ? {} : { from: undefined, to: undefined }) })}>
          {t(`range_${r}`)}
        </button>
      ))}
      {current === "custom" && (
        <>
          <label className="flex items-center gap-1 text-xs text-muted-foreground">
            {t("from")} <input type="date" className={field} value={search.from ?? ""} onChange={(e) => setSearch({ from: e.target.value || undefined, page: undefined })} />
          </label>
          <label className="flex items-center gap-1 text-xs text-muted-foreground">
            {t("to")} <input type="date" className={field} value={search.to ?? ""} onChange={(e) => setSearch({ to: e.target.value || undefined, page: undefined })} />
          </label>
        </>
      )}
    </div>
  );
}

// ---- Six-language texts ----

/** The language being edited; a dot marks the languages that already have a text. */
export function LangTabs({ value, onChange, filled, t }: { value: Lang; onChange: (lang: Lang) => void; filled: (lang: Lang) => boolean; t: Tr }) {
  return (
    <div role="tablist" aria-label={t("language")} className="flex flex-wrap gap-1.5">
      {LANGS.map((l) => (
        <button key={l.code} type="button" role="tab" aria-selected={value === l.code} className={chip(value === l.code)} onClick={() => onChange(l.code)}>
          {l.label}{filled(l.code) ? " •" : ""}
        </button>
      ))}
    </div>
  );
}

export const setText = (value: CharityTexts, lang: Lang, text: string): CharityTexts => {
  const next = { ...value };
  if (text.trim()) next[lang] = text; else delete next[lang];
  return next;
};

/**
 * Fills the EMPTY languages of one text from the language being edited, through the website's existing
 * translation. Nothing is sent until the administrator presses the button, and texts typed by hand are
 * never replaced. The result still has to be saved.
 */
export function TranslateButton({ t, lang, value, onChange, max }: { t: Tr; lang: Lang; value: CharityTexts; onChange: (next: CharityTexts) => void; max: number }) {
  const translate = useServerFn(translateCharityTextFn);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const source = (value[lang] ?? "").trim();
  const targets = LANGS.map((l) => l.code).filter((code) => code !== lang && !(value[code] ?? "").trim());
  async function run() {
    setBusy(true);
    setNote(null);
    try {
      const result = await translate({ data: { source: lang, text: source, targets } });
      if (!result.ok) { setNote(errorText(t, result.code)); return; }
      const next = { ...value };
      const failed: Lang[] = [...result.failed];
      for (const code of targets) {
        const text = result.texts[code];
        if (!text) continue;
        if (text.length > max) { failed.push(code); continue; }
        next[code] = text;
      }
      onChange(next);
      setNote(failed.length ? `${t("translate_partial")} ${failed.join(", ")}` : t("translate_done"));
    } catch {
      setNote(t("err_failed"));
    } finally {
      setBusy(false);
    }
  }
  return (
    <span className="flex flex-wrap items-center gap-2">
      <button type="button" className={plainButton} disabled={busy || !source || targets.length === 0} onClick={() => void run()} title={t("translate_hint")}>
        <Languages className="mr-1 inline h-3.5 w-3.5" />{busy ? t("translating") : t("translate")}
      </button>
      {note && <span role="status" className={hint}>{note}</span>}
    </span>
  );
}

/** One text in the language being edited, with the optional translation of the empty languages. */
export function LangText({ t, label, note, lang, value, onChange, max, rows, placeholder }: {
  t: Tr; label: string; note?: string; lang: Lang; value: CharityTexts; onChange: (next: CharityTexts) => void; max: number; rows?: number; placeholder?: string;
}) {
  const current = value[lang] ?? "";
  return (
    <div className="space-y-1">
      <Field label={`${label} · ${lang.toUpperCase()}`} note={note}>
        {rows ? (
          <textarea className={area} rows={rows} maxLength={max} value={current} placeholder={placeholder} onChange={(e) => onChange(setText(value, lang, e.target.value))} />
        ) : (
          <input className={wide} maxLength={max} value={current} placeholder={placeholder} onChange={(e) => onChange(setText(value, lang, e.target.value))} />
        )}
      </Field>
      <TranslateButton t={t} lang={lang} value={value} onChange={onChange} max={max} />
    </div>
  );
}

export const Note = ({ children }: { children: ReactNode }) => <p className={`${card} text-xs text-muted-foreground`}>{children}</p>;

/** A chosen file as base64 text for the upload request. */
export async function fileToBase64(file: Blob): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 32768) binary += String.fromCharCode(...bytes.subarray(offset, offset + 32768));
  return btoa(binary);
}
