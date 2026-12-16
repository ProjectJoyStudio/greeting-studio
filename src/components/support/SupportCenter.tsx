import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useRouterState } from "@tanstack/react-router";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ArrowLeft, CheckCircle2, FileText, Loader2, Paperclip, Plus, Send, Star, X } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/lib/auth/AuthContext";
import { useI18n } from "@/lib/i18n";
import { supportAiAnswerFn, supportAiHumanFn } from "@/lib/support/ai.functions";
import { useSupportLive } from "@/lib/support/live";
import {
  recentSupportError, supportContextFor, SUPPORT_BODY_MAX, SUPPORT_FILE_ACCEPT, SUPPORT_FILE_BYTES_MAX, SUPPORT_FILES_MAX, SUPPORT_SUBJECT_MAX,
  type SupportAttachment, type SupportMessage, type SupportScope, type SupportStatus, type SupportSummary, type SupportTranslation,
} from "@/lib/support/model";
import { rateSupportRequestFn } from "@/lib/support/stats.functions";
import { RATING_COMMENT_MAX, type SupportRating } from "@/lib/support/stats-model";
import { useSupportTranslations } from "@/lib/support/translate";
import {
  createSupportRequestFn, listSupportRequestsFn, loadEarlierSupportMessagesFn, loadSupportRequestFn, resolveSupportRequestFn,
  sendSupportMessageFn, supportAttachmentUrlFn, uploadSupportAttachmentFn,
} from "@/lib/support/support.functions";

// Customer support: the customer's own requests, a new-request form and the conversation.
// Used by the floating support panel and by the Support section of the dashboard.

export const SUPPORT_KEYS = {
  all: ["support"] as const,
  list: (scope: SupportScope) => ["support", "list", scope] as const,
  request: (id: string) => ["support", "request", id] as const,
  unread: ["support", "unread"] as const,
};

type Picked = { key: string; file: File };
type Retry = { messageId: string; files: Picked[] };
type View = { name: "list" } | { name: "new" } | { name: "request"; id: string; retry?: Retry };

const DRAFT_KEY = "pj_support_draft";
const ALLOWED_NAME = /\.(png|jpe?g|webp|gif|pdf|txt|log)$/i;

const STATUS_STYLE: Record<SupportStatus, string> = {
  open: "bg-primary/15 text-foreground",
  in_progress: "bg-primary/15 text-foreground",
  waiting_customer: "bg-accent text-accent-foreground",
  resolved: "bg-secondary text-muted-foreground",
  closed: "bg-secondary text-muted-foreground",
};

export function StatusBadge({ status }: { status: SupportStatus }) {
  const { t } = useI18n();
  return (
    <span className={`inline-flex shrink-0 items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${STATUS_STYLE[status]}`}>
      <span>{t(`support_status_${status}`)}</span>
    </span>
  );
}

function useWhen() {
  const { lang } = useI18n();
  return (iso: string) => {
    try { return new Intl.DateTimeFormat(lang, { dateStyle: "medium", timeStyle: "short" }).format(new Date(iso)); } catch { return iso; }
  };
}

const fileSize = (bytes: number) => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

/** Chosen files with the same limits the server enforces. */
export function useFilePicker() {
  const { t } = useI18n();
  const [picked, setPicked] = useState<Picked[]>([]);
  const add = (list: FileList | null) => {
    if (!list) return;
    const next = [...picked];
    for (const file of Array.from(list)) {
      if (next.length >= SUPPORT_FILES_MAX) { toast.error(t("support_err_file_limit")); break; }
      if (!ALLOWED_NAME.test(file.name)) { toast.error(t("support_err_file_type")); continue; }
      if (file.size <= 0 || file.size > SUPPORT_FILE_BYTES_MAX) { toast.error(t("support_err_file_size")); continue; }
      next.push({ key: crypto.randomUUID(), file });
    }
    setPicked(next);
  };
  return { picked, add, remove: (key: string) => setPicked((list) => list.filter((p) => p.key !== key)), clear: () => setPicked([]) };
}

/** Uploads files to one message and returns those that were not stored. */
export function useUploader(uploadFn: typeof uploadSupportAttachmentFn = uploadSupportAttachmentFn) {
  const upload = useServerFn(uploadFn);
  const { t } = useI18n();
  return async (messageId: string, files: Picked[]): Promise<Picked[]> => {
    const failed: Picked[] = [];
    for (const item of files) {
      const form = new FormData();
      form.set("messageId", messageId);
      form.set("key", item.key);
      form.set("file", item.file);
      try {
        const result = await upload({ data: form });
        if (result.ok) continue;
        if (result.code === "type") toast.error(t("support_err_file_type"));
        else if (result.code === "size") toast.error(t("support_err_file_size"));
        else if (result.code === "limit") toast.error(t("support_err_file_limit"));
        else failed.push(item);
      } catch { failed.push(item); }
    }
    return failed;
  };
}

export function FilePickerRow({ picker, disabled }: { picker: ReturnType<typeof useFilePicker>; disabled: boolean }) {
  const { t } = useI18n();
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="space-y-2">
      <input
        ref={input} type="file" multiple accept={SUPPORT_FILE_ACCEPT} className="hidden"
        onChange={(event) => { picker.add(event.target.files); event.target.value = ""; }}
      />
      <ul className={picker.picked.length ? "space-y-1" : "hidden"}>
        {picker.picked.map((item) => (
          <li key={item.key} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 rounded-lg border border-border/60 bg-background/60 px-2.5 py-1.5 text-xs">
            <span className="min-w-0 truncate">{item.file.name}</span>
            <button type="button" onClick={() => picker.remove(item.key)} disabled={disabled} aria-label={t("support_remove_file")} className="rounded p-0.5 text-muted-foreground hover:text-foreground">
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Button type="button" variant="outline" size="sm" disabled={disabled || picker.picked.length >= SUPPORT_FILES_MAX} onClick={() => input.current?.click()}>
          <Paperclip className="h-4 w-4" aria-hidden="true" />
          <span>{t("support_attach")}</span>
        </Button>
        <span className="text-xs text-muted-foreground">{t("support_attach_hint")}</span>
      </div>
    </div>
  );
}

export function sendErrorText(t: (key: string) => string, code: string): string {
  if (code === "invalid") return t("support_err_invalid");
  if (code === "closed") return t("support_closed_note");
  return t("support_err_send");
}

function RequestList({ onOpen, onNew }: { onOpen: (id: string) => void; onNew: () => void }) {
  const { t } = useI18n();
  const when = useWhen();
  const [scope, setScope] = useState<SupportScope>("active");
  const load = useServerFn(listSupportRequestsFn);
  const list = useInfiniteQuery({
    queryKey: SUPPORT_KEYS.list(scope),
    queryFn: ({ pageParam }) => load({ data: { scope, offset: pageParam } }),
    initialPageParam: 0,
    getNextPageParam: (last, pages) => (last.ok && last.hasMore ? pages.reduce((total, page) => total + (page.ok ? page.items.length : 0), 0) : undefined),
    retry: false,
    refetchOnWindowFocus: false,
  });
  const pages = list.data?.pages ?? [];
  const failed = list.isError || pages.some((page) => !page.ok);
  const items: SupportSummary[] = pages.flatMap((page) => (page.ok ? page.items : []));

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
        <div role="tablist" className="flex min-w-0 gap-1 rounded-xl bg-secondary/60 p-1">
          {(["active", "done"] as const).map((value) => (
            <button
              key={value} type="button" role="tab" aria-selected={scope === value} onClick={() => setScope(value)}
              className={`min-w-0 flex-1 truncate rounded-lg px-3 py-1.5 text-sm transition ${scope === value ? "bg-background text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground"}`}
            >
              <span>{t(value === "active" ? "support_tab_active" : "support_tab_done")}</span>
            </button>
          ))}
        </div>
        <Button type="button" size="sm" onClick={onNew}>
          <Plus className="h-4 w-4" aria-hidden="true" />
          <span>{t("support_new")}</span>
        </Button>
      </div>

      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto">
        {failed ? (
          <div role="alert" className="rounded-2xl border border-destructive/40 bg-card/70 p-4 text-sm text-foreground">
            <span>{t("support_load_error")}</span>{" "}
            <button type="button" onClick={() => void list.refetch()} className="font-medium underline underline-offset-4"><span>{t("support_retry")}</span></button>
          </div>
        ) : list.isPending ? (
          <div className="h-20 animate-pulse rounded-2xl border border-border/60 bg-card/50" aria-busy="true" />
        ) : items.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-border/70 bg-card/50 p-6 text-center text-sm text-muted-foreground">
            <span>{t(scope === "active" ? "support_empty_active" : "support_empty_done")}</span>
          </p>
        ) : (
          items.map((item) => (
            <button
              key={item.id} type="button" onClick={() => onOpen(item.id)}
              className="block w-full rounded-2xl border border-border/60 bg-card/70 p-3 text-left transition hover:border-primary/50"
            >
              <span className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2">
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium text-foreground">{item.subject}</span>
                  <span className="mt-0.5 block text-xs text-muted-foreground">{item.reference}</span>
                </span>
                <span className="flex shrink-0 items-center gap-1.5">
                  <span
                    className={item.unread > 0 ? "inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1.5 text-xs font-semibold text-primary-foreground" : "hidden"}
                    aria-label={t("support_unread")}
                  >
                    {item.unread}
                  </span>
                  <StatusBadge status={item.status} />
                </span>
              </span>
              <span className={item.preview ? "mt-2 block truncate text-xs text-muted-foreground" : "hidden"}>{item.preview}</span>
              <span className="mt-1 block text-xs text-muted-foreground">{when(item.lastMessageAt)}</span>
            </button>
          ))
        )}
        <div className={list.hasNextPage ? "pt-1 text-center" : "hidden"}>
          <Button type="button" variant="outline" size="sm" disabled={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>
            <span>{t("support_more")}</span>
          </Button>
        </div>
      </div>
    </div>
  );
}

function NewRequest({ onBack, onCreated }: { onBack: () => void; onCreated: (id: string, retry?: Retry) => void }) {
  const { t, lang } = useI18n();
  const client = useQueryClient();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const search = useRouterState({ select: (state) => state.location.search as Record<string, unknown> });
  const create = useServerFn(createSupportRequestFn);
  const uploadAll = useUploader();
  const picker = useFilePicker();
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [errorRef, setErrorRef] = useState<string | null>(null);
  // One key per request being written: a repeated or retried submit can never create a second request.
  const key = useRef<string | null>(null);

  useEffect(() => {
    setErrorRef(recentSupportError());
    try {
      const saved = JSON.parse(window.sessionStorage.getItem(DRAFT_KEY) ?? "null") as { subject?: unknown; body?: unknown } | null;
      if (typeof saved?.subject === "string") setSubject(saved.subject.slice(0, SUPPORT_SUBJECT_MAX));
      if (typeof saved?.body === "string") setBody(saved.body.slice(0, SUPPORT_BODY_MAX));
    } catch { /* no saved draft */ }
  }, []);
  const remember = (nextSubject: string, nextBody: string) => {
    try { window.sessionStorage.setItem(DRAFT_KEY, JSON.stringify({ subject: nextSubject, body: nextBody })); } catch { /* storage unavailable */ }
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    if (!subject.trim() || (!body.trim() && picker.picked.length === 0)) { toast.error(t("support_err_invalid")); return; }
    setBusy(true);
    try {
      key.current ??= crypto.randomUUID();
      const result = await create({
        data: {
          key: key.current, subject, body, language: lang, withFiles: picker.picked.length > 0,
          context: supportContextFor(pathname, search, errorRef),
        },
      });
      if (!result.ok) { toast.error(sendErrorText(t, result.code)); return; }
      const failed = await uploadAll(result.messageId, picker.picked);
      try { window.sessionStorage.removeItem(DRAFT_KEY); } catch { /* storage unavailable */ }
      key.current = null;
      void client.invalidateQueries({ queryKey: SUPPORT_KEYS.all });
      toast.success(t("support_sent").replace("{ref}", result.reference ?? ""));
      onCreated(result.requestId, failed.length ? { messageId: result.messageId, files: failed } : undefined);
    } catch {
      toast.error(t("support_err_send"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={(event) => void submit(event)} className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto">
      <button type="button" onClick={onBack} className="inline-flex items-center gap-1.5 self-start text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        <span>{t("support_back")}</span>
      </button>
      <div className="space-y-1.5">
        <Label htmlFor="support-subject"><span>{t("support_f_subject")}</span></Label>
        <Input
          id="support-subject" value={subject} maxLength={SUPPORT_SUBJECT_MAX} placeholder={t("support_f_subject_ph")} disabled={busy}
          onChange={(event) => { setSubject(event.target.value); remember(event.target.value, body); }}
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="support-body"><span>{t("support_f_message")}</span></Label>
        <Textarea
          id="support-body" value={body} maxLength={SUPPORT_BODY_MAX} rows={5} placeholder={t("support_f_message_ph")} disabled={busy}
          onChange={(event) => { setBody(event.target.value); remember(subject, event.target.value); }}
        />
      </div>
      <FilePickerRow picker={picker} disabled={busy} />
      <p className="rounded-xl bg-secondary/60 px-3 py-2 text-xs text-muted-foreground">
        <span>{t("support_context_note")}</span>
        <span className={errorRef ? "mt-1 block" : "hidden"}>
          <span>{t("support_context_error")}</span>{": "}<span className="font-mono">{errorRef ?? ""}</span>
        </span>
      </p>
      <Button type="submit" disabled={busy} className="self-start">
        <Loader2 className={busy ? "h-4 w-4 animate-spin" : "hidden"} aria-hidden="true" />
        <span>{t("support_create")}</span>
      </Button>
    </form>
  );
}

type UrlFn = typeof supportAttachmentUrlFn;

function AttachmentLink({ file, urlFn = supportAttachmentUrlFn }: { file: SupportAttachment; urlFn?: UrlFn }) {
  const { t } = useI18n();
  const getUrl = useServerFn(urlFn);
  const open = async () => {
    // Opened during the click, so the browser does not block the new tab.
    const tab = window.open("", "_blank");
    if (tab) tab.opener = null;
    try {
      const result = await getUrl({ data: { id: file.id } });
      if (!result.ok) throw new Error("unavailable");
      if (tab) tab.location.href = result.url; else window.location.assign(result.url);
    } catch {
      tab?.close();
      toast.error(t("support_open_file_error"));
    }
  };
  return (
    <button type="button" onClick={() => void open()} className="grid w-full grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 rounded-lg border border-border/60 bg-background/70 px-2.5 py-1.5 text-left text-xs hover:border-primary/50">
      <FileText className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
      <span className="min-w-0 truncate text-foreground">{file.name}</span>
      <span className="shrink-0 text-muted-foreground">{fileSize(file.size)}</span>
    </button>
  );
}

/**
 * A text with its automatic translation. The translation is shown first and marked as one;
 * the reader can switch to the original and back. While a translation is being prepared, or
 * when it is unavailable, the original is shown. Every state keeps its own element, hidden
 * with a class, because browser page translation breaks conditional text.
 */
export function TranslatedBody({ body, translation }: { body: string; translation?: SupportTranslation | undefined }) {
  const { t } = useI18n();
  const [original, setOriginal] = useState(false);
  const done = translation?.state === "done" ? translation : null;
  const note = "mt-1 text-[11px] text-muted-foreground";
  return (
    <>
      <p className={body ? "whitespace-pre-wrap break-words" : "hidden"}>{done && !original ? done.text : body}</p>
      <p className={done ? `${note} flex flex-wrap items-center gap-x-2` : "hidden"}>
        <span className={original ? "hidden" : ""}>{t("support_tr_label")}</span>
        <span className={original ? "" : "hidden"}>{t("support_tr_original")}</span>
        <button type="button" onClick={() => setOriginal((shown) => !shown)} className="font-medium underline underline-offset-4">
          <span className={original ? "hidden" : ""}>{t("support_tr_show_original")}</span>
          <span className={original ? "" : "hidden"}>{t("support_tr_show_translation")}</span>
        </button>
      </p>
      <p className={translation?.state === "pending" ? note : "hidden"}><span>{t("support_tr_pending")}</span></p>
      <p className={translation?.state === "failed" ? note : "hidden"}><span>{t("support_tr_failed")}</span></p>
    </>
  );
}

/** One message. `viewer` says whose side of the conversation is shown on the right. */
export function MessageBubble({ message, viewer = "customer", urlFn, customerLabel, children }: {
  message: SupportMessage; viewer?: "customer" | "operator"; urlFn?: UrlFn; customerLabel?: string; children?: ReactNode;
}) {
  const { t } = useI18n();
  const when = useWhen();
  const mine = message.author === viewer;
  const author = message.author === "customer" ? (viewer === "customer" ? t("support_you") : (customerLabel ?? t("support_you")))
    : message.author === "system" ? t("support_system")
    // An automatic answer is always shown as coming from the AI assistant, never as a person.
    : message.author === "assistant" ? t("support_ai_name")
    // The operator's public display name when one was recorded; never an employee identifier.
    : (message.authorName || t("support_team"));
  return (
    <li className={`flex ${mine ? "justify-end" : "justify-start"}`}>
      <div className={`max-w-[85%] rounded-2xl px-3 py-2 text-sm ${mine ? "bg-primary/15 text-foreground" : "border border-border/60 bg-card text-foreground"}`}>
        <div className="mb-1 flex flex-wrap items-baseline gap-x-2 text-xs text-muted-foreground">
          <span className="font-medium">{author}</span>
          <span className={message.author === "assistant" ? "rounded bg-primary/10 px-1 py-0.5 text-[10px] font-medium text-primary" : "hidden"}>{t("support_ai_label")}</span>
          <span>{when(message.createdAt)}</span>
          <span className={message.authorId && message.author !== "customer" ? "break-all font-mono text-[10px]" : "hidden"}>{message.authorId ?? ""}</span>
        </div>
        {message.expired
          ? <p className="text-xs italic text-muted-foreground"><span>{t("support_expired")}</span></p>
          : <TranslatedBody body={message.body} translation={message.translation} />}
        {children}
        <div className={message.attachments.length ? "mt-2 space-y-1" : "hidden"}>
          {message.attachments.map((file) => <AttachmentLink key={file.id} file={file} {...(urlFn ? { urlFn } : {})} />)}
        </div>
      </div>
    </li>
  );
}

/**
 * Optional rating of a completed request: one to five and a short comment. Nothing is asked
 * for and nothing is sent unless the customer chooses to; a rating can be given again later,
 * and every one of them is kept.
 */
function RatingBox({ requestId, rating, onSaved }: { requestId: string; rating: SupportRating | null; onSaved: () => void }) {
  const { t } = useI18n();
  const rate = useServerFn(rateSupportRequestFn);
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(0);
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const shown = rating && !editing;
  const stars = shown ? rating.rating : value;
  const submit = async () => {
    if (busy || value < 1) return;
    setBusy(true);
    try {
      const result = await rate({ data: { requestId, rating: value, comment } });
      if (!result.ok) { toast.error(t("support_err_send")); return; }
      toast.success(t("support_rate_thanks"));
      setEditing(false);
      setValue(0);
      setComment("");
      onSaved();
    } catch { toast.error(t("support_err_send")); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-2 rounded-xl border border-border/60 bg-card/70 px-3 py-2">
      <p className="text-xs font-medium text-foreground"><span>{t(shown ? "support_rate_yours" : "support_rate_title")}</span></p>
      <div className="flex items-center gap-1" role="group" aria-label={t("support_rate_title")}>
        {[1, 2, 3, 4, 5].map((n) => (
          <button key={n} type="button" disabled={busy || Boolean(shown)} aria-pressed={stars >= n} aria-label={`${n} / 5`} onClick={() => setValue(n)}
            className="rounded p-0.5 text-muted-foreground transition hover:text-primary disabled:hover:text-muted-foreground">
            <Star className={stars >= n ? "h-5 w-5 fill-primary text-primary" : "h-5 w-5"} aria-hidden="true" />
          </button>
        ))}
        <button type="button" className={shown ? "ml-2 text-xs text-muted-foreground underline underline-offset-4 hover:text-foreground" : "hidden"} onClick={() => setEditing(true)}>
          <span>{t("support_rate_change")}</span>
        </button>
      </div>
      <p className={shown && rating.comment ? "whitespace-pre-wrap break-words text-xs text-muted-foreground" : "hidden"}>{shown ? rating.comment ?? "" : ""}</p>
      <div className={shown ? "hidden" : "space-y-2"}>
        <Textarea value={comment} maxLength={RATING_COMMENT_MAX} rows={2} placeholder={t("support_rate_comment_ph")} aria-label={t("support_rate_comment_ph")} disabled={busy}
          onChange={(event) => setComment(event.target.value)} />
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" size="sm" variant="outline" disabled={busy || value < 1} onClick={() => void submit()}><span>{t("support_rate_send")}</span></Button>
          <span className="text-xs text-muted-foreground">{t("support_rate_hint")}</span>
        </div>
      </div>
    </div>
  );
}

function Conversation({ id, initialRetry, onBack }: { id: string; initialRetry?: Retry; onBack: () => void }) {
  const { t, lang } = useI18n();
  const client = useQueryClient();
  const load = useServerFn(loadSupportRequestFn);
  const loadEarlier = useServerFn(loadEarlierSupportMessagesFn);
  const send = useServerFn(sendSupportMessageFn);
  const resolve = useServerFn(resolveSupportRequestFn);
  const askAi = useServerFn(supportAiAnswerFn);
  const askHuman = useServerFn(supportAiHumanFn);
  const [thinking, setThinking] = useState(false);
  const asked = useRef(new Set<string>());
  const uploadAll = useUploader();
  const picker = useFilePicker();
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState<Retry | null>(initialRetry ?? null);
  const [earlier, setEarlier] = useState<{ messages: SupportMessage[]; hasEarlier: boolean } | null>(null);
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const key = useRef<string | null>(null);
  const end = useRef<HTMLDivElement>(null);

  // The customer's current site language is the language replies are translated into.
  const detail = useQuery({ queryKey: [...SUPPORT_KEYS.request(id), lang], queryFn: () => load({ data: { id, lang } }), retry: false, refetchOnWindowFocus: false });
  const request = detail.data?.ok ? detail.data.request : null;
  const messages = [...(earlier?.messages ?? []), ...(request?.messages ?? [])];
  const hasEarlier = earlier ? earlier.hasEarlier : (request?.hasEarlier ?? false);
  const lastId = request?.messages.at(-1)?.id;
  const translated = useSupportTranslations({ kind: "message", scopeId: id, as: "customer", lang }, messages);

  useEffect(() => {
    if (lastId) end.current?.scrollIntoView({ block: "nearest" });
  }, [lastId]);
  // The unread counter and the list change once the conversation was opened.
  useEffect(() => {
    if (request) void client.invalidateQueries({ queryKey: SUPPORT_KEYS.unread });
  }, [request?.id, client]); // eslint-disable-line react-hooks/exhaustive-deps

  const refresh = () => {
    void client.invalidateQueries({ queryKey: SUPPORT_KEYS.all });
  };

  // The AI assistant looks at the customer's latest message after it was sent (also when the
  // conversation is opened again), once per message; sending never waits for it. Nothing is
  // asked while the assistant is switched off or after a person took over.
  const last = request?.messages.at(-1);
  const aiTurn = Boolean(request && last && last.author === "customer" && request.status === "open"
    && request.ai.state !== "handed_over" && (request.ai.on || request.ai.state === "active"));
  useEffect(() => {
    if (!aiTurn || !last || asked.current.has(last.id)) return;
    asked.current.add(last.id);
    setThinking(true);
    askAi({ data: { requestId: id } })
      .catch(() => undefined)
      .finally(() => { setThinking(false); void client.invalidateQueries({ queryKey: SUPPORT_KEYS.all }); });
  }, [aiTurn, last?.id, id, askAi, client]); // eslint-disable-line react-hooks/exhaustive-deps

  const talkToPerson = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const result = await askHuman({ data: { requestId: id } });
      if (!result.ok) toast.error(t("support_err_send"));
      refresh();
    } catch { toast.error(t("support_err_send")); } finally { setBusy(false); }
  };

  const showEarlier = async () => {
    const first = messages[0];
    if (!first || loadingEarlier) return;
    setLoadingEarlier(true);
    try {
      const result = await loadEarlier({ data: { id, before: first.seq, lang } });
      if (result.ok) setEarlier({ messages: [...result.messages, ...(earlier?.messages ?? [])], hasEarlier: result.hasEarlier });
      else toast.error(t("support_load_error"));
    } catch { toast.error(t("support_load_error")); } finally { setLoadingEarlier(false); }
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    if (!body.trim() && picker.picked.length === 0) return;
    setBusy(true);
    try {
      key.current ??= crypto.randomUUID();
      const result = await send({ data: { requestId: id, key: key.current, body, language: lang, withFiles: picker.picked.length > 0 } });
      if (!result.ok) { toast.error(sendErrorText(t, result.code)); return; }
      const failed = await uploadAll(result.messageId, picker.picked);
      key.current = null;
      setBody("");
      picker.clear();
      if (failed.length) { setRetry({ messageId: result.messageId, files: failed }); toast.error(t("support_err_upload")); }
      refresh();
    } catch {
      toast.error(t("support_err_send"));
    } finally {
      setBusy(false);
    }
  };

  const retryUploads = async () => {
    if (!retry || busy) return;
    setBusy(true);
    try {
      const failed = await uploadAll(retry.messageId, retry.files);
      setRetry(failed.length ? { messageId: retry.messageId, files: failed } : null);
      if (failed.length) toast.error(t("support_err_upload"));
      refresh();
    } finally { setBusy(false); }
  };

  const markResolved = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const result = await resolve({ data: { id } });
      if (!result.ok) toast.error(t("support_err_send"));
      refresh();
    } catch { toast.error(t("support_err_send")); } finally { setBusy(false); }
  };

  const back = (
    <button type="button" onClick={onBack} className="inline-flex items-center gap-1.5 self-start text-sm text-muted-foreground hover:text-foreground">
      <ArrowLeft className="h-4 w-4" aria-hidden="true" />
      <span>{t("support_back")}</span>
    </button>
  );

  if (!request) {
    return (
      <div className="flex min-h-0 flex-1 flex-col gap-3">
        {back}
        {detail.isPending ? (
          <div className="h-24 animate-pulse rounded-2xl border border-border/60 bg-card/50" aria-busy="true" />
        ) : (
          <div role="alert" className="rounded-2xl border border-destructive/40 bg-card/70 p-4 text-sm text-foreground">
            <span>{t("support_load_error")}</span>{" "}
            <button type="button" onClick={() => void detail.refetch()} className="font-medium underline underline-offset-4"><span>{t("support_retry")}</span></button>
          </div>
        )}
      </div>
    );
  }

  const closed = request.status === "closed";
  const resolved = request.status === "resolved";
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      {back}
      <div className="rounded-2xl border border-border/60 bg-card/70 p-3">
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2">
          <h3 className="min-w-0 break-words text-sm font-semibold text-foreground">{request.subject}</h3>
          <StatusBadge status={request.status} />
        </div>
        <p className="mt-1 text-xs text-muted-foreground">
          <span>{t("support_ref")}</span>{" "}<span className="select-all font-mono text-foreground">{request.reference}</span>
        </p>
        <div className={closed || resolved ? "hidden" : "mt-2"}>
          <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void markResolved()}>
            <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
            <span>{t("support_resolve")}</span>
          </Button>
        </div>
      </div>

      <div className="min-h-32 flex-1 overflow-y-auto rounded-2xl border border-border/60 bg-background/40 p-3">
        <div className={hasEarlier ? "mb-3 text-center" : "hidden"}>
          <Button type="button" variant="outline" size="sm" disabled={loadingEarlier} onClick={() => void showEarlier()}>
            <span>{t("support_earlier")}</span>
          </Button>
        </div>
        <ul className="space-y-2">
          {messages.map((message) => <MessageBubble key={message.id} message={translated(message)} />)}
        </ul>
        <p className={thinking ? "mt-2 flex items-center gap-1.5 text-xs text-muted-foreground" : "hidden"}>
          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          <span>{t("support_ai_thinking")}</span>
        </p>
        <div ref={end} />
      </div>

      <div className={request.ai.state === "active" && !closed && !resolved ? "flex flex-wrap items-center gap-2 rounded-xl bg-secondary/60 px-3 py-2 text-xs text-muted-foreground" : "hidden"}>
        <span className="min-w-0 flex-1">{t("support_ai_note")}</span>
        <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void talkToPerson()}>
          <span>{t("support_ai_human")}</span>
        </Button>
      </div>
      <p className={request.ai.state === "handed_over" && !closed && !resolved && !messages.some((m) => m.author === "operator") ? "rounded-xl bg-secondary/60 px-3 py-2 text-xs text-muted-foreground" : "hidden"}>
        <span>{t("support_ai_handed")}</span>
      </p>

      {(closed || resolved) && <RatingBox requestId={id} rating={request.rating} onSaved={refresh} />}

      <div role="alert" className={retry ? "rounded-xl border border-destructive/40 bg-card/70 px-3 py-2 text-xs text-foreground" : "hidden"}>
        <span>{t("support_err_upload")}</span>{" "}
        <span className="text-muted-foreground">{retry?.files.map((item) => item.file.name).join(", ") ?? ""}</span>{" "}
        <button type="button" disabled={busy} onClick={() => void retryUploads()} className="font-medium underline underline-offset-4"><span>{t("support_retry_upload")}</span></button>
      </div>

      {closed ? (
        <p className="rounded-xl bg-secondary/60 px-3 py-2 text-xs text-muted-foreground"><span>{t("support_closed_note")}</span></p>
      ) : (
        <form onSubmit={(event) => void submit(event)} className="space-y-2">
          <p className={resolved ? "rounded-xl bg-secondary/60 px-3 py-2 text-xs text-muted-foreground" : "hidden"}><span>{t("support_resolved_note")}</span></p>
          <Textarea
            value={body} maxLength={SUPPORT_BODY_MAX} rows={2} placeholder={t("support_reply_ph")} aria-label={t("support_reply_ph")} disabled={busy}
            onChange={(event) => setBody(event.target.value)}
          />
          <FilePickerRow picker={picker} disabled={busy} />
          <Button type="submit" size="sm" disabled={busy}>
            <Loader2 className={busy ? "h-4 w-4 animate-spin" : "hidden"} aria-hidden="true" />
            <Send className={busy ? "hidden" : "h-4 w-4"} aria-hidden="true" />
            <span>{t("support_send")}</span>
          </Button>
        </form>
      )}
    </div>
  );
}

/**
 * `active` is false while the floating panel is closed: nothing is subscribed or
 * reloaded then, and everything is reloaded once when the panel is opened again.
 */
export function SupportCenter({ initialRequestId, active = true }: { initialRequestId?: string; active?: boolean }) {
  const [view, setView] = useState<View>(initialRequestId ? { name: "request", id: initialRequestId } : { name: "list" });
  const client = useQueryClient();
  const { user } = useAuth();
  const reload = () => { void client.invalidateQueries({ queryKey: SUPPORT_KEYS.all }); };
  // Replies, status changes and unread counters arrive without a manual refresh.
  useSupportLive(user ? `user_id=eq.${user.id}` : null, active && user !== null, reload);
  const wasActive = useRef(active);
  useEffect(() => {
    if (active && !wasActive.current) reload();
    wasActive.current = active;
  }, [active]); // eslint-disable-line react-hooks/exhaustive-deps
  if (view.name === "new") {
    return <NewRequest onBack={() => setView({ name: "list" })} onCreated={(id, retry) => setView(retry ? { name: "request", id, retry } : { name: "request", id })} />;
  }
  if (view.name === "request") {
    return <Conversation key={view.id} id={view.id} {...(view.retry ? { initialRetry: view.retry } : {})} onBack={() => setView({ name: "list" })} />;
  }
  return <RequestList onOpen={(id) => setView({ name: "request", id })} onNew={() => setView({ name: "new" })} />;
}
