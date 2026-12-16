// Customer Support administration: one request on its own page — details, the whole
// conversation, a reply form with attachments, status changes and the status history.
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Loader2, Send } from "lucide-react";
import { toast } from "sonner";
import { Badge, F, Fields, Id, card, field, fmt, hint } from "@/components/admin/greeting-calendar/shared";
import { FilePickerRow, MessageBubble, StatusBadge, useFilePicker, useUploader } from "@/components/support/SupportCenter";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useI18n } from "@/lib/i18n";
import { SUP_STATUSES } from "@/lib/support/admin-model";
import {
  loadSupportAdminEarlierFn, loadSupportAdminRequestFn, sendSupportAdminMessageFn, setSupportAdminStatusFn,
  supportAdminAttachmentUrlFn, uploadSupportAdminAttachmentFn,
} from "@/lib/support/admin.functions";
import { useSupportLive } from "@/lib/support/live";
import { SUPPORT_BODY_MAX, type SupportMessage, type SupportStatus } from "@/lib/support/model";
import { Back, Frame, HistoryLine, Loaded, SUP_QUERY, UserLink, useSup, useSupQuery } from "./pages";

type Picked = { key: string; file: File };

export function SupportRequestPage({ requestId }: { requestId: string }) {
  const { t, lang } = useSup();
  const { t: site } = useI18n();
  const client = useQueryClient();
  const load = useServerFn(loadSupportAdminRequestFn);
  const loadEarlier = useServerFn(loadSupportAdminEarlierFn);
  const send = useServerFn(sendSupportAdminMessageFn);
  const setStatus = useServerFn(setSupportAdminStatusFn);
  const uploadAll = useUploader(uploadSupportAdminAttachmentFn as unknown as Parameters<typeof useUploader>[0]);
  const urlFn = supportAdminAttachmentUrlFn as unknown as NonNullable<Parameters<typeof MessageBubble>[0]["urlFn"]>;
  const picker = useFilePicker();
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [nextStatus, setNextStatus] = useState<SupportStatus | "">("");
  const [retry, setRetry] = useState<{ messageId: string; files: Picked[] } | null>(null);
  const [earlier, setEarlier] = useState<{ messages: SupportMessage[]; hasEarlier: boolean } | null>(null);
  const key = useRef<string | null>(null);
  const end = useRef<HTMLDivElement>(null);

  const q = useSupQuery(["request", requestId], () => load({ data: { id: requestId } }));
  const refresh = () => { void client.invalidateQueries({ queryKey: [SUP_QUERY] }); };
  // The customer's messages and status changes arrive without a manual refresh.
  const live = useSupportLive(`id=eq.${requestId}`, true, () => void q.refetch());
  const request = q.data?.ok ? q.data.data : null;
  const lastId = request?.messages.at(-1)?.id;
  useEffect(() => { if (lastId) end.current?.scrollIntoView({ block: "nearest" }); }, [lastId]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || (!body.trim() && picker.picked.length === 0)) return;
    setBusy(true);
    try {
      key.current ??= crypto.randomUUID();
      const result = await send({ data: { requestId, key: key.current, body, withFiles: picker.picked.length > 0 } });
      if (!result.ok) { toast.error(result.code === "closed" ? t("closed_note") : result.code === "forbidden" ? t("forbidden") : site("support_err_send")); return; }
      const failed = await uploadAll(result.data.messageId, picker.picked);
      key.current = null;
      setBody("");
      picker.clear();
      if (failed.length) { setRetry({ messageId: result.data.messageId, files: failed }); toast.error(site("support_err_upload")); }
      refresh();
    } catch { toast.error(site("support_err_send")); } finally { setBusy(false); }
  };

  const retryUploads = async () => {
    if (!retry || busy) return;
    setBusy(true);
    try {
      const failed = await uploadAll(retry.messageId, retry.files);
      setRetry(failed.length ? { messageId: retry.messageId, files: failed } : null);
      if (failed.length) toast.error(site("support_err_upload"));
      refresh();
    } finally { setBusy(false); }
  };

  const applyStatus = async (status: SupportStatus) => {
    if (busy) return;
    setBusy(true);
    try {
      const result = await setStatus({ data: { id: requestId, status } });
      if (!result.ok) toast.error(result.code === "forbidden" ? t("forbidden") : t("status_failed"));
      setNextStatus("");
      refresh();
    } catch { toast.error(t("status_failed")); } finally { setBusy(false); }
  };

  const showEarlier = async (first: SupportMessage | undefined) => {
    if (!first || busy) return;
    setBusy(true);
    try {
      const result = await loadEarlier({ data: { id: requestId, before: first.seq } });
      if (result.ok) setEarlier({ messages: [...result.data.messages, ...(earlier?.messages ?? [])], hasEarlier: result.data.hasEarlier });
      else toast.error(t("unavailable"));
    } catch { toast.error(t("unavailable")); } finally { setBusy(false); }
  };

  const none = t("none");
  return (
    <Frame
      title={request ? `${request.reference} · ${request.subject}` : t("nav_requests")}
      back={<Back to="requests" t={t} />}
      actions={<Badge tone={live ? "good" : "muted"}>{t(live ? "live_on" : "live_off")}</Badge>}
    >
      <Loaded q={q} t={t}>
        {(r) => {
          const messages = [...(earlier?.messages ?? []), ...r.messages];
          const hasEarlier = earlier ? earlier.hasEarlier : r.hasEarlier;
          const closed = r.status === "closed";
          return (
            <>
              <section className={card}>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-sm font-semibold text-foreground">{t("context")}</h2>
                  <StatusBadge status={r.status} />
                </div>
                <Fields>
                  <F label={t("user_id")}><UserLink userId={r.userId} /></F>
                  <F label={t("language")}>{r.language.toUpperCase()}</F>
                  <F label={t("section")}>{r.section ?? none}</F>
                  <F label={t("page_path")}>{r.page ?? none}</F>
                  <F label={t("project")}>{r.projectId ? <Id value={r.projectId} /> : none}</F>
                  <F label={t("order")}>{r.orderId ? <Id value={r.orderId} /> : none}</F>
                  <F label={t("generation")}>{r.generationId ? <Id value={r.generationId} /> : none}</F>
                  <F label={t("error_ref")}>{r.errorReference ? <Id value={r.errorReference} /> : none}</F>
                  <F label={t("created")}>{fmt(r.createdAt, lang) ?? none}</F>
                  <F label={t("first_reply")}>{fmt(r.firstResponseAt, lang) ?? none}</F>
                  <F label={t("last_activity")}>{fmt(r.lastMessageAt, lang) ?? none}</F>
                  <F label={t("messages")}>{r.messageCount}</F>
                </Fields>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <label className={hint} htmlFor="support-status">{t("status_change")}</label>
                  <select id="support-status" className={field} value={nextStatus} disabled={busy} onChange={(event) => setNextStatus(event.target.value as SupportStatus | "")}>
                    <option value="">{site(`support_status_${r.status}`)}</option>
                    {SUP_STATUSES.filter((status) => status !== r.status).map((status) => (
                      <option key={status} value={status}>{site(`support_status_${status}`)}</option>
                    ))}
                  </select>
                  <Button type="button" size="sm" variant="outline" disabled={busy || nextStatus === ""} onClick={() => { if (nextStatus) void applyStatus(nextStatus); }}>
                    <span>{t("status_apply")}</span>
                  </Button>
                </div>
              </section>

              <section className={card}>
                <h2 className="text-sm font-semibold text-foreground">{t("conversation")}</h2>
                <div className="mt-3 max-h-[32rem] overflow-y-auto rounded-xl border border-border/60 bg-background/40 p-3">
                  <div className={hasEarlier ? "mb-3 text-center" : "hidden"}>
                    <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void showEarlier(messages[0])}>
                      <span>{site("support_earlier")}</span>
                    </Button>
                  </div>
                  <ul className="space-y-2">
                    {messages.map((message) => <MessageBubble key={message.id} message={message} viewer="operator" urlFn={urlFn} customerLabel={t("customer")} />)}
                  </ul>
                  <div ref={end} />
                </div>

                <div role="alert" className={retry ? "mt-3 rounded-xl border border-destructive/40 bg-card/70 px-3 py-2 text-xs text-foreground" : "hidden"}>
                  <span>{site("support_err_upload")}</span>{" "}
                  <span className="text-muted-foreground">{retry?.files.map((item) => item.file.name).join(", ") ?? ""}</span>{" "}
                  <button type="button" disabled={busy} onClick={() => void retryUploads()} className="font-medium underline underline-offset-4"><span>{site("support_retry_upload")}</span></button>
                </div>

                {closed ? (
                  <div className="mt-3 flex flex-wrap items-center gap-3 rounded-xl bg-secondary/60 px-3 py-2 text-xs text-muted-foreground">
                    <span>{t("closed_note")}</span>
                    <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void applyStatus("open")}><span>{t("reopen")}</span></Button>
                  </div>
                ) : (
                  <form onSubmit={(event) => void submit(event)} className="mt-3 space-y-2">
                    <Textarea
                      value={body} maxLength={SUPPORT_BODY_MAX} rows={3} placeholder={t("reply_ph")} aria-label={t("reply_ph")} disabled={busy}
                      onChange={(event) => setBody(event.target.value)}
                    />
                    <FilePickerRow picker={picker} disabled={busy} />
                    <Button type="submit" size="sm" disabled={busy}>
                      <Loader2 className={busy ? "h-4 w-4 animate-spin" : "hidden"} aria-hidden="true" />
                      <Send className={busy ? "hidden" : "h-4 w-4"} aria-hidden="true" />
                      <span>{site("support_send")}</span>
                    </Button>
                  </form>
                )}
              </section>

              <section className={card}>
                <h2 className="text-sm font-semibold text-foreground">{t("status_history")}</h2>
                <ul className="mt-2 space-y-2">
                  {r.history.map((h) => <HistoryLine key={h.id} h={h} t={t} lang={lang} withRequest={false} />)}
                </ul>
              </section>
            </>
          );
        }}
      </Loaded>
    </Frame>
  );
}
