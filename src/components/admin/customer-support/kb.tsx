// Support Knowledge Base: approved articles and frequently asked questions the AI
// assistant may use, organized by product and topic. Only staff with the knowledge-base
// permission (checked on the server and again in the database) can read the lists,
// create, edit, approve and switch articles; every change is kept in the article's
// history. Nothing here is written by the AI: articles are entered and approved by people.
import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ArrowLeft } from "lucide-react";
import { toast } from "sonner";
import { Badge, F, Fields, Id, Pager, card, field, fmt, hint, link } from "@/components/admin/greeting-calendar/shared";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import type { Lang } from "@/lib/i18n/types";
import { listSupportKbFn, loadSupportKbFn, saveSupportKbFn } from "@/lib/support/ai.functions";
import {
  KB_BODY_MAX, KB_GENERAL, KB_KEYWORDS_MAX, KB_KINDS, KB_STATUS_FILTERS, KB_TITLE_MAX, KB_TOPIC_MAX,
  type KbArticle, type KbDetail, type KbKind, type KbPatch, type KbSearch,
} from "@/lib/support/ai-model";
import { SUPPORT_LANGS, isSupportLang, type SupportLang } from "@/lib/support/model";
import { SUP_SECTIONS } from "@/lib/support/operators-model";
import { SUPPORT_LANG_NAMES } from "@/lib/support/translation-model";
import { sectionName } from "./i18n";
import { Back, Frame, Loaded, SUP_QUERY, supErrorText, useSup, useSupQuery, type Tr } from "./pages";

const PRODUCTS = [KB_GENERAL, ...SUP_SECTIONS];
const productName = (t: Tr, lang: Lang, code: string): string => (code === KB_GENERAL ? t("kb_general") : sectionName(lang, code) ?? code);

function StateBadges({ a, t }: { a: Pick<KbArticle, "status" | "enabled">; t: Tr }) {
  return (
    <>
      <Badge tone={a.status === "approved" ? "good" : "warn"}>{t(a.status === "approved" ? "kb_approved" : "kb_draft")}</Badge>
      <Badge tone={a.enabled ? "muted" : "bad"}>{t(a.enabled ? "kb_enabled" : "kb_disabled")}</Badge>
    </>
  );
}

function BackToKb({ t }: { t: Tr }) {
  return (
    <Link to="/admin/customer-support/knowledge" className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
      <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" /> <span>{t("nav_kb")}</span>
    </Link>
  );
}

export function SupportKbPage({ search, setSearch }: { search: KbSearch; setSearch: (patch: KbPatch) => void }) {
  const { t, lang } = useSup();
  const list = useServerFn(listSupportKbFn);
  const [text, setText] = useState(search.q ?? "");
  const page = search.page ?? 1;
  const q = useSupQuery(["kb", "list", search.kind ?? "", search.product ?? "", search.status ?? "", search.lang ?? "", search.q ?? "", page], () => list({ data: {
    page,
    ...(search.kind ? { kind: search.kind as KbKind } : {}),
    ...(search.product ? { product: search.product } : {}),
    ...(search.status ? { status: search.status as (typeof KB_STATUS_FILTERS)[number] } : {}),
    ...(search.lang && isSupportLang(search.lang) ? { language: search.lang } : {}),
    ...(search.q ? { q: search.q } : {}),
  } }));
  const pick = (key: "kind" | "product" | "status" | "lang", value: string) => setSearch({ [key]: value || undefined, page: undefined });
  return (
    <Frame title={t("nav_kb")} intro={t("kb_intro")} back={<Back to="home" t={t} />}
      actions={<Link to="/admin/customer-support/knowledge/$articleId" params={{ articleId: "new" }} className="shrink-0 rounded-md bg-primary px-3 py-2 text-sm font-medium text-primary-foreground">{t("kb_new")}</Link>}>
      <div className="flex flex-wrap items-center gap-2">
        <select aria-label={t("kb_kind")} className={field} value={search.kind ?? ""} onChange={(event) => pick("kind", event.target.value)}>
          <option value="">{t("kb_all_kinds")}</option>
          {KB_KINDS.map((kind) => <option key={kind} value={kind}>{t(`kb_kind_${kind}`)}</option>)}
        </select>
        <select aria-label={t("kb_product")} className={field} value={search.product ?? ""} onChange={(event) => pick("product", event.target.value)}>
          <option value="">{t("kb_all_products")}</option>
          {PRODUCTS.map((code) => <option key={code} value={code}>{productName(t, lang, code)}</option>)}
        </select>
        <select aria-label={t("kb_state")} className={field} value={search.status ?? ""} onChange={(event) => pick("status", event.target.value)}>
          <option value="">{t("kb_all_states")}</option>
          {KB_STATUS_FILTERS.map((status) => <option key={status} value={status}>{t(`kb_f_${status}`)}</option>)}
        </select>
        <select aria-label={t("language")} className={field} value={search.lang ?? ""} onChange={(event) => pick("lang", event.target.value)}>
          <option value="">{t("kb_all_languages")}</option>
          {SUPPORT_LANGS.map((code) => <option key={code} value={code}>{SUPPORT_LANG_NAMES[code]}</option>)}
        </select>
      </div>
      <form className="flex flex-wrap items-center gap-2" onSubmit={(event: FormEvent) => { event.preventDefault(); setSearch({ q: text.trim() || undefined, page: undefined }); }}>
        <input value={text} onChange={(event) => setText(event.target.value)} maxLength={60} placeholder={t("kb_search_ph")} aria-label={t("kb_search_ph")} className={`${field} min-w-0 flex-1 sm:max-w-md`} />
        <button type="submit" className="h-9 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground">{t("search")}</button>
        <button type="button" className={search.q ? "h-9 rounded-md border border-border/60 bg-background px-3 text-sm text-foreground" : "hidden"}
          onClick={() => { setText(""); setSearch({ q: undefined, page: undefined }); }}>{t("clear")}</button>
      </form>
      <Loaded q={q} t={t}>
        {(data) => (
          <>
            <p className={data.rows.length ? "hidden" : hint}>{t("empty")}</p>
            <ul className="space-y-2">
              {data.rows.map((a) => (
                <li key={a.id} className={card}>
                  <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2">
                    <Link to="/admin/customer-support/knowledge/$articleId" params={{ articleId: a.id }} className={`min-w-0 break-words text-sm font-medium ${link}`}>{a.title}</Link>
                    <span className="flex shrink-0 flex-wrap items-center justify-end gap-1.5"><StateBadges a={a} t={t} /></span>
                  </div>
                  <p className={`${hint} mt-1 line-clamp-2 break-words`}>{a.body}</p>
                  <Fields>
                    <F label={t("kb_kind")}>{t(`kb_kind_${a.kind}`)}</F>
                    <F label={t("kb_product")}>{productName(t, lang, a.product)}</F>
                    <F label={t("kb_topic")}>{a.topic ?? t("none")}</F>
                    <F label={t("language")}>{a.language.toUpperCase()}</F>
                    <F label={t("kb_updated")}>{fmt(a.updatedAt, lang) ?? t("none")}</F>
                  </Fields>
                </li>
              ))}
            </ul>
            <Pager t={t} page={data.page} pageSize={data.pageSize} total={data.total} onPage={(next) => setSearch({ page: next > 1 ? next : undefined })} />
          </>
        )}
      </Loaded>
    </Frame>
  );
}

type Form = { kind: KbKind; product: string; topic: string; language: SupportLang; title: string; body: string; keywords: string; approve: boolean; enabled: boolean };
const EMPTY: Form = { kind: "faq", product: KB_GENERAL, topic: "", language: "en", title: "", body: "", keywords: "", approve: false, enabled: true };
const formOf = (a: KbArticle): Form => ({
  kind: a.kind, product: a.product, topic: a.topic ?? "", language: isSupportLang(a.language) ? a.language : "en",
  title: a.title, body: a.body, keywords: a.keywords, approve: a.status === "approved", enabled: a.enabled,
});

function Editor({ detail, t }: { detail: KbDetail | null; t: Tr }) {
  const { lang } = useSup();
  const client = useQueryClient();
  const navigate = useNavigate();
  const save = useServerFn(saveSupportKbFn);
  const [form, setForm] = useState<Form>(() => (detail ? formOf(detail.article) : { ...EMPTY, language: isSupportLang(lang) ? lang : "en" }));
  const [busy, setBusy] = useState(false);
  const stored = detail ? JSON.stringify(detail.article) : "";
  useEffect(() => { if (stored) setForm(formOf(JSON.parse(stored) as KbArticle)); }, [stored]);
  // A changed text is a new text: it has to be approved again before the assistant may use it.
  const edit = (patch: Partial<Form>) => setForm((prev) => ({ ...prev, ...patch, approve: false }));
  const set = (patch: Partial<Form>) => setForm((prev) => ({ ...prev, ...patch }));

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    if (!form.title.trim() || !form.body.trim()) { toast.error(t("err_invalid")); return; }
    setBusy(true);
    try {
      const result = await save({ data: { id: detail?.article.id ?? null, ...form } });
      if (!result.ok) { toast.error(supErrorText(t, result.code)); return; }
      toast.success(t("saved"));
      void client.invalidateQueries({ queryKey: [SUP_QUERY] });
      if (!detail) void navigate({ to: "/admin/customer-support/knowledge/$articleId", params: { articleId: result.data.id }, replace: true });
    } catch { toast.error(t("action_failed")); } finally { setBusy(false); }
  };
  const label = "space-y-1 text-sm text-foreground";
  return (
    <>
      <form className={`${card} space-y-4`} onSubmit={(event) => void submit(event)}>
        <div className={detail ? "flex flex-wrap items-center gap-1.5" : "hidden"}>
          {detail && <StateBadges a={detail.article} t={t} />}
          <span className={hint}>{t("kb_version")} {detail?.article.version ?? 1}</span>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className={label} htmlFor="kb-kind">
            <span className="block">{t("kb_kind")}</span>
            <select id="kb-kind" className={`${field} w-full`} value={form.kind} disabled={busy} onChange={(event) => edit({ kind: event.target.value as KbKind })}>
              {KB_KINDS.map((kind) => <option key={kind} value={kind}>{t(`kb_kind_${kind}`)}</option>)}
            </select>
          </label>
          <label className={label} htmlFor="kb-product">
            <span className="block">{t("kb_product")}</span>
            <select id="kb-product" className={`${field} w-full`} value={form.product} disabled={busy} onChange={(event) => edit({ product: event.target.value })}>
              {PRODUCTS.map((code) => <option key={code} value={code}>{productName(t, lang, code)}</option>)}
            </select>
          </label>
          <label className={label} htmlFor="kb-language">
            <span className="block">{t("language")}</span>
            <select id="kb-language" className={`${field} w-full`} value={form.language} disabled={busy} onChange={(event) => edit({ language: event.target.value as SupportLang })}>
              {SUPPORT_LANGS.map((code) => <option key={code} value={code}>{SUPPORT_LANG_NAMES[code]}</option>)}
            </select>
          </label>
          <label className={label} htmlFor="kb-topic">
            <span className="block">{t("kb_topic")}</span>
            <input id="kb-topic" className={`${field} w-full`} value={form.topic} maxLength={KB_TOPIC_MAX} disabled={busy} onChange={(event) => edit({ topic: event.target.value })} />
          </label>
        </div>
        <label className={`${label} block`} htmlFor="kb-title">
          <span className="block">{t(form.kind === "faq" ? "kb_question" : "kb_title")}</span>
          <input id="kb-title" className={`${field} w-full`} value={form.title} maxLength={KB_TITLE_MAX} disabled={busy} onChange={(event) => edit({ title: event.target.value })} />
        </label>
        <label className={`${label} block`} htmlFor="kb-body">
          <span className="block">{t(form.kind === "faq" ? "kb_answer" : "kb_text")}</span>
          <Textarea id="kb-body" rows={8} value={form.body} maxLength={KB_BODY_MAX} disabled={busy} onChange={(event) => edit({ body: event.target.value })} />
        </label>
        <p className={form.kind === "faq" ? hint : "hidden"}>{t("kb_faq_hint")}</p>
        <label className={`${label} block`} htmlFor="kb-keywords">
          <span className="block">{t("kb_keywords")}</span>
          <input id="kb-keywords" className={`${field} w-full`} value={form.keywords} maxLength={KB_KEYWORDS_MAX} disabled={busy} onChange={(event) => edit({ keywords: event.target.value })} />
        </label>
        <p className={hint}>{t("kb_keywords_hint")}</p>
        <div className="space-y-2">
          <label htmlFor="kb-approve" className="flex items-start gap-2 text-sm text-foreground">
            <input id="kb-approve" type="checkbox" className="mt-0.5 h-4 w-4" checked={form.approve} disabled={busy} onChange={(event) => set({ approve: event.target.checked })} />
            <span>{t("kb_approve")}</span>
          </label>
          <label htmlFor="kb-enabled" className="flex items-start gap-2 text-sm text-foreground">
            <input id="kb-enabled" type="checkbox" className="mt-0.5 h-4 w-4" checked={form.enabled} disabled={busy} onChange={(event) => set({ enabled: event.target.checked })} />
            <span>{t("kb_enable")}</span>
          </label>
        </div>
        <p className={hint}>{t("kb_approve_hint")}</p>
        <Button type="submit" size="sm" disabled={busy}><span>{t("save")}</span></Button>
      </form>

      <section className={detail ? card : "hidden"}>
        <h2 className="text-sm font-semibold text-foreground">{t("kb_history")}</h2>
        <ul className="mt-2 space-y-2">
          {(detail?.history ?? []).map((h) => (
            <li key={h.id} className="rounded-lg border border-border/60 bg-background/60 px-3 py-2 text-sm">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="font-medium text-foreground">{t(`kb_h_${h.action}`)}</span>
                <span className={hint}>{t("kb_version")} {h.version} · {fmt(h.at, lang)}</span>
                {h.actorId ? <Id value={h.actorId} /> : null}
              </div>
              <details className="mt-1">
                <summary className={`${hint} cursor-pointer`}>{h.title}</summary>
                <p className="mt-1 whitespace-pre-wrap break-words text-foreground">{h.body}</p>
              </details>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}

export function SupportKbArticlePage({ articleId }: { articleId: string }) {
  const { t } = useSup();
  const load = useServerFn(loadSupportKbFn);
  const isNew = articleId === "new";
  const q = useSupQuery(["kb", "article", articleId], () => load({ data: { id: articleId } }), !isNew);
  return (
    <Frame title={t(isNew ? "kb_new" : "kb_article")} intro={t("kb_article_intro")} back={<BackToKb t={t} />}>
      {isNew ? <Editor detail={null} t={t} /> : <Loaded q={q} t={t}>{(detail) => <Editor detail={detail} t={t} />}</Loaded>}
    </Frame>
  );
}
