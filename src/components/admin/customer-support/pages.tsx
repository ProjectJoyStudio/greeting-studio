// Customer Support administration: landing page, Customer Requests, Customer Search,
// the individual customer page and Support History. Lists are filtered and paged on
// the server; every read is authorized there.
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  Activity, ArrowLeft, BarChart3, BellRing, BookOpen, Gauge, Handshake, Headset, History, Inbox, Languages, ListChecks, MessagesSquare, Settings2, Smile, Sparkles,
  UserSearch, UsersRound,
} from "lucide-react";
import { toast } from "sonner";
import { Badge, F, Fields, Id, Pager, Tile, card, chip, field, fmt, hint, link, tiles } from "@/components/admin/greeting-calendar/shared";
import { StatusBadge } from "@/components/support/SupportCenter";
import { useI18n } from "@/lib/i18n";
import type { Lang } from "@/lib/i18n/types";
import {
  SUP_ALL_FILTERS, SUP_FILTERS, SUP_QUERY_KEY, type SupCode, type SupFilter, type SupHistoryRow, type SupPatch, type SupRequestRow, type SupResult, type SupSearch,
} from "@/lib/support/admin-model";
import {
  listSupportAdminRequestsFn, listSupportCustomersFn, listSupportHistoryFn, loadSupportCustomerFn, loadSupportOverviewFn,
} from "@/lib/support/admin.functions";
import { useSupportDesk } from "@/lib/support/desk";
import { useSupportLive } from "@/lib/support/live";
import { SUPPORT_LANGS, type SupportLang } from "@/lib/support/model";
import { deskCan, deskTakes } from "@/lib/support/operators-model";
import { loadSupportAlertsFn } from "@/lib/support/stats.functions";
import { setSupportLanguageFn } from "@/lib/support/translation.functions";
import { SUPPORT_LANG_NAMES } from "@/lib/support/translation-model";
import { cs, sectionName } from "./i18n";

export type Tr = (key: string) => string;
export type SupPageProps = { search: SupSearch; setSearch: (patch: SupPatch) => void };
export const SUP_QUERY = SUP_QUERY_KEY;

export function useSup(): { t: Tr; lang: Lang } {
  const { lang } = useI18n();
  const t = useCallback((key: string) => cs(lang as Lang, key), [lang]);
  return { t, lang: lang as Lang };
}

/** What a refused support action means, in the viewer's language. */
export function supErrorText(t: Tr, code: SupCode): string {
  const key: Record<SupCode, string> = {
    forbidden: "forbidden", unavailable: "action_failed", closed: "closed_note", invalid: "err_invalid", not_found: "not_found",
    taken: "err_taken", limit: "err_limit", not_assigned: "err_not_assigned", not_operator: "err_not_operator",
    no_account: "err_no_account", target: "err_target", disabled: "as_off", not_open: "as_editor_closed",
  };
  return t(key[code]);
}

const backClass = "inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground";
export function Back({ to, t }: { to: "home" | "requests" | "customers" | "desk" | "operators" | "chat" | "performance"; t: Tr }) {
  const label = <><ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" /> <span>{t(`back_${to}`)}</span></>;
  if (to === "requests") return <Link to="/admin/customer-support/requests" className={backClass}>{label}</Link>;
  if (to === "customers") return <Link to="/admin/customer-support/customers" className={backClass}>{label}</Link>;
  if (to === "desk") return <Link to="/admin/customer-support/desk/$queue" params={{ queue: "mine" }} className={backClass}>{label}</Link>;
  if (to === "operators") return <Link to="/admin/customer-support/operators" className={backClass}>{label}</Link>;
  if (to === "chat") return <Link to="/admin/customer-support/chat" className={backClass}>{label}</Link>;
  if (to === "performance") return <Link to="/admin/customer-support/performance" className={backClass}>{label}</Link>;
  return <Link to="/admin/customer-support" className={backClass}>{label}</Link>;
}

/**
 * In-app notice of new internal staff messages, on every support page. One small live
 * signal per changed conversation (only for its participants) refreshes the counters and
 * the open chat; outside the chat pages a rising counter is announced once.
 */
function ChatNotifier({ quiet }: { quiet: boolean }) {
  const { t } = useSup();
  const client = useQueryClient();
  const navigate = useNavigate();
  const desk = useSupportDesk(true).data;
  const allowed = deskCan(desk, "internal_chat");
  useSupportLive(null, allowed, () => {
    void client.invalidateQueries({ queryKey: [SUP_QUERY, "desk"] });
    void client.invalidateQueries({ queryKey: [SUP_QUERY, "chat"] });
  }, "support_chats");
  const unread = allowed ? desk?.counts.chat ?? 0 : 0;
  const known = useRef<number | null>(null);
  useEffect(() => {
    if (!desk) return;
    if (known.current !== null && unread > known.current && !quiet) {
      toast(t("chat_new"), { action: { label: t("chat_open"), onClick: () => void navigate({ to: "/admin/customer-support/chat" }) } });
    }
    known.current = unread;
  }, [desk, unread, quiet, t, navigate]);
  return null;
}

export function Frame({ title, intro, back, actions, chat = false, children }: {
  title: string; intro?: string; back?: ReactNode; actions?: ReactNode;
  /** An internal chat page: new messages appear in place, so they are not announced. */
  chat?: boolean; children: ReactNode;
}) {
  return (
    <div className="mx-auto w-full max-w-6xl space-y-4">
      <ChatNotifier quiet={chat} />
      {back}
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3">
        <div className="min-w-0">
          <h1 className="font-[Fraunces] text-2xl font-semibold text-foreground">{title}</h1>
          <p className={intro ? `${hint} mt-1 max-w-3xl` : "hidden"}>{intro ?? ""}</p>
        </div>
        {actions}
      </div>
      {children}
    </div>
  );
}

export function useSupQuery<T>(key: readonly unknown[], run: () => Promise<SupResult<T>>, enabled = true) {
  return useQuery({ queryKey: [SUP_QUERY, ...key], queryFn: run, staleTime: 10_000, retry: false, enabled });
}

export function Loaded<T>({ q, t, children }: { q: UseQueryResult<SupResult<T>>; t: Tr; children: (data: T) => ReactNode }) {
  if (q.isPending) return <p className={hint}>{t("loading")}</p>;
  const result = q.data;
  if (!result || !result.ok) {
    const code = result && !result.ok ? result.code : "unavailable";
    return (
      <div role="alert" className={`${card} text-sm text-destructive`}>
        <p>{t(code === "forbidden" ? "forbidden" : code === "not_found" ? "not_found" : "unavailable")}</p>
        <button type="button" className="mt-2 rounded-md border border-border/60 bg-background px-3 py-1.5 text-xs text-foreground" onClick={() => void q.refetch()}>
          {t("retry")}
        </button>
      </div>
    );
  }
  return <>{children(result.data)}</>;
}

function SearchBox({ t, search, setSearch }: SupPageProps & { t: Tr }) {
  const [value, setValue] = useState(search.q ?? "");
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setSearch({ q: value.trim() || undefined, page: undefined });
  };
  return (
    <form onSubmit={submit} className="space-y-1">
      <div className="flex flex-wrap items-center gap-2">
        <input
          value={value} onChange={(event) => setValue(event.target.value)} maxLength={60} placeholder={t("search_ph")} aria-label={t("search_ph")}
          className={`${field} min-w-0 flex-1 sm:max-w-md`}
        />
        <button type="submit" className="h-9 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground">{t("search")}</button>
        <button type="button" className={search.q ? "h-9 rounded-md border border-border/60 bg-background px-3 text-sm text-foreground" : "hidden"}
          onClick={() => { setValue(""); setSearch({ q: undefined, page: undefined }); }}>{t("clear")}</button>
      </div>
      <p className={hint}>{t("search_hint")}</p>
    </form>
  );
}

export function UserLink({ userId }: { userId: string }) {
  return <Link to="/admin/customer-support/customers/$userId" params={{ userId }} className={link}><Id value={userId} /></Link>;
}

/** One request in a list, with the context recorded when it was opened. */
export function RequestRow({ r, t, lang, showUser = true }: { r: SupRequestRow; t: Tr; lang: Lang; showUser?: boolean }) {
  const none = t("none");
  return (
    <li className={card}>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2">
        <Link to="/admin/customer-support/requests/$requestId" params={{ requestId: r.id }} className={`min-w-0 break-words text-sm font-medium ${link}`}>
          {r.reference} · {r.subject}
        </Link>
        <span className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
          {r.staffUnread > 0 && <Badge tone="bad">{r.staffUnread} {t("unread")}</Badge>}
          {r.priority !== "normal" && <Badge tone={r.priority === "low" ? "muted" : "warn"}>{t(`pr_${r.priority}`)}</Badge>}
          {r.aiState !== "none" && <Badge tone={r.aiState === "active" ? "good" : "muted"}>{t(r.aiState === "active" ? "ai_badge_active" : "ai_badge_handed")}</Badge>}
          <StatusBadge status={r.status} />
        </span>
      </div>
      {r.preview && <p className={`${hint} mt-1 truncate`}>{r.preview}</p>}
      <Fields>
        {showUser && <F label={t("user_id")}><UserLink userId={r.userId} /></F>}
        <F label={t("last_activity")}>{fmt(r.lastMessageAt, lang) ?? none}</F>
        <F label={t("created")}>{fmt(r.createdAt, lang) ?? none}</F>
        <F label={t("messages")}>{r.messageCount}</F>
        <F label={t("language")}>{r.language.toUpperCase()}</F>
        <F label={t("section")}>{sectionName(lang, r.section) ?? none}</F>
        <F label={t("assignee")}>{r.assignedTo ? (r.assigneeName ?? <Id value={r.assignedTo} />) : t("unassigned")}</F>
        {r.projectId && <F label={t("project")}><Id value={r.projectId} /></F>}
        {r.orderId && <F label={t("order")}><Id value={r.orderId} /></F>}
        {r.generationId && <F label={t("generation")}><Id value={r.generationId} /></F>}
        {r.errorReference && <F label={t("error_ref")}><Id value={r.errorReference} /></F>}
      </Fields>
    </li>
  );
}

/** Landing page. What it offers follows the viewer's own rights; every page behind it is checked again on the server. */
export function SupportAdminHome() {
  const { t } = useSup();
  const client = useQueryClient();
  const desk = useSupportDesk(true).data;
  const load = useServerFn(loadSupportOverviewFn);
  const saveLanguage = useServerFn(setSupportLanguageFn);
  const [savingLanguage, setSavingLanguage] = useState(false);
  const chooseLanguage = async (language: SupportLang) => {
    if (savingLanguage) return;
    setSavingLanguage(true);
    try {
      const result = await saveLanguage({ data: { language } });
      if (!result.ok) toast.error(supErrorText(t, result.code));
    } catch { toast.error(t("action_failed")); } finally {
      setSavingLanguage(false);
      void client.invalidateQueries({ queryKey: [SUP_QUERY] });
    }
  };
  const all = Boolean(desk?.seesAll);
  const q = useSupQuery(["overview"], () => load(), all);
  // Alerts are computed when this page is opened; nothing polls for them in the background.
  const loadAlerts = useServerFn(loadSupportAlertsFn);
  const alerts = useSupQuery(["alerts"], () => loadAlerts(), deskCan(desk, "view_statistics"));
  const alertCount = alerts.data?.ok ? alerts.data.data.alerts.length : 0;
  const icon = "h-5 w-5";
  const o = q.data?.ok ? q.data.data : null;
  if (!desk) return <Frame title={t("title")}><p className={hint}>{t("loading")}</p></Frame>;
  if (!desk.staff) return <Frame title={t("title")}><p role="alert" className={`${card} text-sm text-destructive`}>{t("forbidden")}</p></Frame>;
  return (
    <Frame title={t("title")} intro={t("intro")}>
      <div className={tiles}>
        <Tile label={t("q_new")} value={desk.counts.fresh} {...(desk.counts.fresh > 0 ? { tone: "warn" as const } : {})} />
        {deskTakes(desk) && <Tile label={t("q_mine")} value={desk.counts.mine} />}
        {deskTakes(desk) && <Tile label={t("unread_mine")} value={desk.counts.unread} {...(desk.counts.unread > 0 ? { tone: "warn" as const } : {})} />}
        {o && <Tile label={t("ov_new")} value={o.fresh} {...(o.fresh > 0 ? { tone: "warn" as const } : {})} />}
        {o && <Tile label={t("ov_unread")} value={o.unread} {...(o.unread > 0 ? { tone: "warn" as const } : {})} />}
        {o && <Tile label={t("ov_active")} value={o.active} />}
        {o && <Tile label={t("ov_waiting")} value={o.waiting} />}
        {o && <Tile label={t("ov_done")} value={o.done} />}
      </div>
      <nav aria-label={t("title")} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <Link to="/admin/customer-support/desk/$queue" params={{ queue: deskTakes(desk) ? "mine" : "new" }}>
          <NavCard icon={<Headset className={icon} />} title={t("nav_desk")} text={t("nav_desk_text")} />
        </Link>
        {all && <Link to="/admin/customer-support/requests"><NavCard icon={<Inbox className={icon} />} title={t("nav_requests")} text={t("nav_requests_text")} /></Link>}
        {deskCan(desk, "internal_chat") && (
          <Link to="/admin/customer-support/chat">
            <NavCard icon={<MessagesSquare className={icon} />} title={t("nav_chat")} text={t("nav_chat_text")} count={desk.counts.chat} />
          </Link>
        )}
        {(all || deskCan(desk, "view_customer_history") || deskCan(desk, "view_all_customers")) && (
          <Link to="/admin/customer-support/customers"><NavCard icon={<UserSearch className={icon} />} title={t("nav_customers")} text={t("nav_customers_text")} /></Link>
        )}
        {all && <Link to="/admin/customer-support/history"><NavCard icon={<History className={icon} />} title={t("nav_history")} text={t("nav_history_text")} /></Link>}
        {desk.superAdmin && (
          <Link to="/admin/customer-support/operators"><NavCard icon={<UsersRound className={icon} />} title={t("nav_operators")} text={t("nav_operators_text")} /></Link>
        )}
        {desk.admin && (
          <Link to="/admin/customer-support/assistance"><NavCard icon={<Handshake className={icon} />} title={t("nav_assist")} text={t("nav_assist_text")} /></Link>
        )}
        {desk.admin && (
          <Link to="/admin/customer-support/translation"><NavCard icon={<Languages className={icon} />} title={t("nav_translation")} text={t("nav_translation_text")} /></Link>
        )}
        {deskCan(desk, "knowledge_base") && (
          <Link to="/admin/customer-support/knowledge"><NavCard icon={<BookOpen className={icon} />} title={t("nav_kb")} text={t("nav_kb_text")} /></Link>
        )}
        {desk.admin && (
          <Link to="/admin/customer-support/ai"><NavCard icon={<Sparkles className={icon} />} title={t("nav_ai")} text={t("nav_ai_text")} count={desk.counts.ai} /></Link>
        )}
      </nav>
      <nav aria-label={t("nav_control")} className={deskCan(desk, "view_statistics") || desk.admin ? "space-y-2" : "hidden"}>
        <h2 className="text-sm font-semibold text-foreground">{t("nav_control")}</h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {deskCan(desk, "view_statistics") && (
            <>
              <Link to="/admin/customer-support/statistics"><NavCard icon={<BarChart3 className={icon} />} title={t("nav_stats")} text={t("nav_stats_text")} /></Link>
              <Link to="/admin/customer-support/monitoring"><NavCard icon={<Activity className={icon} />} title={t("nav_monitor")} text={t("nav_monitor_text")} /></Link>
              <Link to="/admin/customer-support/performance"><NavCard icon={<Gauge className={icon} />} title={t("nav_performance")} text={t("nav_performance_text")} /></Link>
              <Link to="/admin/customer-support/satisfaction"><NavCard icon={<Smile className={icon} />} title={t("nav_satisfaction")} text={t("nav_satisfaction_text")} /></Link>
              <Link to="/admin/customer-support/alerts"><NavCard icon={<BellRing className={icon} />} title={t("nav_alerts")} text={t("nav_alerts_text")} count={alertCount} /></Link>
            </>
          )}
          {desk.admin && (
            <>
              <Link to="/admin/customer-support/actions"><NavCard icon={<ListChecks className={icon} />} title={t("nav_actions")} text={t("nav_actions_text")} /></Link>
              <Link to="/admin/customer-support/settings"><NavCard icon={<Settings2 className={icon} />} title={t("nav_settings")} text={t("nav_settings_text")} /></Link>
            </>
          )}
        </div>
      </nav>
      <section className={card}>
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor="support-working-language" className="text-sm font-semibold text-foreground">{t("tr_my_language")}</label>
          <select id="support-working-language" className={field} value={desk.language} disabled={savingLanguage}
            onChange={(event) => void chooseLanguage(event.target.value as SupportLang)}>
            {SUPPORT_LANGS.map((code) => <option key={code} value={code}>{SUPPORT_LANG_NAMES[code]}</option>)}
          </select>
        </div>
        <p className={`${hint} mt-2`}>{t("tr_my_language_hint")}</p>
      </section>
    </Frame>
  );
}

function NavCard({ icon, title, text, count = 0 }: { icon: ReactNode; title: string; text: string; count?: number }) {
  return (
    <div className={`${card} flex h-full items-start gap-3 transition hover:border-primary/60`}>
      <span className="shrink-0 rounded-lg bg-primary/10 p-2 text-primary">{icon}</span>
      <span className="min-w-0">
        <span className="block text-sm font-semibold text-foreground">{title}</span>
        <span className={`${hint} mt-0.5 block`}>{text}</span>
      </span>
      <span className={count > 0 ? "ml-auto shrink-0 rounded-full bg-destructive px-1.5 py-0.5 text-[11px] font-medium leading-none text-white" : "hidden"}>{count > 99 ? "99+" : count}</span>
    </div>
  );
}

const filterOf = (search: SupSearch): SupFilter =>
  (SUP_ALL_FILTERS as readonly string[]).includes(search.filter ?? "") ? (search.filter as SupFilter) : (search.q ? "all" : "active");

export function SupportRequestsPage({ search, setSearch }: SupPageProps) {
  const { t, lang } = useSup();
  const load = useServerFn(listSupportAdminRequestsFn);
  const filter = filterOf(search);
  const page = search.page ?? 1;
  const q = useSupQuery(["requests", filter, search.q ?? "", page], () => load({ data: { filter, page, ...(search.q ? { q: search.q } : {}) } }));
  // New requests, replies and status changes appear without a manual refresh.
  const live = useSupportLive(null, true, () => void q.refetch());
  return (
    <Frame title={t("nav_requests")} back={<Back to="home" t={t} />} actions={<Badge tone={live ? "good" : "muted"}>{t(live ? "live_on" : "live_off")}</Badge>}>
      <div className="flex flex-wrap items-center gap-1.5">
        {/* A filter opened from a statistics counter is shown only while it is selected. */}
        {[...SUP_FILTERS, ...((SUP_FILTERS as readonly string[]).includes(filter) ? [] : [filter])].map((value) => (
          <button key={value} type="button" aria-pressed={filter === value} className={chip(filter === value)} onClick={() => setSearch({ filter: value, page: undefined })}>
            {t(`f_${value}`)}
          </button>
        ))}
      </div>
      <SearchBox t={t} search={search} setSearch={setSearch} />
      <Loaded q={q} t={t}>
        {(data) => (
          <>
            {data.rows.length === 0 ? <p className={`${card} ${hint}`}>{t("empty")}</p> : (
              <ul className="space-y-3">{data.rows.map((r) => <RequestRow key={r.id} r={r} t={t} lang={lang} />)}</ul>
            )}
            <Pager t={t} page={data.page} pageSize={data.pageSize} total={data.total} onPage={(next) => setSearch({ page: next > 1 ? next : undefined })} />
          </>
        )}
      </Loaded>
    </Frame>
  );
}

export function SupportCustomersPage({ search, setSearch }: SupPageProps) {
  const { t, lang } = useSup();
  const load = useServerFn(listSupportCustomersFn);
  const page = search.page ?? 1;
  const q = useSupQuery(["customers", search.q ?? "", page], () => load({ data: { page, ...(search.q ? { q: search.q } : {}) } }));
  return (
    <Frame title={t("nav_customers")} intro={t("nav_customers_text")} back={<Back to="home" t={t} />}>
      <SearchBox t={t} search={search} setSearch={setSearch} />
      <Loaded q={q} t={t}>
        {(data) => (
          <>
            {data.rows.length === 0 ? <p className={`${card} ${hint}`}>{t("empty")}</p> : (
              <ul className="space-y-3">
                {data.rows.map((c) => (
                  <li key={c.userId} className={card}>
                    <div className="flex flex-wrap items-center gap-2">
                      <UserLink userId={c.userId} />
                      {c.unread > 0 && <Badge tone="bad">{c.unread} {t("unread")}</Badge>}
                    </div>
                    <Fields>
                      <F label={t("requests")}>{c.requests}</F>
                      <F label={t("active_count")}>{c.active}</F>
                      <F label={t("last_activity")}>{fmt(c.lastAt, lang) ?? t("none")}</F>
                      <F label={t("language")}>{c.language ? c.language.toUpperCase() : t("none")}</F>
                    </Fields>
                  </li>
                ))}
              </ul>
            )}
            <Pager t={t} page={data.page} pageSize={data.pageSize} total={data.total} onPage={(next) => setSearch({ page: next > 1 ? next : undefined })} />
          </>
        )}
      </Loaded>
    </Frame>
  );
}

export function SupportCustomerPage({ userId, search, setSearch }: SupPageProps & { userId: string }) {
  const { t, lang } = useSup();
  const load = useServerFn(loadSupportCustomerFn);
  const page = search.page ?? 1;
  const q = useSupQuery(["customer", userId, page], () => load({ data: { userId, page } }));
  const none = t("none");
  return (
    <Frame title={t("cust_title")} intro={t("cust_intro")} back={<Back to="customers" t={t} />}>
      <Loaded q={q} t={t}>
        {(c) => (
          <>
            <section className={card}>
              <h2 className="text-sm font-semibold text-foreground">{t("account")}</h2>
              <Fields>
                <F label={t("user_id")}><Id value={c.userId} /></F>
                <F label={t("language")}>{(c.profile?.language ?? c.requests.rows[0]?.language ?? none).toUpperCase()}</F>
                <F label={t("display_name")}>{c.profile?.displayName ?? none}</F>
                <F label={t("account_status")}>{c.profile?.accountStatus ?? none}</F>
                <F label={t("registered")}>{fmt(c.profile?.registeredAt, lang) ?? none}</F>
              </Fields>
            </section>
            <section className="space-y-3">
              <h2 className="text-sm font-semibold text-foreground">{t("cust_requests")}</h2>
              {c.requests.rows.length === 0 ? <p className={`${card} ${hint}`}>{t("empty")}</p> : (
                <ul className="space-y-3">{c.requests.rows.map((r) => <RequestRow key={r.id} r={r} t={t} lang={lang} showUser={false} />)}</ul>
              )}
              <Pager t={t} page={c.requests.page} pageSize={c.requests.pageSize} total={c.requests.total} onPage={(next) => setSearch({ page: next > 1 ? next : undefined })} />
            </section>
            <section className={card}>
              <h2 className="text-sm font-semibold text-foreground">{t("projects")}</h2>
              {c.projects === null ? <p className={`${hint} mt-2`}>{t("no_projects_perm")}</p>
                : c.projects.length === 0 ? <p className={`${hint} mt-2`}>{t("projects_empty")}</p> : (
                <ul className="mt-2 space-y-2">
                  {c.projects.map((p) => (
                    <li key={p.id} className="rounded-lg border border-border/60 bg-background/60 px-3 py-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <Id value={p.id} />
                        <Badge tone="muted">{sectionName(lang, p.section) ?? p.section}</Badge>
                        {p.deleted && <Badge tone="warn">{t("proj_deleted")}</Badge>}
                      </div>
                      <p className={`${hint} mt-1`}>
                        {p.found ? `${t("status")}: ${p.status ?? none} · ${t("created")}: ${fmt(p.createdAt, lang) ?? none}` : t("proj_missing")}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </>
        )}
      </Loaded>
    </Frame>
  );
}

/** One status change: who, when, from what to what. */
export function HistoryLine({ h, t, lang, withRequest }: { h: SupHistoryRow; t: Tr; lang: Lang; withRequest: boolean }) {
  const { t: site } = useI18n();
  const actor = t(h.actorType === "customer" ? "actor_customer" : h.actorType === "operator" ? "actor_operator" : h.actorType === "assistant" ? "actor_assistant" : "actor_system");
  return (
    <li className="rounded-lg border border-border/60 bg-background/60 px-3 py-2 text-sm">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        {withRequest && h.reference && (
          <Link to="/admin/customer-support/requests/$requestId" params={{ requestId: h.requestId }} className={`font-medium ${link}`}>{h.reference}</Link>
        )}
        <span className="text-foreground">
          {h.from ? `${site(`support_status_${h.from}`)} → ` : `${t("hist_created")} → `}{site(`support_status_${h.to}`)}
        </span>
        <span className={hint}>{fmt(h.at, lang)}</span>
      </div>
      <p className={`${hint} mt-0.5`}>
        {actor}{h.actorId ? <> · <Id value={h.actorId} /></> : null}
      </p>
    </li>
  );
}

export function SupportHistoryPage({ search, setSearch }: SupPageProps) {
  const { t, lang } = useSup();
  const load = useServerFn(listSupportHistoryFn);
  const page = search.page ?? 1;
  const q = useSupQuery(["history", search.q ?? "", page], () => load({ data: { page, ...(search.q ? { q: search.q } : {}) } }));
  return (
    <Frame title={t("nav_history")} intro={t("hist_intro")} back={<Back to="home" t={t} />}>
      <SearchBox t={t} search={search} setSearch={setSearch} />
      <Loaded q={q} t={t}>
        {(data) => (
          <>
            {data.rows.length === 0 ? <p className={`${card} ${hint}`}>{t("empty")}</p> : (
              <ul className="space-y-2">{data.rows.map((h) => <HistoryLine key={h.id} h={h} t={t} lang={lang} withRequest />)}</ul>
            )}
            <Pager t={t} page={data.page} pageSize={data.pageSize} total={data.total} onPage={(next) => setSearch({ page: next > 1 ? next : undefined })} />
          </>
        )}
      </Loaded>
    </Frame>
  );
}
