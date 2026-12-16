// Operator workspace: own availability and workload, and five separate pages — new
// available requests, my requests, requests awaiting the customer, transfers and
// completed requests. Lists are filtered and paged on the server by the viewer's rights.
import { Link } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { toast } from "sonner";
import { Badge, Pager, card, chip, fmt, hint, link } from "@/components/admin/greeting-calendar/shared";
import { StatusBadge } from "@/components/support/SupportCenter";
import { listSupportDeskFn, setSupportAvailabilityFn } from "@/lib/support/admin.functions";
import { supStatus } from "@/lib/support/admin-model";
import { useSupportDesk } from "@/lib/support/desk";
import { useSupportLive } from "@/lib/support/live";
import { SUP_AVAILABILITY, SUP_QUEUES, deskTakes, type SupAvailability, type SupDesk, type SupQueue } from "@/lib/support/operators-model";
import { Back, Frame, Loaded, RequestRow, SUP_QUERY, supErrorText, useSup, useSupQuery, type SupPageProps, type Tr } from "./pages";

const countOf = (desk: SupDesk, queue: SupQueue): number =>
  queue === "new" ? desk.counts.fresh : queue === "mine" ? desk.counts.mine : queue === "waiting" ? desk.counts.waiting
    : queue === "transferred" ? desk.counts.transferred : desk.counts.done;

/** The operator's own status and workload. Requests are assigned automatically only to someone Online with this page open. */
function AvailabilityBar({ desk, t }: { desk: SupDesk; t: Tr }) {
  const client = useQueryClient();
  const save = useServerFn(setSupportAvailabilityFn);
  const [busy, setBusy] = useState(false);
  const operator = desk.operator;
  if (!operator?.active) return <p className={`${card} ${hint}`}>{t("av_not_operator")}</p>;
  const choose = async (status: SupAvailability) => {
    if (busy || status === operator.availability) return;
    setBusy(true);
    try {
      const result = await save({ data: { status } });
      if (!result.ok) toast.error(supErrorText(t, result.code));
    } catch { toast.error(t("action_failed")); } finally {
      setBusy(false);
      void client.invalidateQueries({ queryKey: [SUP_QUERY] });
    }
  };
  return (
    <section className={card}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className="text-sm font-semibold text-foreground">{t("av_label")}</span>
        <span className="flex flex-wrap items-center gap-1.5">
          {SUP_AVAILABILITY.map((status) => (
            <button key={status} type="button" disabled={busy} aria-pressed={operator.availability === status} className={chip(operator.availability === status)} onClick={() => void choose(status)}>
              {t(`av_${status}`)}
            </button>
          ))}
        </span>
        <span className="text-sm text-foreground">{t("load")}: <span className="font-semibold tabular-nums">{operator.load}</span> {t("of")} <span className="tabular-nums">{operator.limit}</span></span>
        <span className={`text-sm text-foreground ${operator.jobTitle ? "" : "hidden"}`}>{operator.displayName}{operator.jobTitle ? `, ${operator.jobTitle}` : ""}</span>
      </div>
      <p className={`${hint} mt-2`}>{t("av_hint")}</p>
    </section>
  );
}

export function SupportDeskPage({ queue, search, setSearch }: SupPageProps & { queue: SupQueue }) {
  const { t, lang } = useSup();
  const desk = useSupportDesk(true).data;
  const load = useServerFn(listSupportDeskFn);
  const page = search.page ?? 1;
  const q = useSupQuery(["desk-list", queue, page], () => load({ data: { queue, page } }));
  // New requests, replies, assignments and transfers appear without a manual refresh.
  const client = useQueryClient();
  const live = useSupportLive(null, true, () => void q.refetch());
  // A request given to or taken from this operator: the previous operator can no longer read
  // the request itself, so this private signal is what removes it from their list at once.
  useSupportLive(null, true, () => void client.invalidateQueries({ queryKey: [SUP_QUERY] }), "support_desk_signals");
  return (
    <Frame title={t("nav_desk")} intro={t("desk_intro")} back={<Back to="home" t={t} />} actions={<Badge tone={live ? "good" : "muted"}>{t(live ? "live_on" : "live_off")}</Badge>}>
      {desk?.staff && <AvailabilityBar desk={desk} t={t} />}
      <nav aria-label={t("nav_desk")} className="flex flex-wrap items-center gap-1.5">
        {SUP_QUEUES.map((value) => {
          const count = desk?.staff ? countOf(desk, value) : 0;
          const alert = desk?.staff && ((value === "new" && count > 0 && (deskTakes(desk) || desk.seesAll)) || (value === "mine" && desk.counts.unread > 0));
          return (
            <Link key={value} to="/admin/customer-support/desk/$queue" params={{ queue: value }} aria-current={queue === value ? "page" : undefined} className={`${chip(queue === value)} inline-flex items-center gap-1.5`}>
              <span>{t(`q_${value}`)}</span>
              <span className="tabular-nums">{count}</span>
              <span className={alert ? "h-2 w-2 rounded-full bg-destructive" : "hidden"} aria-hidden="true" />
              <span className={value === "mine" && desk?.staff && desk.counts.unread > 0 ? "rounded-full bg-destructive/10 px-1.5 text-[11px] font-medium text-destructive" : "hidden"}>
                {desk?.counts.unread ?? 0} {t("unread")}
              </span>
            </Link>
          );
        })}
      </nav>
      <Loaded q={q} t={t}>
        {(data) => (
          <>
            {data.page.rows.length === 0 ? <p className={`${card} ${hint}`}>{t("empty")}</p> : data.kind === "requests" ? (
              <ul className="space-y-3">{data.page.rows.map((r) => <RequestRow key={r.id} r={r} t={t} lang={lang} showUser={false} />)}</ul>
            ) : (
              <ul className="space-y-2">
                {data.page.rows.map((row) => (
                  <li key={row.id} className={card}>
                    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2">
                      {row.canOpen ? (
                        <Link to="/admin/customer-support/requests/$requestId" params={{ requestId: row.requestId }} className={`min-w-0 break-words text-sm font-medium ${link}`}>
                          {row.reference} · {row.subject}
                        </Link>
                      ) : <span className="min-w-0 break-words text-sm font-medium text-foreground">{row.reference} · {row.subject}</span>}
                      {row.status ? <StatusBadge status={supStatus(row.status)} /> : null}
                    </div>
                    <p className={`${hint} mt-1`}>
                      {t(row.incoming ? "tr_in" : "tr_out")} {row.otherName ?? t("none")} · {fmt(row.at, lang)}{row.canOpen ? "" : ` · ${t("tr_no_access")}`}
                    </p>
                  </li>
                ))}
              </ul>
            )}
            <Pager t={t} page={data.page.page} pageSize={data.page.pageSize} total={data.page.total} onPage={(next) => setSearch({ page: next > 1 ? next : undefined })} />
          </>
        )}
      </Loaded>
    </Frame>
  );
}
