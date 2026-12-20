// Accounting: Charity Accounting (Order 35.3). Donated credits and their historical EUR equivalents are
// read from the JOY Charity Donation Box; actual bank transfers are the records Accounting keeps itself.
// The two are shown apart: a credit equivalent is a commitment, not money that moved, and an internal
// confirmation or a public report is never proof of a bank payment. The page only reflects the server.
import { useMemo, useState, type ReactNode } from "react";
import { useServerFn } from "@tanstack/react-start";

import { loadCharityAccountingFn, loadCharityCollectionsFn, loadCharityTransfersFn } from "@/lib/accounting/charity.functions";
import {
  COLLECTIONS_PAGE_SIZE, EQUIVALENT_CURRENCY, charityDifference, collectionView, transferAffected, transferCorrectable,
  type CharityData, type CharityPatch, type CharitySearch, type CollectionRow, type CollectionsPage, type TransferRecord, type TransferTotal,
} from "@/lib/accounting/charity";
import { recordTarget } from "@/lib/accounting/documents";
import { hasAccounting } from "@/lib/accounting/model";
import { codeName } from "@/lib/charity/reference-data";
import type { Lang } from "@/lib/i18n/types";

import { CorrectTransferForm, NewTransfer, type CollectionChoice } from "./charity-forms";
import { ListState, usePaged } from "./expenses-records";
import { Line, NotReady, PeriodBar } from "./income";
import { when } from "./income-records";
import { ConversionLine } from "./conversion";
import { DocsScope, SupportingDocs } from "./record-docs";
import { Badge, Loaded, Note, Shell, card, heading, hint, plainButton, useAccountingQuery, useAc, wide, type Tr } from "./shared";

const none: ReactNode = <span className="text-muted-foreground">—</span>;
const eur = (amount: string) => `${amount} ${EQUIVALENT_CURRENCY}`;
/** Amounts of different currencies side by side, never added. */
const moneyList = (items: { currency: string; amount: string | null }[], t: Tr): ReactNode =>
  items.length === 0 ? none : items.map((i) => `${i.amount ?? t("amount_unknown")} ${i.currency}`).join(" · ");

function StateCard({ data, t }: { data: CharityData; t: Tr }) {
  const s = data.state;
  const credits = (n: number) => `${n} ${t("ch_credits")}`;
  return (
    <section className={card}>
      <h2 className={heading}>{t("ch_state_title")}</h2>
      <dl className="mt-2">
        <Line label={t("ch_total_credits")} strong>{credits(s.totalCredits)}</Line>
        <Line label={t("ch_equivalent")} indent>{eur(s.totalEquivalent)}</Line>
        <Line label={t("ch_current")}>{credits(s.currentCredits)}</Line>
        <Line label={t("ch_equivalent")} indent>{eur(s.currentEquivalent)}</Line>
        <Line label={`${t("ch_completed")} (${s.completedCount})`}>{credits(s.completedCredits)}</Line>
        <Line label={t("ch_equivalent")} indent>{eur(s.completedEquivalent)}</Line>
        <Line label={t("ch_awaiting")}>{credits(s.awaitingCredits)}</Line>
        <Line label={t("ch_confirmed")}>{credits(s.confirmedCredits)}</Line>
      </dl>
      <p className={`${hint} mt-2`}>{t("ch_state_note")}</p>
    </section>
  );
}

function PeriodCard({ data, t }: { data: CharityData; t: Tr }) {
  const d = data.donated;
  const rate = d.rateMin === null || d.rateMax === null ? null : d.rateMin === d.rateMax ? d.rateMin : `${d.rateMin} – ${d.rateMax}`;
  return (
    <section className={card}>
      <h2 className={heading}>{t("ch_period_title")}</h2>
      <dl className="mt-2">
        <Line label={`${t("ch_donated")} (${d.count})`}>{d.credits} {t("ch_credits")}</Line>
        <Line label={t("ch_equivalent")} indent>{eur(d.equivalent)}</Line>
        <Line label={t("ch_rate")} indent>{rate === null ? none : `${rate} ${EQUIVALENT_CURRENCY}`}</Line>
        <Line label={`${t("ch_confirmed_period")} (${data.confirmed.count})`}>{data.confirmed.credits} {t("ch_credits")}</Line>
        {data.corrected.count > 0 && <Line label={`${t("ch_corrected_period")} (${data.corrected.count})`} indent>{data.corrected.credits} {t("ch_credits")}</Line>}
        <Line label={t("ch_transfers_period")} strong>{data.ready ? moneyList(data.transfers, t) : none}</Line>
      </dl>
      <p className={`${hint} mt-2`}>{t("ch_period_note")}</p>
    </section>
  );
}

function DifferenceCard({ data, t }: { data: CharityData; t: Tr }) {
  const d = charityDifference(data.state, data.lifetime);
  const a = data.attention;
  const other: TransferTotal[] = d.otherCurrencies;
  return (
    <section className={card}>
      <h2 className={heading}>{t("ch_diff_title")}</h2>
      <dl className="mt-2">
        <Line label={t("ch_diff_equivalent")}>{eur(d.equivalent)}</Line>
        <Line label={t("ch_diff_transferred")}>{d.transferred === null ? none : eur(d.transferred)}</Line>
        {other.length > 0 && <Line label={t("ch_diff_other")} indent>{moneyList(other, t)}</Line>}
        <Line label={t("ch_diff_result")} strong>{d.difference === null ? <span className="font-normal text-muted-foreground">{t("ch_diff_unknown")}</span> : eur(d.difference)}</Line>
      </dl>
      {(a.affected > 0 || a.confirmedWithoutTransfer > 0 || a.transferWithoutConfirmation > 0) && (
        <ul className="mt-2 list-disc space-y-0.5 pl-5 text-xs text-amber-700">
          {a.confirmedWithoutTransfer > 0 && <li>{a.confirmedWithoutTransfer} · {t("ch_issue_confirmed_without_transfer")}</li>}
          {a.transferWithoutConfirmation > 0 && <li>{a.transferWithoutConfirmation} · {t("ch_issue_transfer_without_confirmation")}</li>}
          {a.affected > 0 && <li>{a.affected} · {t("ch_attention_affected")}</li>}
        </ul>
      )}
      <p className={`${hint} mt-2`}>{t("ch_diff_rule")}</p>
    </section>
  );
}

function CollectionCard({ c, timeZone, t, lang }: { c: CollectionRow; timeZone: string; t: Tr; lang: Lang }) {
  const v = collectionView(c);
  return (
    <li className="rounded-xl border border-border/60 bg-background/60 p-3">
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2">
        <div className="min-w-0">
          <p className="text-sm font-medium text-foreground">{t("ch_collection")} №{c.number}</p>
          <p className={hint}>{t(`ch_status_${c.status}`)}{c.closedAt ? ` · ${when(c.closedAt, lang, timeZone)}` : ""}</p>
        </div>
        <div className="flex flex-wrap justify-end gap-1">
          {v.settled && <Badge tone="good">{t("ch_settled")}</Badge>}
          {v.issues.map((issue) => <Badge key={issue} tone="warn">{t(`ch_issue_${issue}`)}</Badge>)}
        </div>
      </div>
      <dl className="mt-2">
        <Line label={t("ch_col_collected")}>{c.collectedCredits} {t("ch_credits")}</Line>
        <Line label={t("ch_equivalent")} indent>{eur(c.equivalent)}</Line>
        <Line label={t("ch_col_confirmed")}>{c.transferredCredits} / {c.collectedCredits} {t("ch_credits")}</Line>
        <Line label={t("ch_col_confirmed_equivalent")} indent>
          {v.confirmedEquivalent.state === "known" ? eur(v.confirmedEquivalent.amount)
            : v.confirmedEquivalent.state === "none" ? <span className="text-muted-foreground">—</span>
              : <span className="text-xs text-muted-foreground">{t("ch_col_equivalent_unavailable")}</span>}
        </Line>
        <Line label={t("ch_col_money")}>{moneyList(c.money, t)}</Line>
        <Line label={t("ch_col_remaining")} strong>{eur(v.remaining)}</Line>
      </dl>
      {c.confirmations.length > 0 && (
        <ul className="mt-2 space-y-1 text-xs text-muted-foreground">
          {c.confirmations.map((k) => (
            <li key={k.id} className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className={`min-w-0 break-words ${k.correctedAt ? "line-through" : "text-foreground"}`}>
                {when(k.confirmedAt, lang, timeZone)} · {k.credits} {t("ch_credits")}{k.foundation ? ` · ${k.foundation}` : ""}
              </span>
              <Badge tone="muted">{t(k.reportPublished ? "ch_report_published" : "ch_report_unpublished")}</Badge>
              {k.correctedAt && <Badge tone="warn">{t("ch_conf_corrected")} · {when(k.correctedAt, lang, timeZone)}</Badge>}
              <Badge tone={k.linked > 0 ? "good" : "muted"}>{k.linked > 0 ? `${t("ch_conf_linked")}: ${k.linked}` : t("ch_conf_unlinked")}</Badge>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

function Collections({ page, timeZone, setPage, t, lang }: { page: CollectionsPage; timeZone: string; setPage: (page: number) => void; t: Tr; lang: Lang }) {
  const current = Math.floor(page.offset / COLLECTIONS_PAGE_SIZE) + 1;
  const pages = Math.max(1, Math.ceil(page.total / COLLECTIONS_PAGE_SIZE));
  return (
    <section className={`${card} space-y-3`}>
      <h2 className={heading}>{t("ch_collections_title")}</h2>
      <p className={hint}>{t("ch_collections_rule")}</p>
      {page.rows.length === 0 ? <p className={hint}>{t("ch_no_collections")}</p> : (
        <ul className="grid gap-3 lg:grid-cols-2">{page.rows.map((c) => <CollectionCard key={c.id} c={c} timeZone={timeZone} t={t} lang={lang} />)}</ul>
      )}
      {pages > 1 && (
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={plainButton} disabled={current <= 1} onClick={() => setPage(current - 1)}>{t("ch_page_prev")}</button>
          <span className={hint}>{current} / {pages}</span>
          <button type="button" className={plainButton} disabled={current >= pages} onClick={() => setPage(current + 1)}>{t("ch_page_next")}</button>
        </div>
      )}
    </section>
  );
}

function TransferCard({ record, data, collections, timeZone, t, lang }: {
  record: TransferRecord; data: CharityData; collections: CollectionChoice[]; timeZone: string; t: Tr; lang: Lang;
}) {
  const [correcting, setCorrecting] = useState(false);
  const foundation = data.foundations.find((f) => f.id === record.sourceId)?.name ?? t("no_source");
  const out = record.isVoid || record.correctedBy !== null;
  const d = record.details;
  const mayCorrect = transferCorrectable(record) && hasAccounting(data.rights, "correct_records");
  return (
    <li className={`rounded-xl border border-border/60 bg-background/60 p-3 ${out ? "opacity-70" : ""}`}>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2">
        <div className="min-w-0">
          <p className={`text-sm font-medium tabular-nums text-foreground ${out ? "line-through" : ""}`}>
            {record.amount !== null && record.currency ? `${record.amount} ${record.currency}` : t("amount_unknown")}
          </p>
          <p className={hint}>{when(record.occurredAt, lang, timeZone)} · {foundation}{d?.country ? ` · ${codeName("country", d.country, lang)}` : ""}</p>
        </div>
        <div className="flex flex-wrap justify-end gap-1">
          {transferAffected(record) && <Badge tone="warn">{t("ch_rec_affected")}</Badge>}
          {record.isVoid && <Badge tone="warn">{t("rec_cancellation")}</Badge>}
          {!record.isVoid && record.correctsId && <Badge tone="warn">{t("rec_correction")}</Badge>}
          {record.correctedBy && <Badge tone="bad">{t("rec_corrected")}</Badge>}
        </div>
      </div>
      <dl className="mt-2 grid gap-x-4 gap-y-1 text-xs text-muted-foreground sm:grid-cols-2">
        {record.sourceRef && <div className="min-w-0 break-words"><dt className="inline">{t("ch_f_reference")}: </dt><dd className="inline text-foreground">{record.sourceRef}</dd></div>}
        {d?.documentRef && <div className="min-w-0 break-words"><dt className="inline">{t("ch_f_document")}: </dt><dd className="inline text-foreground">{d.documentRef}</dd></div>}
        {d && <div className="min-w-0 break-words sm:col-span-2"><dt className="inline">{t("ch_f_purpose")}: </dt><dd className="inline text-foreground">{d.purpose}</dd></div>}
        {d && d.allocations.length > 0 && (
          <div className="min-w-0 break-words sm:col-span-2">
            <dt className="inline">{t("ch_f_collections")}: </dt>
            <dd className="inline text-foreground">{d.allocations.map((a) => `№${a.number} — ${a.amount} ${record.currency ?? ""}`).join(" · ")}</dd>
          </div>
        )}
        {d && d.confirmations.length > 0 && (
          <div className="min-w-0 break-words sm:col-span-2">
            <dt className="inline">{t("ch_f_confirmations")}: </dt>
            <dd className="inline text-foreground">
              {d.confirmations.map((k) => `№${k.number} · ${when(k.confirmedAt, lang, timeZone)} · ${k.credits} ${t("ch_credits")}${k.correctedAt ? ` (${t("ch_conf_corrected")})` : ""}`).join("; ")}
            </dd>
          </div>
        )}
        <div className="min-w-0 break-words"><dt className="inline">{t("rec_by")}: </dt><dd className="inline text-foreground">{record.createdBy ?? "—"} · {when(record.createdAt, lang, timeZone)}</dd></div>
        {record.reason && <div className="min-w-0 break-words sm:col-span-2"><dt className="inline">{t("rec_reason")}: </dt><dd className="inline text-foreground">{record.reason}</dd></div>}
        {record.note && <div className="min-w-0 break-words sm:col-span-2"><dd className="text-foreground">{record.note}</dd></div>}
      </dl>
      {transferAffected(record) && <p className="mt-2 text-xs text-amber-700">{t("ch_rec_affected_note")}</p>}
      {!record.isVoid && record.correctedBy === null && (
        <ConversionLine recordId={record.id} amount={record.amount} currency={record.currency} reportingCurrency={data.reportingCurrency}
          today={data.today} timeZone={timeZone} t={t} lang={lang} />
      )}
      <SupportingDocs target={recordTarget(record.id)} rights={data.rights} sources={data.foundations} t={t} defaults={{
        docType: "charity_transfer_confirmation", sourceId: record.sourceId ?? "", amount: record.amount ?? "", currency: record.amount !== null ? record.currency ?? "" : "",
        number: record.sourceRef ?? "",
      }} />
      {!correcting && mayCorrect && <button type="button" className={`${plainButton} mt-2`} onClick={() => setCorrecting(true)}>{t("correct_open")}</button>}
      {correcting && mayCorrect && (
        <CorrectTransferForm record={record} foundations={data.foundations} collections={collections} timeZone={timeZone} t={t} lang={lang} onDone={() => setCorrecting(false)} />
      )}
    </li>
  );
}

function TransferRecords({ data, collections, t, lang }: { data: CharityData; collections: CollectionChoice[]; t: Tr; lang: Lang }) {
  const load = useServerFn(loadCharityTransfersFn);
  const [open, setOpen] = useState(false);
  const [sourceId, setSourceId] = useState("");
  const records = usePaged(["charity-transfers", data.from, data.to, sourceId], open, (before) =>
    load({ data: { from: data.from, to: data.to, sourceId: sourceId || null, collectionId: null, before } }));
  return (
    <section className={`${card} space-y-3`}>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
        <h2 className={heading}>{t("ch_records_title")}</h2>
        <button type="button" className={plainButton} aria-expanded={open} onClick={() => setOpen((v) => !v)}>{open ? t("details_hide") : t("details_show")}</button>
      </div>
      {open && (
        <>
          <p className={hint}>{data.from} — {data.to}</p>
          {data.foundations.length > 0 && (
            <label className="block text-xs text-muted-foreground sm:max-w-xs">
              <span className="mb-1 block">{t("ch_f_foundation")}</span>
              <select className="w-full rounded-md border border-border/60 bg-background px-2 py-1.5 text-sm text-foreground" value={sourceId} onChange={(e) => setSourceId(e.target.value)}>
                <option value="">{t("filter_all")}</option>
                {data.foundations.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
              </select>
            </label>
          )}
          <ListState list={records} t={t}>
            {(rows) => (
              <DocsScope targets={rows.map((r) => recordTarget(r.id))}>
                {rows.map((r) => <TransferCard key={r.id} record={r} data={data} collections={collections} timeZone={records.timeZone ?? data.timeZone} t={t} lang={lang} />)}
              </DocsScope>
            )}
          </ListState>
        </>
      )}
    </section>
  );
}

export function CharityAccountingPage({ search, setSearch }: { search: CharitySearch; setSearch: (patch: CharityPatch) => void }) {
  const { t, lang } = useAc();
  const load = useServerFn(loadCharityAccountingFn);
  const loadCollections = useServerFn(loadCharityCollectionsFn);
  const period = search.period ?? "month";
  const from = search.from ?? null;
  const to = search.to ?? null;
  const page = search.page ?? 1;
  const askable = period !== "custom" || (from !== null && to !== null && from <= to);
  const q = useAccountingQuery(["charity", period, from, to], () => load({ data: { period, from, to } }), askable);
  // The search runs in the database, so a completed collection of any age can be found and chosen.
  const [find, setFind] = useState("");
  const [found, setFound] = useState<string | null>(null);
  const collections = useAccountingQuery(["charity-collections", found === null ? page : 1, found], () => loadCollections({ data: { page: found === null ? page : 1, search: found } }));
  const rows = collections.data?.ok ? collections.data.data.rows : undefined;
  // What the entry form offers: the collections of the page shown, each with its confirmations in force.
  const choices = useMemo<CollectionChoice[]>(() => (rows ?? []).map((c) => ({
    id: c.id, number: c.number,
    confirmations: c.confirmations.filter((k) => k.correctedAt === null).map((k) => ({ id: k.id, credits: k.credits, confirmedAt: k.confirmedAt })),
  })), [rows]);
  return (
    <Shell t={t} title={t("sec_charity")} intro={t("ch_intro")}>
      <PeriodBar key={`${period}|${from ?? ""}|${to ?? ""}`} search={search} setSearch={setSearch} t={t} />
      {!askable ? <p className={hint}>{t("choose_dates")}</p> : (
        <Loaded q={q} t={t}>
          {(data) => (
            <>
              <p className={hint}>{data.from} — {data.to} · {t("period_zone")}: {data.timeZone}</p>
              {!data.ready && <NotReady data={data} t={t} />}
              <div className="grid gap-3 lg:grid-cols-2">
                <PeriodCard data={data} t={t} />
                <StateCard data={data} t={t} />
              </div>
              {data.ready && <DifferenceCard data={data} t={t} />}
              <Note>{t("ch_rule")} {t("currencies_apart")}</Note>
              <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); setFound(find.trim() === "" ? null : find.trim()); }}>
                <label className="text-xs text-muted-foreground">
                  <span className="mb-1 block">{t("ch_find_collection")}</span>
                  <input className={`${wide} w-40`} inputMode="numeric" maxLength={9} value={find} onChange={(e) => setFind(e.target.value.replace(/\D/g, ""))} />
                </label>
                <button type="submit" className={plainButton}>{t("apply")}</button>
                {found !== null && <button type="button" className={plainButton} onClick={() => { setFind(""); setFound(null); }}>{t("ch_find_clear")}</button>}
                <span className={hint}>{t("ch_find_note")}</span>
              </form>
              <Loaded q={collections} t={t}>
                {(list) => <Collections page={list} timeZone={data.timeZone} setPage={(next) => setSearch({ page: next })} t={t} lang={lang} />}
              </Loaded>
              {hasAccounting(data.rights, "edit_records") && (
                <NewTransfer foundations={data.foundations} collections={choices} currency={EQUIVALENT_CURRENCY} today={data.today}
                  timeZone={data.timeZone} t={t} lang={lang} />
              )}
              {hasAccounting(data.rights, "view_charity_details") && <TransferRecords data={data} collections={choices} t={t} lang={lang} />}
            </>
          )}
        </Loaded>
      )}
    </Shell>
  );
}
