// Customer Support administration: one request on its own page — details, assignment,
// the whole conversation, a reply form with attachments, status and priority changes
// and both histories. Controls follow the viewer's rights; the database checks each action.
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Loader2, Send } from "lucide-react";
import { toast } from "sonner";
import { Badge, F, Fields, Id, card, field, fmt, hint } from "@/components/admin/greeting-calendar/shared";
import { FilePickerRow, MessageBubble, StatusBadge, TranslatedBody, useFilePicker, useUploader } from "@/components/support/SupportCenter";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useI18n } from "@/lib/i18n";
import { SUP_STATUSES, type SupResult } from "@/lib/support/admin-model";
import {
  acceptSupportRequestFn, assignSupportRequestFn, listSupportOperatorChoicesFn, loadSupportAdminEarlierFn, loadSupportAdminRequestFn,
  sendSupportAdminMessageFn, setSupportAdminStatusFn, setSupportPriorityFn, supportAdminAttachmentUrlFn, transferSupportRequestFn,
  uploadSupportAdminAttachmentFn,
} from "@/lib/support/admin.functions";
import { addSupportNoteFn, searchSupportStaffFn, shareSupportRequestFn } from "@/lib/support/chat.functions";
import { useSupportDesk } from "@/lib/support/desk";
import { SUP_PRIORITIES, deskCan, type SupPriority } from "@/lib/support/operators-model";
import { useSupportLive } from "@/lib/support/live";
import { setSupportRetentionHoldFn } from "@/lib/support/stats.functions";
import { useSupportTranslations } from "@/lib/support/translate";
import { SUPPORT_BODY_MAX, type SupportMessage, type SupportStatus } from "@/lib/support/model";
import { RequestAi } from "./ai";
import { RequestAssist } from "./assist";
import { sectionName } from "./i18n";
import { Back, Frame, HistoryLine, Loaded, SUP_QUERY, UserLink, supErrorText, useSup, useSupQuery } from "./pages";

type Picked = { key: string; file: File };

export function SupportRequestPage({ requestId }: { requestId: string }) {
  const { t, lang } = useSup();
  const { t: site } = useI18n();
  const client = useQueryClient();
  const load = useServerFn(loadSupportAdminRequestFn);
  const loadEarlier = useServerFn(loadSupportAdminEarlierFn);
  const send = useServerFn(sendSupportAdminMessageFn);
  const setStatus = useServerFn(setSupportAdminStatusFn);
  const setPriority = useServerFn(setSupportPriorityFn);
  const accept = useServerFn(acceptSupportRequestFn);
  const transfer = useServerFn(transferSupportRequestFn);
  const assign = useServerFn(assignSupportRequestFn);
  const loadChoices = useServerFn(listSupportOperatorChoicesFn);
  const setHold = useServerFn(setSupportRetentionHoldFn);
  const desk = useSupportDesk(true).data;
  const [target, setTarget] = useState("");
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
  const navigate = useNavigate();
  const addNote = useServerFn(addSupportNoteFn);
  const share = useServerFn(shareSupportRequestFn);
  const findStaff = useServerFn(searchSupportStaffFn);
  const [note, setNote] = useState("");
  const noteKey = useRef<string | null>(null);
  const [shareTo, setShareTo] = useState("team");
  const [shareText, setShareText] = useState("");
  const shareKey = useRef<string | null>(null);

  const q = useSupQuery(["request", requestId], () => load({ data: { id: requestId } }));
  const refresh = () => { void client.invalidateQueries({ queryKey: [SUP_QUERY] }); };
  // The customer's messages and status changes arrive without a manual refresh.
  const live = useSupportLive(`id=eq.${requestId}`, true, () => void q.refetch());
  // The request was taken from this operator: its own changes no longer reach them, this private signal does.
  useSupportLive(null, true, () => void q.refetch(), "support_desk_signals");
  const request = q.data?.ok ? q.data.data : null;
  // A colleague's new internal note arrives without a manual refresh; only staff with the notes permission who may open this request hear it.
  useSupportLive(`request_id=eq.${requestId}`, Boolean(request?.notes), () => void q.refetch(), "support_note_signals");
  // Customer messages and colleagues' texts in this employee's working language; the originals stay available.
  const translated = useSupportTranslations({ kind: "message", scopeId: requestId, as: "staff" }, [...(earlier?.messages ?? []), ...(request?.messages ?? [])]);
  const translatedNote = useSupportTranslations({ kind: "note", scopeId: requestId, as: "staff" }, request?.notes ?? []);
  const colleagues = useSupQuery(["chat", "people", ""], () => findStaff({ data: { q: "" } }), Boolean(request?.rights.chat));
  const staff = colleagues.data?.ok ? colleagues.data.data : [];
  const choosing = Boolean(request && (request.rights.transfer || request.rights.assign));
  const choices = useSupQuery(["operator-choices"], () => loadChoices(), choosing);
  const operators = choices.data?.ok ? choices.data.data : [];
  const lastId = request?.messages.at(-1)?.id;
  useEffect(() => { if (lastId) end.current?.scrollIntoView({ block: "nearest" }); }, [lastId]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || (!body.trim() && picker.picked.length === 0)) return;
    setBusy(true);
    try {
      key.current ??= crypto.randomUUID();
      const result = await send({ data: { requestId, key: key.current, body, withFiles: picker.picked.length > 0 } });
      if (!result.ok) { toast.error(result.code === "unavailable" ? site("support_err_send") : supErrorText(t, result.code)); refresh(); return; }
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

  /** One checked action; a refusal is explained and the page shows the real state again. */
  const run = async (call: () => Promise<SupResult<unknown>>) => {
    if (busy) return;
    setBusy(true);
    try {
      const result = await call();
      if (!result.ok) toast.error(supErrorText(t, result.code));
    } catch { toast.error(t("action_failed")); } finally {
      setBusy(false);
      setNextStatus("");
      setTarget("");
      refresh();
    }
  };
  const applyStatus = (status: SupportStatus) => run(() => setStatus({ data: { id: requestId, status } }));

  /** An internal note: staff only, never part of the customer conversation. */
  const saveNote = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || !note.trim()) return;
    setBusy(true);
    try {
      noteKey.current ??= crypto.randomUUID();
      const result = await addNote({ data: { requestId, key: noteKey.current, body: note } });
      if (!result.ok) { toast.error(supErrorText(t, result.code)); return; }
      noteKey.current = null;
      setNote("");
    } catch { toast.error(t("action_failed")); } finally { setBusy(false); refresh(); }
  };

  /** A reference to this request in the internal chat, or a request for help with it. Gives nobody access. */
  const shareRequest = async (assist: boolean) => {
    if (busy) return;
    setBusy(true);
    try {
      shareKey.current ??= crypto.randomUUID();
      const result = await share({ data: { requestId, to: shareTo === "team" ? null : shareTo, key: shareKey.current, body: shareText, assist } });
      if (!result.ok) { toast.error(supErrorText(t, result.code)); return; }
      shareKey.current = null;
      setShareText("");
      const chatId = result.data.chatId;
      toast.success(t("collab_done"), { action: { label: t("chat_open"), onClick: () => void navigate({ to: "/admin/customer-support/chat/$chatId", params: { chatId } }) } });
    } catch { toast.error(t("action_failed")); } finally { setBusy(false); }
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
      back={<Back to={desk && !desk.seesAll ? "desk" : "requests"} t={t} />}
      actions={<Badge tone={live ? "good" : "muted"}>{t(live ? "live_on" : "live_off")}</Badge>}
    >
      <Loaded q={q} t={t}>
        {(r) => {
          const messages = [...(earlier?.messages ?? []), ...r.messages];
          const hasEarlier = earlier ? earlier.hasEarlier : r.hasEarlier;
          const closed = r.status === "closed";
          const wasDone = r.status === "resolved" || closed;
          // Closing and reopening is one permission, other status changes another.
          const statuses = SUP_STATUSES.filter((status) => status !== r.status
            && ((wasDone || status === "resolved" || status === "closed") ? r.rights.close : r.rights.status));
          const others = operators.filter((o) => o.userId !== r.assignedTo);
          return (
            <>
              <section className={card}>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-sm font-semibold text-foreground">{t("context")}</h2>
                  <StatusBadge status={r.status} />
                  {r.aiState !== "none" && <Badge tone={r.aiState === "active" ? "good" : "muted"}>{t(r.aiState === "active" ? "ai_badge_active" : "ai_badge_handed")}</Badge>}
                  {r.held && <Badge tone="warn">{t("ret_held")}</Badge>}
                  {r.contentExpired && <Badge tone="muted">{t("ret_expired")}</Badge>}
                </div>
                <Fields>
                  <F label={t("user_id")}>{r.rights.customer ? <UserLink userId={r.userId} /> : <Id value={r.userId} />}</F>
                  <F label={t("language")}>{r.language.toUpperCase()}</F>
                  <F label={t("section")}>{sectionName(lang, r.section) ?? none}</F>
                  {r.aiReason && <F label={t("ai_reason")}>{t(`ai_r_${r.aiReason}`)}</F>}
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
                <div className={statuses.length ? "mt-3 flex flex-wrap items-center gap-2" : "hidden"}>
                  <label className={hint} htmlFor="support-status">{t("status_change")}</label>
                  <select id="support-status" className={field} value={nextStatus} disabled={busy} onChange={(event) => setNextStatus(event.target.value as SupportStatus | "")}>
                    <option value="">{site(`support_status_${r.status}`)}</option>
                    {statuses.map((status) => (
                      <option key={status} value={status}>{site(`support_status_${status}`)}</option>
                    ))}
                  </select>
                  <Button type="button" size="sm" variant="outline" disabled={busy || nextStatus === ""} onClick={() => { if (nextStatus) void applyStatus(nextStatus); }}>
                    <span>{t("status_apply")}</span>
                  </Button>
                </div>
              </section>

              <section className={desk?.admin ? card : "hidden"}>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-sm font-semibold text-foreground">{t("ret_protection")}</h2>
                  <Button type="button" size="sm" variant="outline" className="ml-auto" disabled={busy}
                    onClick={() => void run(() => setHold({ data: { requestId, hold: !r.held } }))}>
                    <span>{t(r.held ? "ret_unhold" : "ret_hold")}</span>
                  </Button>
                </div>
                <p className={`${hint} mt-1`}>{t(r.held ? "ret_held_hint" : "ret_hold_hint")}</p>
              </section>

              <section className={card}>
                <h2 className="text-sm font-semibold text-foreground">{t("assignment")}</h2>
                <Fields>
                  <F label={t("assignee")}>{r.assignedTo ? (r.assigneeName ?? <Id value={r.assignedTo} />) : t("unassigned")}</F>
                  <F label={t("priority")}>{t(`pr_${r.priority}`)}</F>
                </Fields>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <Button type="button" size="sm" className={r.rights.accept ? "" : "hidden"} disabled={busy} onClick={() => void run(() => accept({ data: { id: requestId } }))}>
                    <span>{t("accept")}</span>
                  </Button>
                  <span className={r.rights.priority ? "flex flex-wrap items-center gap-2" : "hidden"}>
                    <label className={hint} htmlFor="support-priority">{t("priority")}</label>
                    <select id="support-priority" className={field} value={r.priority} disabled={busy}
                      onChange={(event) => { const priority = event.target.value as SupPriority; void run(() => setPriority({ data: { id: requestId, priority } })); }}>
                      {SUP_PRIORITIES.map((priority) => <option key={priority} value={priority}>{t(`pr_${priority}`)}</option>)}
                    </select>
                  </span>
                </div>
                <div className={choosing ? "mt-3 flex flex-wrap items-center gap-2" : "hidden"}>
                  <select className={`${field} min-w-0 max-w-full`} aria-label={t("choose_operator")} value={target} disabled={busy} onChange={(event) => setTarget(event.target.value)}>
                    <option value="">{t("choose_operator")}</option>
                    {others.map((o) => (
                      <option key={o.userId} value={o.userId}>
                        {`${o.displayName}${o.jobTitle ? `, ${o.jobTitle}` : ""} · ${t(`av_${o.availability}`)}${o.availability !== "offline" && !o.connected ? ` (${t("av_disconnected")})` : ""} · ${o.assigned}/${o.limit}`}
                      </option>
                    ))}
                  </select>
                  <Button type="button" size="sm" variant="outline" className={r.rights.transfer && !r.rights.assign ? "" : "hidden"} disabled={busy || !target}
                    onClick={() => void run(() => transfer({ data: { id: requestId, to: target } }))}><span>{t("transfer")}</span></Button>
                  <Button type="button" size="sm" variant="outline" className={r.rights.assign ? "" : "hidden"} disabled={busy || !target}
                    onClick={() => void run(() => assign({ data: { id: requestId, to: target } }))}><span>{t("assign")}</span></Button>
                  <Button type="button" size="sm" variant="ghost" className={r.rights.assign && r.assignedTo ? "" : "hidden"} disabled={busy}
                    onClick={() => void run(() => assign({ data: { id: requestId, to: null } }))}><span>{t("to_queue")}</span></Button>
                </div>
              </section>

              <RequestAssist requestId={requestId} isAdmin={Boolean(desk?.admin)} />

              {/* A suggestion only fills the reply box below; the operator edits it and sends it themselves. */}
              <RequestAi requestId={requestId} allowed={deskCan(desk, "ai_replies")} canAnswer={r.rights.answer && !closed}
                onUse={(text) => setBody(text.slice(0, SUPPORT_BODY_MAX))} />

              <section className={r.rights.chat ? card : "hidden"}>
                <h2 className="text-sm font-semibold text-foreground">{t("collab")}</h2>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <select className={`${field} min-w-0 max-w-full`} aria-label={t("collab")} value={shareTo} disabled={busy} onChange={(event) => setShareTo(event.target.value)}>
                    <option value="team">{t("collab_team")}</option>
                    {staff.map((p) => (
                      <option key={p.userId} value={p.userId}>
                        {`${p.name ?? t("chat_admin")}${p.jobTitle ? `, ${p.jobTitle}` : p.admin && p.name ? `, ${t("chat_admin")}` : ""} · ${t(`av_${p.availability}`)}${p.availability !== "offline" && !p.connected ? ` (${t("av_disconnected")})` : ""}`}
                      </option>
                    ))}
                  </select>
                  <input value={shareText} onChange={(event) => setShareText(event.target.value)} maxLength={500} placeholder={t("collab_note_ph")} aria-label={t("collab_note_ph")}
                    disabled={busy} className={`${field} min-w-0 flex-1`} />
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void shareRequest(false)}><span>{t("chat_share")}</span></Button>
                  <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void shareRequest(true)}><span>{t("chat_ask")}</span></Button>
                </div>
                <p className={`${hint} mt-2`}>{t("collab_hint")}</p>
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
                    {messages.map((message) => <MessageBubble key={message.id} message={translated(message)} viewer="operator" urlFn={urlFn} customerLabel={t("customer")} />)}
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
                    <Button type="button" size="sm" variant="outline" className={r.rights.close ? "" : "hidden"} disabled={busy} onClick={() => void applyStatus("open")}><span>{t("reopen")}</span></Button>
                  </div>
                ) : !r.rights.answer ? (
                  <p className="mt-3 rounded-xl bg-secondary/60 px-3 py-2 text-xs text-muted-foreground">{t("read_only")}</p>
                ) : (
                  <form onSubmit={(event) => void submit(event)} className="mt-3 space-y-2">
                    <Textarea
                      value={body} maxLength={SUPPORT_BODY_MAX} rows={3} placeholder={t("reply_ph")} aria-label={t("reply_ph")} disabled={busy}
                      onChange={(event) => setBody(event.target.value)}
                    />
                    <FilePickerRow picker={picker} disabled={busy} />
                    <p className={!r.assignedTo && r.rights.accept ? hint : "hidden"}>{t("answer_accepts")}</p>
                    <Button type="submit" size="sm" disabled={busy}>
                      <Loader2 className={busy ? "h-4 w-4 animate-spin" : "hidden"} aria-hidden="true" />
                      <Send className={busy ? "hidden" : "h-4 w-4"} aria-hidden="true" />
                      <span>{site("support_send")}</span>
                    </Button>
                  </form>
                )}
              </section>

              <section className={r.notes ? card : "hidden"}>
                <h2 className="text-sm font-semibold text-foreground">{t("notes")}</h2>
                <p className={`${hint} mt-1`}>{t("notes_hint")}</p>
                <form onSubmit={(event) => void saveNote(event)} className="mt-3 space-y-2">
                  <Textarea value={note} maxLength={SUPPORT_BODY_MAX} rows={2} placeholder={t("notes_ph")} aria-label={t("notes_ph")} disabled={busy}
                    onChange={(event) => setNote(event.target.value)} />
                  <Button type="submit" size="sm" variant="outline" disabled={busy || !note.trim()}><span>{t("notes_add")}</span></Button>
                </form>
                <p className={r.notes && r.notes.length === 0 ? `${hint} mt-3` : "hidden"}>{t("notes_empty")}</p>
                <ul className="mt-3 space-y-2">
                  {(r.notes ?? []).map((n) => (
                    <li key={n.id} className="rounded-lg border border-border/60 bg-amber-50/60 px-3 py-2 text-sm">
                      <p className={hint}>{n.authorName ?? t("chat_admin")} · {fmt(n.at, lang)}</p>
                      <div className="mt-1 text-foreground"><TranslatedBody body={n.body} translation={translatedNote(n).translation} /></div>
                    </li>
                  ))}
                </ul>
              </section>

              <section className={card}>
                <h2 className="text-sm font-semibold text-foreground">{t("assign_history")}</h2>
                {r.assignments.length === 0 ? <p className={`${hint} mt-2`}>{t("assign_history_empty")}</p> : (
                  <ul className="mt-2 space-y-2">
                    {r.assignments.map((a) => (
                      <li key={a.id} className="rounded-lg border border-border/60 bg-background/60 px-3 py-2 text-sm">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <span className="text-foreground">
                            {a.kind === "priority"
                              ? `${t("k_priority")}: ${(a.detail ?? "").split(">").map((p) => t(`pr_${p}`)).join(" → ")}`
                              : `${t(`k_${a.kind}`)}: ${a.from ? (a.fromName ?? a.from) : t("unassigned")} → ${a.to ? (a.toName ?? a.to) : t("unassigned")}`}
                          </span>
                          <span className={hint}>{fmt(a.at, lang)}</span>
                        </div>
                        <p className={`${hint} mt-0.5`}>{t("by")} {a.actorId ? (a.actorName ?? a.actorId) : t("system_actor")}</p>
                      </li>
                    ))}
                  </ul>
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
