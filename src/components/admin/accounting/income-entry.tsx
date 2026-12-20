// The fields of one manual income record (Order 35.1), used by the new-record form and by a correction.
// Nothing is preselected for the source or the category: the person chooses, the server checks.
import { useMemo } from "react";

import { CodeSelect } from "@/components/admin/charity/code-select";
import { AMOUNT_TEXT, isDateText, type IncomeCategory, type IncomeEntry, type IncomeSource } from "@/lib/accounting/income";
import { codeOptions } from "@/lib/charity/reference-data";
import type { Lang } from "@/lib/i18n/types";

import { Field, area, wide, type Tr } from "./shared";

export interface EntryValue { sourceId: string; categoryId: string; amount: string; currency: string; date: string; reference: string; note: string }
export const emptyEntry = (currency: string, date: string): EntryValue =>
  ({ sourceId: "", categoryId: "", amount: "", currency, date, reference: "", note: "" });

/** The entry as the server takes it, or null while something required is missing or malformed. */
export function entryOf(v: EntryValue): Omit<IncomeEntry, "clientKey"> | null {
  const amount = v.amount.trim().replace(",", ".");
  if (!v.sourceId || !v.categoryId || !AMOUNT_TEXT.test(amount) || /^0+(\.0+)?$/.test(amount)) return null;
  if (!/^[A-Z]{3}$/.test(v.currency) || !isDateText(v.date)) return null;
  return {
    sourceId: v.sourceId, categoryId: v.categoryId, amount, currency: v.currency, date: v.date,
    reference: v.reference.trim() || null, note: v.note.trim() || null,
  };
}

/** The three labels that differ between income and expenses; the income wording is the default. */
export interface EntryLabels { source: string; category: string; date: string }
type Choice = Pick<IncomeSource, "id" | "name">;
export function EntryFields({ value, onChange, sources, categories, t, lang, labels }: {
  value: EntryValue; onChange: (next: EntryValue) => void; sources: Choice[]; categories: Pick<IncomeCategory, "id" | "name">[];
  t: Tr; lang: Lang; labels?: EntryLabels;
}) {
  const names = labels ?? { source: t("field_source"), category: t("field_category"), date: t("field_date") };
  const set = (patch: Partial<EntryValue>) => onChange({ ...value, ...patch });
  const currencies = useMemo(() => codeOptions("currency", lang, value.currency), [lang, value.currency]);
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={names.source}>
          <select className={wide} value={value.sourceId} onChange={(e) => set({ sourceId: e.target.value })}>
            <option value="">{t("choose")}</option>
            {sources.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </Field>
        <Field label={names.category}>
          <select className={wide} value={value.categoryId} onChange={(e) => set({ categoryId: e.target.value })}>
            <option value="">{t("choose")}</option>
            {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </Field>
        <Field label={t("field_amount")}>
          <input className={wide} inputMode="decimal" maxLength={18} value={value.amount} onChange={(e) => set({ amount: e.target.value })} />
        </Field>
        <Field label={t("field_currency")}>
          <CodeSelect label={t("field_currency")} value={value.currency} options={currencies} onChange={(currency) => set({ currency })} t={t} />
        </Field>
        <Field label={names.date}>
          <input type="date" className={wide} value={value.date} onChange={(e) => set({ date: e.target.value })} />
        </Field>
        <Field label={t("field_reference")}>
          <input className={wide} maxLength={200} value={value.reference} onChange={(e) => set({ reference: e.target.value })} />
        </Field>
      </div>
      <Field label={t("field_note")}>
        <textarea className={area} rows={2} maxLength={1000} value={value.note} onChange={(e) => set({ note: e.target.value })} />
      </Field>
    </div>
  );
}
