import { useEffect, useState } from "react";
import { Link, useRouterState } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Handshake } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { useAuth } from "@/lib/auth/AuthContext";
import { useI18n } from "@/lib/i18n";
import { ASSIST_PULSE_KEY, useAssistAttached, useSupportPulse } from "@/lib/support/assist";
import { assistPresenceFn, decideAssistFn, endAssistFn } from "@/lib/support/assist.functions";
import type { AssistMine } from "@/lib/support/assist-model";
import { useSupportLive } from "@/lib/support/live";

// Joint customer assistance, the customer's side, on every customer page:
// - the question of a support specialist with Accept and Decline (nothing starts without it);
// - while a session runs, a bar that is always visible with a permanent "Stop Assistance".
// Nothing is subscribed and no heartbeat runs unless the customer has an open question or session.
// Texts sit in their own <span> and elements are hidden with a class, because browser page
// translation breaks conditional text nodes.

function ProjectLink({ session, label }: { session: AssistMine; label: string }) {
  const style = "font-medium underline underline-offset-4";
  const text = <span>{label}</span>;
  if (session.product === "create_card") return <Link to="/create-card" search={{ cardId: session.projectId }} className={style}>{text}</Link>;
  if (session.product === "live_card") return <Link to="/live-editor/$animationId" params={{ animationId: session.projectId }} className={style}>{text}</Link>;
  if (session.product === "video_greeting") return <Link to="/video-greeting" search={{ project: session.projectId }} className={style}>{text}</Link>;
  return <Link to="/memory-book-create" search={{ book: session.projectId, view: "pages" }} className={style}>{text}</Link>;
}

export function AssistanceBar() {
  const { t } = useI18n();
  const { isAuthenticated, user } = useAuth();
  const client = useQueryClient();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const [embedded, setEmbedded] = useState(false);
  useEffect(() => {
    try { setEmbedded(window.parent !== window && window.parent.location.pathname.startsWith("/admin")); } catch { setEmbedded(false); }
  }, []);
  const off = !isAuthenticated || embedded || pathname.startsWith("/admin") || pathname.startsWith("/memory-book/share");
  const pulse = useSupportPulse(!off);
  const sessions = off ? [] : pulse.data?.assist ?? [];
  const pending = sessions.find((s) => s.status === "pending") ?? null;
  const active = sessions.find((s) => s.status === "active") ?? null;
  const activeId = active?.id ?? null;
  const activeProduct = active?.product ?? null;
  const attached = useAssistAttached();
  const decide = useServerFn(decideAssistFn);
  const end = useServerFn(endAssistFn);
  const beat = useServerFn(assistPresenceFn);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  const refresh = () => { void client.invalidateQueries({ queryKey: ASSIST_PULSE_KEY }); };
  // Presence from any page. While an editor with the project is open, the editor reports instead.
  const editorReports = activeId !== null && attached === activeId;
  // The customer hears only their own sessions: a new question arrives at once on whatever
  // page is open, without opening support, while joint assistance is switched on. With an
  // open editor attached only new questions are heard here, because the editor listens to
  // its own session and learns its end from its own heartbeat.
  const listening = !off && user !== null && (sessions.length > 0 || pulse.data?.assistOn === true);
  useSupportLive(user ? `customer_id=eq.${user.id}` : null, listening, refresh, "support_assist_signals", editorReports);
  useEffect(() => {
    if (!activeId || !activeProduct || editorReports) return;
    let stopped = false;
    const run = () => {
      if (document.hidden) return;
      void beat({ data: { id: activeId, product: activeProduct, state: null } })
        .then((result) => { if (!stopped && result.status !== "active") void client.invalidateQueries({ queryKey: ASSIST_PULSE_KEY }); })
        .catch(() => undefined);
    };
    run();
    const timer = setInterval(run, 20_000);
    document.addEventListener("visibilitychange", run);
    return () => { stopped = true; clearInterval(timer); document.removeEventListener("visibilitychange", run); };
  }, [activeId, activeProduct, editorReports, beat, client]);

  useEffect(() => {
    if (!activeId) return;
    const timer = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, [activeId]);
  const expiresAt = active?.expiresAt ? new Date(active.expiresAt).getTime() : null;
  const minutesLeft = expiresAt === null ? null : Math.max(0, Math.ceil((expiresAt - now) / 60_000));
  useEffect(() => {
    if (expiresAt !== null && now >= expiresAt) void client.invalidateQueries({ queryKey: ASSIST_PULSE_KEY });
  }, [expiresAt, now, client]);

  const answer = async (accept: boolean) => {
    if (!pending || busy) return;
    setBusy(true);
    try {
      const result = await decide({ data: { id: pending.id, accept } });
      if (!result.ok || (accept && result.status !== "active")) toast.error(t("assist_failed"));
    } catch { toast.error(t("assist_failed")); } finally { setBusy(false); refresh(); }
  };
  const stop = async () => {
    if (!active || busy) return;
    setBusy(true);
    try {
      const result = await end({ data: { id: active.id } });
      if (!result.ok) toast.error(t("assist_failed"));
    } catch { toast.error(t("assist_failed")); } finally { setBusy(false); refresh(); }
  };

  if (off) return null;
  const allowed = (s: AssistMine) => t(s.product === "video_greeting" ? "assist_allowed_video" : s.product === "memory_book" ? "assist_allowed_book" : "assist_allowed_card");
  return (
    <>
      <div role="status" className={active ? "sticky top-0 z-[60] border-b border-amber-300 bg-amber-100 px-3 py-2 text-sm text-amber-950" : "hidden"}>
        <div className="mx-auto grid max-w-6xl grid-cols-[minmax(0,1fr)_auto] items-center gap-3">
          <div className="min-w-0">
            <p className="flex items-center gap-2 font-semibold">
              <Handshake className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="truncate">{t("assist_active")}</span>
            </p>
            <p className="text-xs">
              <span>{active?.operatorName ?? ""}</span>
              <span className={minutesLeft === null ? "hidden" : ""}>{" · "}</span>
              <span className={minutesLeft === null ? "hidden" : ""}>{t("assist_left").replace("{n}", String(minutesLeft ?? 0))}</span>
              <span className={editorReports ? "hidden" : ""}>{" · "}</span>
              <span className={editorReports ? "hidden" : ""}>{active ? <ProjectLink session={active} label={t("assist_open_project")} /> : null}</span>
            </p>
          </div>
          <Button type="button" size="sm" variant="destructive" className="shrink-0" disabled={busy} onClick={() => void stop()}>
            <span>{t("assist_stop")}</span>
          </Button>
        </div>
      </div>

      <section
        role="dialog" aria-label={t("assist_request_title")}
        className={pending ? "fixed inset-x-2 bottom-2 z-[60] max-h-[calc(100dvh-1rem)] overflow-y-auto rounded-2xl border border-border/70 bg-card p-4 shadow-warm sm:inset-x-auto sm:bottom-4 sm:left-4 sm:w-[26rem]" : "hidden"}
      >
        <h2 className="flex items-center gap-2 font-display text-base font-semibold text-foreground">
          <Handshake className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{t("assist_request_title")}</span>
        </h2>
        <dl className="mt-3 space-y-2 text-sm text-foreground">
          <div><dt className="text-xs text-muted-foreground"><span>{t("assist_operator")}</span></dt><dd><span>{pending?.operatorName ?? ""}</span></dd></div>
          <div>
            <dt className="text-xs text-muted-foreground"><span>{t("assist_project")}</span></dt>
            <dd><span>{pending ? t(`assist_p_${pending.product}`) : ""}</span>{" · "}<code className="break-all text-[11px]">{pending?.projectId ?? ""}</code></dd>
          </div>
          <div><dt className="text-xs text-muted-foreground"><span>{t("assist_purpose")}</span></dt><dd className="break-words"><span>{pending?.purpose ?? ""}</span></dd></div>
          <div><dt className="text-xs text-muted-foreground"><span>{t("assist_allowed")}</span></dt><dd><span>{pending ? allowed(pending) : ""}</span></dd></div>
          <div><dt className="text-xs text-muted-foreground"><span>{t("assist_duration")}</span></dt><dd><span>{t("assist_minutes").replace("{n}", String(pending?.minutes ?? 0))}</span></dd></div>
        </dl>
        <p className="mt-3 text-xs text-muted-foreground"><span>{t("assist_never")}</span></p>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button type="button" size="sm" disabled={busy} onClick={() => void answer(true)}><span>{t("assist_accept")}</span></Button>
          <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void answer(false)}><span>{t("assist_decline")}</span></Button>
        </div>
      </section>
    </>
  );
}
