// Donation History: the protected charity ledger, read-only. Search, filters, pages and the accounting
// export. There is deliberately no control that deletes, rewrites, cancels or refunds a donation.
import { useEffect, useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Download } from "lucide-react";

import {
  DONATION_PAGE_SIZE, rangeBounds, rangeOf, type AdminDonation, type DonationFilters, type DonationScope,
} from "@/lib/charity/admin-model";
import { exportCharityDonationsFn, loadCharityCollectionsFn, loadCharityDonationsFn } from "@/lib/charity/admin.functions";
import type { Lang } from "@/lib/i18n/types";

import {
  Badge, F, Fields, Loaded, Pager, RangeBar, Shell, card, credits, eur, field, fmt, hint, plainButton, primaryButton, useCharityQuery, useCh, wide,
  type PageProps, type Tr,
} from "./shared";

const Id = ({ value }: { value: string }) => <code className="break-all text-[11px]">{value}</code>;

function DonationCard({ d, t, lang }: { d: AdminDonation; t: Tr; lang: Lang }) {
  const origin = d.origin?.bonus_balance_origin;
  return (
    <li className={card}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium text-foreground">{fmt(d.created_at, lang)}</span>
        <span className="text-sm font-semibold tabular-nums text-foreground">{credits(d.credits, lang)} {t("credits_unit")}</span>
        <Badge tone={d.status === "completed" ? "good" : "muted"}>{t(`donation_${d.status}`)}</Badge>
        {d.is_test && <Badge tone="warn">{t("test_account")}</Badge>}
      </div>
      <Fields>
        <F label={t("donation_id")}><Id value={d.id} /></F>
        <F label={t("user_id")}><Id value={d.user_id} /></F>
        <F label={t("split")}>{credits(d.from_purchased, lang)} / {credits(d.from_bonus, lang)}</F>
        <F label={t("origin")}>
          {d.from_bonus > 0 ? (origin === "not_established" || !origin ? t("origin_not_established") : origin) : t("origin_purchased")}
        </F>
        <F label={t("rate_at_donation")}>{eur(d.rate_eur)}</F>
        <F label={t("equivalent")}>{eur(d.amount_eur)}</F>
        <F label={t("collection")}>{d.collection_number !== null ? `№${d.collection_number}` : t("no_collection")}</F>
        <F label={t("wallet_refs")}>
          {d.purchased_txn_id ? <span className="block">{t("ref_purchased")}: <Id value={d.purchased_txn_id} /></span> : null}
          {d.bonus_txn_id ? <span className="block">{t("ref_bonus")}: <Id value={d.bonus_txn_id} /></span> : null}
          {!d.purchased_txn_id && !d.bonus_txn_id ? t("none") : null}
        </F>
      </Fields>
    </li>
  );
}

/** Prepares the file first and then offers it, so the browser always saves it on the click. */
function ExportCsv({ filters, t }: { filters: DonationFilters; t: Tr }) {
  const run = useServerFn(exportCharityDonationsFn);
  const [busy, setBusy] = useState(false);
  const [file, setFile] = useState<{ url: string; rows: number; total: number; complete: boolean } | null>(null);
  const [failed, setFailed] = useState(false);
  const key = JSON.stringify(filters);
  // A prepared file belongs to the filters it was made with.
  useEffect(() => { setFile((old) => { if (old) URL.revokeObjectURL(old.url); return null; }); setFailed(false); }, [key]);
  async function prepare() {
    setBusy(true);
    setFailed(false);
    try {
      const result = await run({ data: { filters } });
      if (!result.ok) { setFailed(true); return; }
      const url = URL.createObjectURL(new Blob([result.data.csv], { type: "text/csv;charset=utf-8" }));
      setFile((old) => { if (old) URL.revokeObjectURL(old.url); return { url, rows: result.data.rows, total: result.data.total, complete: result.data.complete }; });
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" className={plainButton} disabled={busy} onClick={() => void prepare()}>{busy ? t("export_preparing") : t("export_prepare")}</button>
      {file && (
        <a href={file.url} download={`joy-charity-donations-${new Date().toISOString().slice(0, 10)}.csv`} className={`${primaryButton} inline-flex items-center gap-1.5`}>
          <Download className="h-4 w-4" /> {t("export_download")} ({file.rows})
        </a>
      )}
      {file && !file.complete && <span role="alert" className="text-xs text-destructive">{t("export_partial")} {file.rows} / {file.total}</span>}
      {failed && <span role="alert" className="text-xs text-destructive">{t("err_failed")}</span>}
      <span className={hint}>{filters.scope === "real" ? t("export_note_real") : t("export_note_scope")}</span>
    </div>
  );
}

export function CharityDonationsPage({ search, setSearch }: PageProps) {
  const { t, lang } = useCh();
  const load = useServerFn(loadCharityDonationsFn);
  const loadCollections = useServerFn(loadCharityCollectionsFn);
  const range = rangeOf(search);
  const bounds = useMemo(() => rangeBounds(range, search.from ?? "", search.to ?? ""), [range, search.from, search.to]);
  const filters: DonationFilters = useMemo(() => ({
    q: search.q ?? "", from: bounds.from, to: bounds.to, collection: search.collection ?? "",
    status: search.status === "completed" || search.status === "reversed" ? search.status : "",
    scope: (search.scope === "test" || search.scope === "all" ? search.scope : "real") as DonationScope,
  }), [search.q, search.collection, search.status, search.scope, bounds.from, bounds.to]);
  const page = search.page ?? 1;
  const q = useCharityQuery(["donations", filters, page], () => load({ data: { filters, page } }));
  const collections = useCharityQuery(["collections", 1], () => loadCollections({ data: { page: 1 } }));
  const [text, setTextValue] = useState(search.q ?? "");
  useEffect(() => { setTextValue(search.q ?? ""); }, [search.q]);

  const options: Array<{ id: string; number: number }> = [];
  if (collections.data?.ok) {
    if (collections.data.data.current) options.push(collections.data.data.current);
    options.push(...collections.data.data.completed);
  }
  const chosen = search.collection && search.collection !== "none" && !options.some((o) => o.id === search.collection) ? search.collection : null;

  return (
    <Shell t={t} title={t("nav_donations")} intro={t("donations_intro")}>
      <section className={`${card} space-y-3`} aria-label={t("filters")}>
        <form className="grid grid-cols-[minmax(0,1fr)_auto] gap-2" onSubmit={(e) => { e.preventDefault(); setSearch({ q: text.trim() || undefined, page: undefined }); }}>
          <input className={wide} value={text} maxLength={80} onChange={(e) => setTextValue(e.target.value)} placeholder={t("search_placeholder")} aria-label={t("search_placeholder")} />
          <button type="submit" className={plainButton}>{t("search")}</button>
        </form>
        <RangeBar t={t} search={search} setSearch={setSearch} />
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1 text-xs text-muted-foreground">
            {t("collection")}
            <select className={field} value={search.collection ?? ""} onChange={(e) => setSearch({ collection: e.target.value || undefined, page: undefined })}>
              <option value="">{t("all_collections")}</option>
              <option value="none">{t("no_collection")}</option>
              {chosen && <option value={chosen}>{t("selected_collection")}</option>}
              {options.map((o) => <option key={o.id} value={o.id}>№{o.number}</option>)}
            </select>
          </label>
          <label className="flex items-center gap-1 text-xs text-muted-foreground">
            {t("status")}
            <select className={field} value={search.status ?? ""} onChange={(e) => setSearch({ status: e.target.value || undefined, page: undefined })}>
              <option value="">{t("all_statuses")}</option>
              <option value="completed">{t("donation_completed")}</option>
              <option value="reversed">{t("donation_reversed")}</option>
            </select>
          </label>
          <label className="flex items-center gap-1 text-xs text-muted-foreground">
            {t("scope")}
            <select className={field} value={search.scope ?? ""} onChange={(e) => setSearch({ scope: e.target.value || undefined, page: undefined })}>
              <option value="">{t("scope_real")}</option>
              <option value="test">{t("scope_test")}</option>
              <option value="all">{t("scope_all")}</option>
            </select>
          </label>
        </div>
        <ExportCsv filters={filters} t={t} />
      </section>

      <Loaded q={q} t={t}>
        {(data) => (
          <div className="space-y-3">
            <p className={hint}>{t("matching")}: {credits(data.total, lang)} · {t("st_credits")}: {credits(data.credits, lang)} · {t("equivalent")}: {eur(data.amount_eur)}</p>
            {data.items.length === 0 ? <p className={`${card} ${hint}`}>{t("empty_donations")}</p>
              : <ul className="space-y-3">{data.items.map((d) => <DonationCard key={d.id} d={d} t={t} lang={lang} />)}</ul>}
            <Pager t={t} page={page} pageSize={DONATION_PAGE_SIZE} total={data.total} onPage={(next) => setSearch({ page: next > 1 ? next : undefined })} />
          </div>
        )}
      </Loaded>
    </Shell>
  );
}
