import { ExternalLink } from "lucide-react";

import { countryName, originalAmount, type ReportContent } from "@/lib/charity/admin-model";
import { textIn } from "@/lib/charity/model";
import { useI18n } from "@/lib/i18n";

/**
 * One charity report as visitors read it. The administrative preview shows the same card, so what is
 * previewed is what gets published. The purpose and the confirmed result are separate parts: a report
 * without a confirmed result shows only what the transfer is meant for.
 */
export function ReportCard({ content, photoUrls, collections, updatedAt }: {
  content: ReportContent;
  photoUrls: string[];
  collections: number[];
  updatedAt: string | null;
}) {
  const { t, lang } = useI18n();
  const title = textIn(content.titles, lang);
  const purpose = textIn(content.purposes, lang);
  const result = textIn(content.results, lang);
  const date = (value: string | null): string | null => {
    if (!value) return null;
    // A plain calendar date is shown as written, whatever the reader's time zone.
    const plain = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    const d = plain ? new Date(Date.UTC(Number(plain[1]), Number(plain[2]) - 1, Number(plain[3]))) : new Date(value);
    if (Number.isNaN(d.getTime())) return value;
    return new Intl.DateTimeFormat(lang, { dateStyle: "long", ...(plain ? { timeZone: "UTC" } : {}) }).format(d);
  };
  const fact = (label: string, value: string | null) =>
    value ? (
      <div className="min-w-0">
        <dt className="text-xs uppercase tracking-wider text-muted-foreground">{label}</dt>
        <dd className="mt-0.5 break-words text-sm font-medium text-foreground">{value}</dd>
      </div>
    ) : null;

  return (
    <article className="rounded-3xl border border-border/70 bg-card p-5 shadow-sm sm:p-6">
      <h2 className="font-display text-xl font-semibold leading-snug text-foreground">{title || content.foundation}</h2>
      <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4">
        {fact(t("charity_r_foundation"), content.foundation || null)}
        {fact(t("charity_r_country"), content.country ? countryName(content.country, lang) : null)}
        {fact(t("charity_r_date"), date(content.transfer_date || null))}
        {fact(t("charity_r_amount"), content.amount ? originalAmount(content.amount, content.currency, lang) : null)}
      </dl>

      {purpose ? (
        <section className="mt-4">
          <h3 className="text-xs uppercase tracking-wider text-muted-foreground">{t("charity_r_purpose")}</h3>
          <p className="mt-1 whitespace-pre-line text-sm leading-relaxed text-foreground/90">{purpose}</p>
        </section>
      ) : null}
      {result ? (
        <section className="mt-4 rounded-2xl bg-primary/5 p-3">
          <h3 className="text-xs uppercase tracking-wider text-primary">{t("charity_r_result")}</h3>
          <p className="mt-1 whitespace-pre-line text-sm leading-relaxed text-foreground/90">{result}</p>
        </section>
      ) : null}

      {photoUrls.length > 0 ? (
        <ul className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {photoUrls.map((url) => (
            <li key={url} className="aspect-[4/3] overflow-hidden rounded-xl bg-muted">
              <img src={url} alt={t("charity_r_photo")} loading="lazy" decoding="async" className="h-full w-full object-cover" />
            </li>
          ))}
        </ul>
      ) : null}

      <div className="mt-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-xs text-muted-foreground">
        {content.website ? (
          <a href={content.website} target="_blank" rel="noopener noreferrer nofollow" className="inline-flex min-h-8 items-center gap-1 text-sm font-medium text-primary underline-offset-4 hover:underline">
            {t("charity_r_website")}
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
        ) : <span />}
        <span className="flex flex-wrap gap-x-3">
          {collections.length > 0 ? <span>{t("charity_r_collections")}: {collections.map((n) => `${t("charity_r_collection_no")} ${n}`).join(", ")}</span> : null}
          {updatedAt ? <span>{t("charity_r_updated")}: {date(updatedAt)}</span> : null}
        </span>
      </div>
    </article>
  );
}
