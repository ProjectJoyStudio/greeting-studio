// Operators and Permissions (Super Admin): the automatic assignment switch, the list
// of operators with availability and workload, and one operator's page with names,
// job title, individual permissions, products, personal limit and management history.
import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Badge, F, Fields, Id, card, field, fmt, hint, link } from "@/components/admin/greeting-calendar/shared";
import { Button } from "@/components/ui/button";
import { SUP_UUID } from "@/lib/support/admin-model";
import { listSupportOperatorsFn, loadSupportOperatorFn, saveSupportOperatorFn, saveSupportSettingsFn } from "@/lib/support/admin.functions";
import {
  SUP_DISPLAY_MAX, SUP_LIMIT_MAX, SUP_NAME_MAX, SUP_PERMS, SUP_SECTIONS,
  type SupOperator, type SupOperatorDetail, type SupOperatorsPage, type SupPerm,
} from "@/lib/support/operators-model";
import type { Lang } from "@/lib/i18n/types";
import { sectionName } from "./i18n";
import { Back, Frame, Loaded, SUP_QUERY, supErrorText, useSup, useSupQuery, type Tr } from "./pages";

const check = "flex items-start gap-2 text-sm text-foreground";
const box = "mt-0.5 h-4 w-4 shrink-0 accent-[var(--primary)]";
const label = "block text-xs text-muted-foreground";

function AvailabilityBadge({ o, t }: { o: SupOperator; t: Tr }) {
  if (!o.active) return <Badge tone="muted">{t("st_inactive")}</Badge>;
  const away = o.availability !== "offline" && !o.connected;
  return <Badge tone={o.availability === "online" && !away ? "good" : o.availability === "offline" || away ? "muted" : "warn"}>
    {t(`av_${o.availability}`)}{away ? ` (${t("av_disconnected")})` : ""}
  </Badge>;
}

function SettingsCard({ data, t }: { data: SupOperatorsPage; t: Tr }) {
  const client = useQueryClient();
  const save = useServerFn(saveSupportSettingsFn);
  const [auto, setAuto] = useState(data.autoAssign);
  const [max, setMax] = useState(String(data.defaultMax));
  const [busy, setBusy] = useState(false);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const defaultMax = Number(max);
    if (busy) return;
    if (!Number.isInteger(defaultMax) || defaultMax < 1 || defaultMax > SUP_LIMIT_MAX) { toast.error(t("err_invalid")); return; }
    setBusy(true);
    try {
      const result = await save({ data: { autoAssign: auto, defaultMax } });
      if (result.ok) toast.success(t("saved")); else toast.error(supErrorText(t, result.code));
    } catch { toast.error(t("action_failed")); } finally {
      setBusy(false);
      void client.invalidateQueries({ queryKey: [SUP_QUERY] });
    }
  };
  return (
    <form onSubmit={(event) => void submit(event)} className={`${card} space-y-3`}>
      <h2 className="text-sm font-semibold text-foreground">{t("ops_settings")}</h2>
      <label className={check}>
        <input type="checkbox" className={box} checked={auto} disabled={busy} onChange={(event) => setAuto(event.target.checked)} />
        <span><span className="block">{t("auto_assign")}</span><span className={`${hint} block`}>{t("auto_assign_hint")}</span></span>
      </label>
      <label className="block">
        <span className={label}>{t("default_max")}</span>
        <input type="number" min={1} max={SUP_LIMIT_MAX} step={1} value={max} disabled={busy} onChange={(event) => setMax(event.target.value)} className={`${field} mt-1 w-28`} />
      </label>
      <Button type="submit" size="sm" disabled={busy}><span>{t("save")}</span></Button>
    </form>
  );
}

function AppointCard({ t }: { t: Tr }) {
  const navigate = useNavigate();
  const [value, setValue] = useState("");
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const userId = value.trim().toLowerCase();
    if (!SUP_UUID.test(userId)) { toast.error(t("err_invalid")); return; }
    void navigate({ to: "/admin/customer-support/operators/$userId", params: { userId } });
  };
  return (
    <form onSubmit={submit} className={`${card} space-y-2`}>
      <h2 className="text-sm font-semibold text-foreground">{t("ops_appoint")}</h2>
      <div className="flex flex-wrap items-center gap-2">
        <input value={value} onChange={(event) => setValue(event.target.value)} maxLength={36} placeholder={t("user_id")} aria-label={t("user_id")} className={`${field} min-w-0 flex-1 sm:max-w-md`} />
        <Button type="submit" size="sm"><span>{t("ops_continue")}</span></Button>
      </div>
      <p className={hint}>{t("ops_user_hint")}</p>
    </form>
  );
}

export function SupportOperatorsPage() {
  const { t, lang } = useSup();
  const load = useServerFn(listSupportOperatorsFn);
  const q = useSupQuery(["operators"], () => load());
  return (
    <Frame title={t("nav_operators")} intro={t("ops_intro")} back={<Back to="home" t={t} />}>
      <Loaded q={q} t={t}>
        {(data) => (
          <>
            <SettingsCard key={`${data.autoAssign}-${data.defaultMax}`} data={data} t={t} />
            <AppointCard t={t} />
            <section className="space-y-3">
              <h2 className="text-sm font-semibold text-foreground">{t("ops_list")} · {data.operators.length}</h2>
              {data.operators.length === 0 ? <p className={`${card} ${hint}`}>{t("ops_none")}</p> : (
                <ul className="space-y-3">
                  {data.operators.map((o) => (
                    <li key={o.userId} className={card}>
                      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2">
                        <Link to="/admin/customer-support/operators/$userId" params={{ userId: o.userId }} className={`min-w-0 break-words text-sm font-medium ${link}`}>
                          {o.displayName}{o.jobTitle ? ` · ${o.jobTitle}` : ""}
                        </Link>
                        <AvailabilityBadge o={o} t={t} />
                      </div>
                      <Fields>
                        <F label={t("employee_name")}>{o.employeeName}</F>
                        <F label={t("user_id")}><Id value={o.userId} /></F>
                        <F label={t("load")}>{o.assigned} {t("of")} {o.limit}</F>
                        <F label={t("active_now")}>{o.activeNow}</F>
                        <F label={t("last_seen")}>{fmt(o.lastSeenAt, lang) ?? t("none")}</F>
                        <F label={t("permissions")}>{o.permissions.length} / {SUP_PERMS.length}</F>
                        <F label={t("products")}>{productsText(o.products, lang, t)}</F>
                      </Fields>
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

const productsText = (products: string[], lang: Lang, t: Tr): string =>
  products.length ? products.map((code) => sectionName(lang, code) ?? code).join(", ") : t("all_products");

function toggled<T>(list: T[], item: T, on: boolean): T[] {
  return on ? (list.includes(item) ? list : [...list, item]) : list.filter((entry) => entry !== item);
}

function OperatorForm({ userId, detail, t, lang }: { userId: string; detail: SupOperatorDetail; t: Tr; lang: Lang }) {
  const client = useQueryClient();
  const save = useServerFn(saveSupportOperatorFn);
  const o = detail.operator;
  const [employeeName, setEmployeeName] = useState(o?.employeeName ?? "");
  const [displayName, setDisplayName] = useState(o?.displayName ?? "");
  const [jobTitle, setJobTitle] = useState(o?.jobTitle ?? "");
  const [permissions, setPermissions] = useState<SupPerm[]>(o?.permissions ?? []);
  const [products, setProducts] = useState<string[]>(o?.products ?? []);
  const [max, setMax] = useState(o?.maxActive ? String(o.maxActive) : "");
  const [active, setActive] = useState(o?.active ?? true);
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const maxActive = max.trim() === "" ? null : Number(max);
    if (!employeeName.trim() || !displayName.trim() || (maxActive !== null && (!Number.isInteger(maxActive) || maxActive < 1 || maxActive > SUP_LIMIT_MAX))) {
      toast.error(t("err_invalid"));
      return;
    }
    setBusy(true);
    try {
      const result = await save({ data: { userId, employeeName, displayName, jobTitle, permissions, products, maxActive, active } });
      if (result.ok) toast.success(result.data.released > 0 ? `${t("saved")} ${t("ops_released")} ${result.data.released}` : t("saved"));
      else toast.error(supErrorText(t, result.code));
    } catch { toast.error(t("action_failed")); } finally {
      setBusy(false);
      void client.invalidateQueries({ queryKey: [SUP_QUERY] });
    }
  };

  return (
    <form onSubmit={(event) => void submit(event)} className={`${card} space-y-4`}>
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-sm font-semibold text-foreground">{o ? t("ops_edit") : t("ops_new")}</h2>
        {o && <AvailabilityBadge o={o} t={t} />}
        <Id value={userId} />
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <label className="block"><span className={label}>{t("employee_name")}</span>
          <input value={employeeName} maxLength={SUP_NAME_MAX} required disabled={busy} onChange={(event) => setEmployeeName(event.target.value)} className={`${field} mt-1 w-full`} /></label>
        <label className="block"><span className={label}>{t("display_name_op")}</span>
          <input value={displayName} maxLength={SUP_DISPLAY_MAX} required disabled={busy} onChange={(event) => setDisplayName(event.target.value)} className={`${field} mt-1 w-full`} /></label>
        <label className="block"><span className={label}>{t("job_title")}</span>
          <input value={jobTitle} maxLength={SUP_NAME_MAX} disabled={busy} onChange={(event) => setJobTitle(event.target.value)} className={`${field} mt-1 w-full`} /></label>
      </div>
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium text-foreground">{t("permissions")}</legend>
        <p className={hint}>{t("perm_hint")}</p>
        <div className="grid gap-2 sm:grid-cols-2">
          {SUP_PERMS.map((perm) => (
            <label key={perm} className={check}>
              <input type="checkbox" className={box} checked={permissions.includes(perm)} disabled={busy} onChange={(event) => setPermissions(toggled(permissions, perm, event.target.checked))} />
              <span>{t(`perm_${perm}`)}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium text-foreground">{t("products")}</legend>
        <p className={hint}>{t("products_hint")}</p>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {SUP_SECTIONS.map((code) => (
            <label key={code} className={check}>
              <input type="checkbox" className={box} checked={products.includes(code)} disabled={busy} onChange={(event) => setProducts(toggled(products, code, event.target.checked))} />
              <span>{sectionName(lang, code)}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <label className="block">
        <span className={label}>{t("max_active")}</span>
        <input type="number" min={1} max={SUP_LIMIT_MAX} step={1} value={max} placeholder={String(detail.defaultMax)} disabled={busy} onChange={(event) => setMax(event.target.value)} className={`${field} mt-1 w-28`} />
        <span className={`${hint} ml-2`}>{t("max_active_hint")}: {detail.defaultMax}</span>
      </label>
      <label className={check}>
        <input type="checkbox" className={box} checked={active} disabled={busy} onChange={(event) => setActive(event.target.checked)} />
        <span><span className="block">{t("op_active")}</span><span className={`${hint} block`}>{t("op_active_hint")}</span></span>
      </label>
      <Button type="submit" size="sm" disabled={busy}><span>{t("save")}</span></Button>
    </form>
  );
}

export function SupportOperatorPage({ userId }: { userId: string }) {
  const { t, lang } = useSup();
  const load = useServerFn(loadSupportOperatorFn);
  const q = useSupQuery(["operator", userId], () => load({ data: { userId } }));
  return (
    <Frame title={t("nav_operators")} back={<Back to="operators" t={t} />}>
      <Loaded q={q} t={t}>
        {(detail) => (
          <>
            <OperatorForm key={detail.events[0]?.id ?? "new"} userId={userId} detail={detail} t={t} lang={lang} />
            <section className={detail.operator ? card : "hidden"}>
              <h2 className="text-sm font-semibold text-foreground">{t("ops_history")}</h2>
              <Fields>
                <F label={t("created")}>{fmt(detail.operator?.createdAt, lang) ?? t("none")}</F>
                <F label={t("load")}>{detail.operator?.assigned ?? 0} {t("of")} {detail.operator?.limit ?? 0}</F>
                <F label={t("active_now")}>{detail.operator?.activeNow ?? 0}</F>
                <F label={t("last_seen")}>{fmt(detail.operator?.lastSeenAt, lang) ?? t("none")}</F>
              </Fields>
              <ul className="mt-3 space-y-2">
                {detail.events.map((e) => {
                  const perms = e.permissions.map((p) => t(`perm_${p}`)).join("; ");
                  return (
                    <li key={e.id} className="rounded-lg border border-border/60 bg-background/60 px-3 py-2 text-sm">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span className="font-medium text-foreground">{t(`ev_${e.action}`)}</span>
                        <span className={hint}>{fmt(e.at, lang)}</span>
                        {e.actorId && <span className={hint}>{t("by")} <Id value={e.actorId} /></span>}
                      </div>
                      <p className={`${hint} mt-0.5 break-words`}>
                        {e.displayName}{e.jobTitle ? `, ${e.jobTitle}` : ""} · {t(e.active ? "st_active" : "st_inactive")}
                        {` · ${t("products")}: ${productsText(e.products, lang, t)}`}
                        {` · ${t("max_active")}: ${e.maxActive ?? t("max_active_hint")}`}
                        {e.released > 0 ? ` · ${t("ops_released")} ${e.released}` : ""}
                      </p>
                      <p className={perms ? `${hint} mt-0.5 break-words` : "hidden"}>{t("permissions")}: {perms}</p>
                    </li>
                  );
                })}
              </ul>
            </section>
          </>
        )}
      </Loaded>
    </Frame>
  );
}
