// Internal Staff Chat: a compact list page (team chat, private conversations, colleague
// search) and a separate conversation page. For support staff with the internal chat
// permission only; every read and write is authorized on the server, and nothing here is
// part of a customer conversation. Live updates come from the notifier in the page frame.
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Loader2, MessagesSquare, Send, UsersRound } from "lucide-react";
import { toast } from "sonner";
import { Badge, card, field, fmt, hint, link } from "@/components/admin/greeting-calendar/shared";
import { FilePickerRow, MessageBubble, StatusBadge, useFilePicker, useUploader } from "@/components/support/SupportCenter";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useI18n } from "@/lib/i18n";
import { supStatus } from "@/lib/support/admin-model";
import { transferSupportRequestFn } from "@/lib/support/admin.functions";
import {
  listSupportChatsFn, loadSupportChatEarlierFn, loadSupportChatFn, openSupportDirectChatFn, searchSupportStaffFn,
  sendSupportChatMessageFn, supportChatAttachmentUrlFn, uploadSupportChatAttachmentFn,
} from "@/lib/support/chat.functions";
import { CHAT_SEARCH_MAX, type ChatMessage, type ChatPerson, type ChatSummary } from "@/lib/support/chat-model";
import { SUPPORT_BODY_MAX, type SupportMessage } from "@/lib/support/model";
import { useSupportTranslations } from "@/lib/support/translate";
import { Back, Frame, Loaded, SUP_QUERY, supErrorText, useSup, useSupQuery, type Tr } from "./pages";

type Picked = { key: string; file: File };

/** A colleague's availability from the existing operator statuses; "connected" means their workspace is open. */
function Presence({ person, t }: { person: ChatPerson; t: Tr }) {
  const away = person.availability !== "offline" && !person.connected;
  const tone = !person.reachable || person.availability === "offline" || away ? "muted" : person.availability === "online" ? "good" : "warn";
  return <Badge tone={tone}>{t(`av_${person.availability}`)}{away ? ` (${t("av_disconnected")})` : ""}</Badge>;
}
const personName = (person: ChatPerson | null, t: Tr): string => person?.name ?? t("chat_admin");
/** The job title; an administrator without one is shown as "Administrator". */
const personTitle = (person: ChatPerson | null, t: Tr): string => person?.jobTitle ?? (person?.admin && person.name ? t("chat_admin") : "");
const chatTitle = (chat: ChatSummary, t: Tr): string => (chat.kind === "team" ? t("chat_team") : personName(chat.other, t));

export function SupportChatHomePage() {
  const { t, lang } = useSup();
  const navigate = useNavigate();
  const list = useServerFn(listSupportChatsFn);
  const search = useServerFn(searchSupportStaffFn);
  const open = useServerFn(openSupportDirectChatFn);
  const [term, setTerm] = useState("");
  const [asked, setAsked] = useState("");
  const [busy, setBusy] = useState(false);
  const q = useSupQuery(["chat", "list"], () => list());
  const people = useSupQuery(["chat", "people", asked], () => search({ data: { q: asked } }));

  const write = async (userId: string) => {
    if (busy) return;
    setBusy(true);
    try {
      const result = await open({ data: { userId } });
      if (result.ok) void navigate({ to: "/admin/customer-support/chat/$chatId", params: { chatId: result.data.chatId } });
      else toast.error(supErrorText(t, result.code));
    } catch { toast.error(t("action_failed")); } finally { setBusy(false); }
  };
  const find = (event: FormEvent) => { event.preventDefault(); setAsked(term.trim()); };

  return (
    <Frame title={t("nav_chat")} intro={t("chat_intro")} back={<Back to="home" t={t} />} chat>
      <Loaded q={q} t={t}>
        {(data) => {
          const direct = data.chats.filter((c) => c.kind === "direct");
          return (
            <>
              {data.chats.filter((c) => c.kind === "team").map((c) => (
                <Link key={c.id} to="/admin/customer-support/chat/$chatId" params={{ chatId: c.id }} className={`${card} flex items-start gap-3 transition hover:border-primary/60`}>
                  <span className="shrink-0 rounded-lg bg-primary/10 p-2 text-primary"><UsersRound className="h-5 w-5" aria-hidden="true" /></span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold text-foreground">{t("chat_team")}</span>
                    <span className={`${hint} mt-0.5 block`}>{t("chat_team_text")}{c.lastAt ? ` · ${fmt(c.lastAt, lang)}` : ""}</span>
                  </span>
                  <span className={c.unread > 0 ? "shrink-0" : "hidden"}><Badge tone="bad">{c.unread > 99 ? "99+" : c.unread} {t("unread")}</Badge></span>
                </Link>
              ))}
              <section className="space-y-2">
                <h2 className="text-sm font-semibold text-foreground">{t("chat_direct")}</h2>
                {direct.length === 0 ? <p className={`${card} ${hint}`}>{t("chat_direct_empty")}</p> : (
                  <ul className="space-y-2">
                    {direct.map((c) => (
                      <li key={c.id}>
                        <Link to="/admin/customer-support/chat/$chatId" params={{ chatId: c.id }} className={`${card} grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 transition hover:border-primary/60`}>
                          <span className="min-w-0">
                            <span className="block truncate text-sm font-medium text-foreground">{personName(c.other, t)}</span>
                            <span className={`${hint} block truncate`}>{personTitle(c.other, t)}{c.lastAt ? `${personTitle(c.other, t) ? " · " : ""}${fmt(c.lastAt, lang)}` : ""}</span>
                          </span>
                          <span className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
                            <span className={c.unread > 0 ? "" : "hidden"}><Badge tone="bad">{c.unread > 99 ? "99+" : c.unread} {t("unread")}</Badge></span>
                            {c.other ? <Presence person={c.other} t={t} /> : null}
                          </span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </>
          );
        }}
      </Loaded>

      <section className={card}>
        <h2 className="text-sm font-semibold text-foreground">{t("chat_find")}</h2>
        <form onSubmit={find} className="mt-2 flex flex-wrap items-center gap-2">
          <input value={term} onChange={(event) => setTerm(event.target.value)} maxLength={CHAT_SEARCH_MAX} placeholder={t("chat_find_ph")} aria-label={t("chat_find_ph")}
            className={`${field} min-w-0 flex-1 sm:max-w-md`} />
          <button type="submit" className="h-9 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground"><span>{t("search")}</span></button>
        </form>
        <div className="mt-3">
          <Loaded q={people} t={t}>
            {(found) => (found.length === 0 ? <p className={hint}>{t("chat_find_empty")}</p> : (
              <ul className="space-y-2">
                {found.map((p) => (
                  <li key={p.userId} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 rounded-lg border border-border/60 bg-background/60 px-3 py-2">
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium text-foreground">{personName(p, t)}</span>
                      <span className={`${hint} block truncate`}>{personTitle(p, t)}</span>
                    </span>
                    <span className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
                      <Presence person={p} t={t} />
                      <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void write(p.userId)}><span>{t("chat_write")}</span></Button>
                    </span>
                  </li>
                ))}
              </ul>
            ))}
          </Loaded>
        </div>
      </section>
    </Frame>
  );
}

/** The support request a message points to. What is shown follows the reader's own rights. */
function RequestCard({ message, other, t, busy, onTransfer }: {
  message: ChatMessage; other: ChatPerson | null; t: Tr; busy: boolean; onTransfer: (requestId: string, to: string) => void;
}) {
  const req = message.request;
  if (!req) return null;
  const target = !message.mine || !other?.reachable ? null : other;
  return (
    <div className="mt-2 space-y-1.5 rounded-xl border border-border/60 bg-background/70 px-3 py-2 text-xs">
      <p className="font-medium text-foreground">{t(message.kind === "assist" ? "chat_assist" : "chat_shared")}</p>
      <div className="flex flex-wrap items-center gap-2">
        {req.canOpen ? (
          <Link to="/admin/customer-support/requests/$requestId" params={{ requestId: req.id }} className={`min-w-0 break-words ${link}`}>
            {req.reference}{req.subject ? ` · ${req.subject}` : ""}
          </Link>
        ) : <span className="min-w-0 break-words text-muted-foreground">{req.reference} · {t("chat_ref_no_access")}</span>}
        {req.status ? <StatusBadge status={supStatus(req.status)} /> : null}
      </div>
      {/* Handing the request over uses the existing transfer; the database checks the right and the colleague's limit. */}
      <Button type="button" size="sm" variant="outline" className={req.canTransfer && target ? "" : "hidden"} disabled={busy}
        onClick={() => { if (target) onTransfer(req.id, target.userId); }}>
        <span>{t("chat_transfer_to")} {personName(target, t)}</span>
      </Button>
    </div>
  );
}

export function SupportChatPage({ chatId }: { chatId: string }) {
  const { t } = useSup();
  const { t: site } = useI18n();
  const client = useQueryClient();
  const load = useServerFn(loadSupportChatFn);
  const loadEarlier = useServerFn(loadSupportChatEarlierFn);
  const send = useServerFn(sendSupportChatMessageFn);
  const transfer = useServerFn(transferSupportRequestFn);
  const uploadAll = useUploader(uploadSupportChatAttachmentFn as unknown as Parameters<typeof useUploader>[0]);
  const urlFn = supportChatAttachmentUrlFn as unknown as NonNullable<Parameters<typeof MessageBubble>[0]["urlFn"]>;
  const picker = useFilePicker();
  const [body, setBody] = useState("");
  const [reference, setReference] = useState("");
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState<{ messageId: string; files: Picked[] } | null>(null);
  const [earlier, setEarlier] = useState<{ messages: ChatMessage[]; hasEarlier: boolean } | null>(null);
  const key = useRef<string | null>(null);
  const end = useRef<HTMLDivElement>(null);

  const q = useSupQuery(["chat", "one", chatId], () => load({ data: { id: chatId } }));
  const refresh = () => { void client.invalidateQueries({ queryKey: [SUP_QUERY] }); };
  const detail = q.data?.ok ? q.data.data : null;
  const lastId = detail?.messages.at(-1)?.id;
  useEffect(() => { if (lastId) end.current?.scrollIntoView({ block: "nearest" }); }, [lastId]);
  // Colleagues' messages in this employee's working language: only languages that are actually read are ever translated.
  const translated = useSupportTranslations({ kind: "chat", scopeId: chatId, as: "staff" }, [...(earlier?.messages ?? []), ...(detail?.messages ?? [])]);

  /** Sends the typed text, optionally as a shared request reference or a request for help. */
  const post = async (mode: "text" | "share" | "assist") => {
    const shared = mode !== "text";
    if (busy || (shared ? !reference.trim() : (!body.trim() && picker.picked.length === 0))) return;
    setBusy(true);
    try {
      key.current ??= crypto.randomUUID();
      const files = shared ? [] : picker.picked;
      const result = await send({ data: {
        chatId, key: key.current, body, withFiles: files.length > 0,
        ...(shared ? { reference: reference.trim(), assist: mode === "assist" } : {}),
      } });
      if (!result.ok) {
        // A refused reference keeps the typed text; nothing was sent.
        if (shared && (result.code === "forbidden" || result.code === "invalid")) { key.current = null; toast.error(t("chat_ref_denied")); return; }
        toast.error(result.code === "unavailable" ? site("support_err_send") : supErrorText(t, result.code));
        refresh();
        return;
      }
      const failed = await uploadAll(result.data.messageId, files);
      key.current = null;
      setBody("");
      if (shared) setReference(""); else picker.clear();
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

  const showEarlier = async (first: ChatMessage | undefined) => {
    if (!first || busy) return;
    setBusy(true);
    try {
      const result = await loadEarlier({ data: { id: chatId, before: first.seq } });
      if (result.ok) setEarlier({ messages: [...result.data.messages, ...(earlier?.messages ?? [])], hasEarlier: result.data.hasEarlier });
      else toast.error(t("unavailable"));
    } catch { toast.error(t("unavailable")); } finally { setBusy(false); }
  };

  const handOver = async (requestId: string, to: string) => {
    if (busy) return;
    setBusy(true);
    try {
      const result = await transfer({ data: { id: requestId, to } });
      if (!result.ok) toast.error(supErrorText(t, result.code));
    } catch { toast.error(t("action_failed")); } finally { setBusy(false); refresh(); }
  };

  return (
    <Frame title={detail ? chatTitle(detail.chat, t) : t("nav_chat")} back={<Back to="chat" t={t} />} chat
      {...(detail?.chat.other ? { actions: <Presence person={detail.chat.other} t={t} /> } : {})}>
      <Loaded q={q} t={t}>
        {(d) => {
          const messages = [...(earlier?.messages ?? []), ...d.messages];
          const hasEarlier = earlier ? earlier.hasEarlier : d.hasEarlier;
          const other = d.chat.other;
          return (
            <section className={card}>
              <p className={`${hint} flex flex-wrap items-center gap-1.5`}>
                <MessagesSquare className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{d.chat.kind === "team" ? t("chat_team_text") : personTitle(other, t)}</span>
                <span>{t("notes_hint")}</span>
              </p>
              <p role="status" className={other && !other.reachable ? "mt-2 rounded-xl bg-secondary/60 px-3 py-2 text-xs text-muted-foreground" : "hidden"}>{t("chat_unreachable")}</p>
              <div className="mt-3 max-h-[60vh] overflow-y-auto rounded-xl border border-border/60 bg-background/40 p-3">
                <div className={hasEarlier ? "mb-3 text-center" : "hidden"}>
                  <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void showEarlier(messages[0])}>
                    <span>{site("support_earlier")}</span>
                  </Button>
                </div>
                <p className={messages.length === 0 ? hint : "hidden"}>{t("chat_empty")}</p>
                <ul className="space-y-2">
                  {messages.map((m) => {
                    const name = m.authorName ?? t("chat_admin");
                    const translation = translated(m).translation;
                    const shown: SupportMessage = {
                      id: m.id, seq: m.seq, author: m.mine ? "operator" : "customer", body: m.body, createdAt: m.createdAt, attachments: m.attachments,
                      ...(m.mine ? { authorName: t("chat_you") } : {}),
                      ...(translation ? { translation } : {}),
                      ...(m.expired ? { expired: true } : {}),
                    };
                    return (
                      <MessageBubble key={m.id} message={shown} viewer="operator" urlFn={urlFn} customerLabel={name}>
                        <RequestCard message={m} other={other} t={t} busy={busy} onTransfer={(requestId, to) => void handOver(requestId, to)} />
                      </MessageBubble>
                    );
                  })}
                </ul>
                <div ref={end} />
              </div>

              <div role="alert" className={retry ? "mt-3 rounded-xl border border-destructive/40 bg-card/70 px-3 py-2 text-xs text-foreground" : "hidden"}>
                <span>{site("support_err_upload")}</span>{" "}
                <span className="text-muted-foreground">{retry?.files.map((item) => item.file.name).join(", ") ?? ""}</span>{" "}
                <button type="button" disabled={busy} onClick={() => void retryUploads()} className="font-medium underline underline-offset-4"><span>{site("support_retry_upload")}</span></button>
              </div>

              <form onSubmit={(event) => { event.preventDefault(); void post("text"); }} className="mt-3 space-y-2">
                <Textarea value={body} maxLength={SUPPORT_BODY_MAX} rows={3} placeholder={t("chat_ph")} aria-label={t("chat_ph")} disabled={busy}
                  onChange={(event) => setBody(event.target.value)} />
                <FilePickerRow picker={picker} disabled={busy} />
                <Button type="submit" size="sm" disabled={busy}>
                  <Loader2 className={busy ? "h-4 w-4 animate-spin" : "hidden"} aria-hidden="true" />
                  <Send className={busy ? "hidden" : "h-4 w-4"} aria-hidden="true" />
                  <span>{site("support_send")}</span>
                </Button>
              </form>

              <div className="mt-4 space-y-2 border-t border-border/60 pt-3">
                <h2 className="text-sm font-semibold text-foreground">{t("chat_share_title")}</h2>
                <div className="flex flex-wrap items-center gap-2">
                  <input value={reference} onChange={(event) => setReference(event.target.value)} maxLength={20} placeholder={t("chat_ref_ph")} aria-label={t("chat_ref_ph")}
                    disabled={busy} className={`${field} min-w-0 flex-1 sm:max-w-xs`} />
                  <Button type="button" size="sm" variant="outline" disabled={busy || !reference.trim()} onClick={() => void post("share")}><span>{t("chat_share")}</span></Button>
                  <Button type="button" size="sm" variant="outline" disabled={busy || !reference.trim()} onClick={() => void post("assist")}><span>{t("chat_ask")}</span></Button>
                </div>
                <p className={hint}>{t("collab_hint")}</p>
              </div>
            </section>
          );
        }}
      </Loaded>
    </Frame>
  );
}
