import { cardAllowanceText, independentCardText } from "@/lib/greeting-card/independent-copy";
import { listCardAllowancePackages } from "@/lib/greeting-card/attempts.functions";
import { useRef, useState } from "react";
import { notifyDeliveryProblem, notifyMarkingHold } from "@/components/content-marking/marking-hold";
import { holdCode, holdKindOf } from "@/lib/content-marking/hold";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Download, Loader2, Plus, Trash2, X, Share2 } from "lucide-react";
import { toast } from "sonner";

import { DashboardPageHeader } from "@/components/dashboard/DashboardLayout";
import { CardPreview } from "@/components/greeting-card/CardPreview";
import { CardFileShareDialog } from "@/components/greeting-card/CardFileShareDialog";
import { useI18n } from "@/lib/i18n";
import { useAuth } from "@/lib/auth/AuthContext";
import {
  deleteOwnCard,
  listOwnCards,
  markCardDelivered,
  listRecoveredCards,
  saveCardProject,
  storeFinalCardImage,
} from "@/lib/greeting-card/cards.functions";
import { normalizeTextDesign } from "@/lib/greeting-card/types";
import { downloadFinalCard } from "@/lib/greeting-card/compose";
import { finalCardBlob, saveBlobAs } from "@/lib/greeting-card/card-export";
import { getCardExport } from "@/lib/content-marking/release.functions";
import { useAiPreviewMarks } from "@/hooks/use-ai-preview-marks";
import { keepFinalOnDownload, uploadFinalCardImage } from "@/lib/greeting-card/save-final";
import { getCardDelivery, requestCardMp4, markCardMp4Delivered, reserveCardPng } from "@/lib/music/card-delivery.functions";
import { cardDeliveryErrorText, cardMp4StatusText } from "@/lib/music/card-delivery-copy";
import { verifiedMp4File, downloadDeliveryFile } from "@/lib/music/delivery-file";

class CardPreparationNotice extends Error {}

export const Route = createFileRoute("/dashboard/cards")({
  validateSearch: (search: Record<string,unknown>): { savedPage?: number; draftPage?: number; completedPage?: number; allowancePage?: number } => {
    const out: { savedPage?: number; draftPage?: number; completedPage?: number; allowancePage?: number } = {};
    for (const key of ['savedPage','draftPage','completedPage','allowancePage'] as const) {
      const n = Number(search[key]); if (Number.isFinite(n) && n > 0) out[key] = Math.min(1_000_000,Math.floor(n));
    }
    return out;
  },
  head: () => ({ meta: [
    { title: "My greeting cards — Project Joy" },
    { name: "description", content: "Continue your greeting card orders and download the exact recovered PNG or musical MP4." },
    { property: "og:title", content: "My greeting cards — Project Joy" },
    { property: "og:description", content: "Manage your own Project Joy greeting cards and recovered final files." },
    { property: "og:type", content: "website" },
    { name: "twitter:card", content: "summary" },
  ] }),
  component: MyCardsPage,
});

function MyCardsPage() {
  const { t, lang } = useI18n();
  const { user } = useAuth();
  const navigate = useNavigate({ from: "/dashboard/cards" });
  const pages = Route.useSearch();
  const savedPage = pages.savedPage ?? 0, draftPage = pages.draftPage ?? 0, completedPage = pages.completedPage ?? 0, allowancePage = pages.allowancePage ?? 0;
  const queryClient = useQueryClient();
  const fetchAllowance = useServerFn(listCardAllowancePackages);
  const { data: allowance, isError: allowanceError, refetch: retryAllowance } = useQuery({ queryKey: ["my-card-allowance", user?.id, allowancePage], queryFn: () => fetchAllowance({ data:{page:allowancePage} }), enabled: Boolean(user), retry: false });
  const fetchCards = useServerFn(listOwnCards);
  const removeCard = useServerFn(deleteOwnCard);
  const saveProject = useServerFn(saveCardProject);
  const storeFinal = useServerFn(storeFinalCardImage);
  const loadCardDelivery = useServerFn(getCardDelivery), startCardMp4 = useServerFn(requestCardMp4), deliverCardMp4 = useServerFn(markCardMp4Delivered);
  const reservePng = useServerFn(reserveCardPng);
  const preparedPng = useRef(new Set<string>());
  const deliveryJobs = useRef(new Map<string,string>());
  const deliverCard = useServerFn(markCardDelivered);
  const fetchRecovered = useServerFn(listRecoveredCards);
  const exportRule = useServerFn(getCardExport);
  /** Downloaded cards our team recovered: free repeat download until the deadline. */
  const { data: recovered } = useQuery({
    queryKey: ["my-greeting-cards", "recovered", completedPage],
    queryFn: () => fetchRecovered({data:{page:completedPage}}),
  });

  async function downloadRecovered(c: NonNullable<typeof recovered>[number]) {
    // The stored file is held for its AI content marking: it is not drawn again in the browser instead.
    if (c.hold) {
      notifyMarkingHold(c.hold, t, () => void queryClient.invalidateQueries({ queryKey: ["my-greeting-cards", "recovered"] }));
      return;
    }
    try {
      if (c.final_url) {
        if (c.media_type === "video/mp4") {
          downloadDeliveryFile(await verifiedMp4File(c.final_url, c.id, c.final_sha256, c.final_size_bytes));
          return;
        }
        const blob = await (await fetch(c.final_url)).blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `project-joy-${c.id}.png`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
      } else if (c.image_url) {
        await downloadFinalCard(c.image_url, c.greeting_text, normalizeTextDesign(c.text_design), `project-joy-${c.id}.png`);
      }
    } catch {
      toast.error(t("gc_err_save"));
    }
  }

  const [open, setOpen] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [share, setShare] = useState<{ id: string; title: string } | null>(null);
  const [sharing, setSharing] = useState<string | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: ["my-greeting-cards", "saved", savedPage],
    queryFn: () => fetchCards({ data: { status: "saved", page:savedPage } }),
  });

  /** Unfinished card orders: they can only be continued, never sent. */
  const { data: drafts } = useQuery({
    queryKey: ["my-greeting-cards", "preview", draftPage],
    queryFn: () => fetchCards({ data: { status: "preview", page:draftPage } }),
  });


  const del = useMutation({
    mutationFn: (cardId: string) => removeCard({ data: { cardId } }),
    onSuccess: () => {
      toast.success(t("gc_deleted"));
      setOpen(null);
      setConfirmDelete(null);
      queryClient.invalidateQueries({ queryKey: ["my-greeting-cards"] });
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : t("gc_err_save")),
  });

  const cards = data ?? [];
  const active = cards.find((c) => c.id === open) ?? null;
  // Previews that will carry the visible AI icon when released (nothing while marking is off).
  const aiMarked = useAiPreviewMarks([...cards, ...(drafts ?? [])].map((c) => ({ product: "create_card" as const, ref: `card:${c.id}` })));

  /**
   * The finished picture for a download or a share. While AI content marking is off the browser
   * draws it as before; otherwise it is the file the server releases (see card-export.ts).
   */
  async function cardFile(card: (typeof cards)[number]): Promise<File> {
    if (!card.image_url) throw new Error("media_unavailable");
    if (card.attempt_session_key) {
      const state = await loadCardDelivery({data:{sessionKey:card.attempt_session_key,cardId:card.id}});
      if (state.video) {
        if (!state.jobId || state.status === "failed") {
          await uploadFinalCardImage(storeFinal,card.id,card.image_url,card.greeting_text,normalizeTextDesign(card.text_design));
          await startCardMp4({data:{sessionKey:card.attempt_session_key,cardId:card.id}});
          throw new CardPreparationNotice(cardMp4StatusText(lang,"queued"));
        }
        if (state.hold) throw new Error(holdCode(state.hold));
        if (!state.url || !state.jobId) throw new CardPreparationNotice(cardMp4StatusText(lang,state.status));
        const file = await verifiedMp4File(state.url,card.id,state.sha256,state.sizeBytes);
        deliveryJobs.current.set(card.id,state.jobId);
        return file;
      }
      if (state.hold) throw new Error(holdCode(state.hold));
      let url = state.url;
      if (!state.reserved) {
        await uploadFinalCardImage(storeFinal,card.id,card.image_url,card.greeting_text,normalizeTextDesign(card.text_design));
        url = (await reservePng({data:{sessionKey:card.attempt_session_key,cardId:card.id}})).url;
      }
      if (!url) throw new Error("card_delivery_unavailable");
      const response = await fetch(url);
      if (!response.ok) throw new Error("card_delivery_unavailable");
      const file = new File([await response.blob()],`project-joy-${card.id}.png`,{type:"image/png"});
      preparedPng.current.add(card.id);
      return file;
    }
    const blob = await finalCardBlob(
      { rule: exportRule, store: storeFinal },
      { id: card.id, imageUrl: card.image_url, text: card.greeting_text ?? "", design: normalizeTextDesign(card.text_design) },
    );
    return new File([blob], `project-joy-${card.id}.png`, { type: "image/png" });
  }

  async function downloadCard(card: (typeof cards)[number]) {
    try {
      const file = await cardFile(card);
      saveBlobAs(file, file.name);
    } catch (error) {
      const message = cardDeliveryErrorText(lang,error);
      if (message) toast.error(message); else if (error instanceof CardPreparationNotice) toast.info(error.message); else notifyDeliveryProblem(error, t, "sh_failed", () => void downloadCard(card));
      return;
    }
    await finishCard(card.id, "download");
  }

  /**
   * Download or Share completes the order: the card is marked delivered and
   * leaves the personal account for good. Previewing never does this.
   */
  async function finishCard(cardId: string, channel: string) {
    const done = cards.find((c) => c.id === cardId);
    if (done && !deliveryJobs.current.has(cardId) && !preparedPng.current.has(cardId) && !done.final_storage_path) {
      await keepFinalOnDownload(storeFinal, done.id, done.image_url, done.greeting_text, normalizeTextDesign(done.text_design));
    }
    try {
      const jobId = deliveryJobs.current.get(cardId);
      if (jobId && done?.attempt_session_key) {
        await deliverCardMp4({data:{cardId,sessionKey:done.attempt_session_key,jobId,channel:channel === "share" ? "share" : "download"}});
        deliveryJobs.current.delete(cardId);
      } else await deliverCard({ data: { cardId, channel } });
    } catch {
      toast.error(t("gc_err_save")); return;
    }
    setOpen((cur) => (cur === cardId ? null : cur));
    setShare((cur) => (cur?.id === cardId ? null : cur));
    queryClient.invalidateQueries({ queryKey: ["my-greeting-cards"] });
    queryClient.invalidateQueries({ queryKey: ["my-card-allowance"] });
  }

  /** Sharing always saves first, so a link never points at an unsaved card. */
  async function handleShare(card: (typeof cards)[number]) {
    setSharing(card.id);
    try {
      const design = normalizeTextDesign(card.text_design);
      let finalPath = card.final_storage_path;
      if (!finalPath && user && card.image_url) {
        finalPath = await uploadFinalCardImage(storeFinal, card.id, card.image_url, card.greeting_text, design);
      }
      const res = await saveProject({
        data: {
          cardId: card.id,
          title: card.title ?? "",
          language: card.language ?? lang,
          greetingText: card.greeting_text,
          greetingMode: card.greeting_mode === "keywords" ? "keywords" : "manual",
          keywords: card.keywords ?? [],
          prompt: card.prompt,
          textDesign: design,
          finalStoragePath: finalPath,
          enableShare: false,
        },
      });
      void res;
      queryClient.invalidateQueries({ queryKey: ["my-greeting-cards"] });
      setShare({ id: card.id, title: card.title || t("gc_shared_title") });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t("gc_err_save"));
    } finally {
      setSharing(null);
    }
  }

  function pageControls(field: 'savedPage' | 'draftPage' | 'completedPage' | 'allowancePage', page: number, count: number) {
    if (!page && count < 25) return null;
    return <div className="mb-5 flex items-center gap-3">
      <button disabled={!page} className="rounded-full border border-border px-4 py-2 text-sm disabled:opacity-40" onClick={()=>void navigate({to:'/dashboard/cards',search:prev=>({...prev,[field]:Math.max(0,page-1)})})}>{independentCardText('previous',lang)}</button>
      <span className="text-sm">{page+1}</span>
      <button disabled={count<25} className="rounded-full border border-border px-4 py-2 text-sm disabled:opacity-40" onClick={()=>void navigate({to:'/dashboard/cards',search:prev=>({...prev,[field]:page+1})})}>{independentCardText('next',lang)}</button>
    </div>;
  }
  return (
    <div>
      <DashboardPageHeader titleKey="gc_my_cards_title" subtitleKey="gc_my_cards_sub" />

      <Link
        to="/create-card"
        search={{ fresh: "1" }}
        className="mb-6 inline-flex items-center gap-2 rounded-full bg-primary px-5 py-2.5 text-sm font-medium text-primary-foreground"
      >
        <Plus className="h-4 w-4" />
        {t("gc_new_card")}
      </Link>

      {allowanceError && <div role="alert" className="mb-5 space-y-2"><p>{independentCardText("recoveryError",lang)}</p><button className="rounded-full border border-border px-4 py-2" onClick={() => void retryAllowance()}>{independentCardText("retry",lang)}</button></div>}
      {(allowance ?? []).length > 0 && <section className="mb-6 space-y-3 rounded-2xl border border-border bg-card p-4">
        <h2 className="font-display text-lg font-semibold">{independentCardText("allowance",lang)}</h2>
        {(allowance ?? []).map(item => <div key={item.sessionKey} className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm">{cardAllowanceText(item.attempts.remaining,lang,item.attempts.used>0)}</p>
          <Link to="/create-card" search={{packageKey:item.sessionKey}} className="rounded-full bg-primary px-4 py-2 text-sm text-primary-foreground">{t("gc_resume_continue")}</Link>
        </div>)}
      </section>}
      {pageControls("allowancePage",allowancePage,allowance?.length ?? 0)}
      {pageControls("completedPage",completedPage,recovered?.length ?? 0)}
      {(recovered ?? []).length > 0 && (
        <section className="mb-8" data-testid="recovered-cards">
          <h2 className="mb-3 font-display text-lg font-semibold text-foreground">{independentCardText("completed",lang)}</h2>
          <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
            {(recovered ?? []).map((c) => (
              <article key={c.id} className="overflow-hidden rounded-2xl border border-border/60 bg-card p-3">
                {c.media_type === "video/mp4" && c.final_url ? (
                  <video controls preload="metadata" src={c.final_url} className="block h-auto w-full rounded-xl bg-muted" />
                ) : c.final_url ? (
                  <img
                    src={c.final_url}
                    alt={c.title || t("gc_shared_title")}
                    loading="lazy"
                    className="block h-auto w-full rounded-xl bg-muted"
                  />
                ) : (
                  <CardPreview
                    imageUrl={c.image_url}
                    text={c.greeting_text}
                    design={normalizeTextDesign(c.text_design)}
                    alt={c.title || t("gc_shared_title")}
                  />
                )}
                <div className="mt-3 space-y-1 px-1">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="min-w-0 truncate font-display text-base font-semibold text-foreground">
                      {c.title || t("gc_shared_title")}
                    </h3>
                    <span className="shrink-0 rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary">
                      {independentCardText("completed",lang)}
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {t("gc_recovered_sub")} {c.purge_after ? new Date(c.purge_after).toLocaleString(lang) : "—"}
                  </p>
                  <button
                    onClick={() => void downloadRecovered(c)}
                    className="mt-2 inline-flex items-center gap-1.5 rounded-full border border-border/60 px-3 py-1.5 text-sm hover:bg-secondary"
                  >
                    <Download className="h-3.5 w-3.5" /> {t("gc_recovered_download")}
                  </button>
                </div>
              </article>
            ))}
          </div>
        </section>
      )}

      {pageControls("draftPage",draftPage,drafts?.length ?? 0)}
      {(drafts ?? []).length > 0 && (
        <section className="mb-8">
          <h2 className="mb-3 font-display text-lg font-semibold text-foreground">
            {t("gc_unfinished_title")}
          </h2>
          <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
            {(drafts ?? []).map((c) => (
              <article
                key={c.id}
                className="overflow-hidden rounded-2xl border border-dashed border-border/70 bg-card/60 p-3"
              >
                <CardPreview
                  imageUrl={c.image_url}
                  text={c.greeting_text}
                  design={normalizeTextDesign(c.text_design)}
                  alt={c.prompt}
                  aiMark={aiMarked("create_card", `card:${c.id}`)}
                />
                <div className="mt-3 flex items-center justify-between gap-2 px-1">
                  <h3 className="truncate font-display text-base font-semibold text-foreground">
                    {c.title || t("gc_untitled")}
                  </h3>
                  <span className="shrink-0 rounded-full border border-border/60 px-2.5 py-0.5 text-[11px] uppercase tracking-wide text-muted-foreground">
                    {t("gc_draft_badge")}
                  </span>
                </div>
                <div className="mt-3 px-1">
                  <Link
                    to="/create-card"
                    search={{ cardId: c.id }}
                    className="inline-flex items-center gap-1.5 rounded-full bg-primary px-4 py-2 text-xs font-medium text-primary-foreground"
                  >
                    {t("gc_continue")}
                  </Link>
                </div>
              </article>
            ))}
          </div>
        </section>
      )}


      {pageControls("savedPage",savedPage,cards.length)}
      {isLoading ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> {t("gc_loading")}
        </div>
      ) : cards.length === 0 ? (
        <div className="rounded-2xl border border-border/60 bg-card/70 p-8 text-center text-sm text-muted-foreground">
          {t("gc_empty")}
        </div>
      ) : (
        <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
          {cards.map((c) => {
            const design = normalizeTextDesign(c.text_design);
            return (
              <article key={c.id} className="overflow-hidden rounded-2xl border border-border/60 bg-card/70 p-3">
                <CardPreview imageUrl={c.image_url} text={c.greeting_text} design={design} alt={c.prompt} aiMark={aiMarked("create_card", `card:${c.id}`)} />
                <div className="mt-3 space-y-0.5 px-1">
                  <h3 className="truncate font-display text-base font-semibold text-foreground">
                    {c.title || t("gc_untitled")}
                  </h3>
                  <p className="text-xs text-muted-foreground">
                    {t("gc_created")}: {new Date(c.created_at).toLocaleDateString(lang)}
                  </p>
                  {c.language && (
                    <p className="text-xs uppercase tracking-wide text-muted-foreground">{c.language}</p>
                  )}
                </div>
                <div className="mt-3 flex flex-wrap gap-2 text-xs">
                  <button onClick={() => setOpen(c.id)} className="rounded-full border border-border/60 px-3 py-1.5 hover:bg-secondary">
                    {t("gc_open")}
                  </button>
                  <Link to="/create-card" search={{ cardId: c.id }} className="rounded-full border border-border/60 px-3 py-1.5 hover:bg-secondary">
                    {t("gc_continue")}
                  </Link>
                  <button
                    onClick={() => handleShare(c)}
                    disabled={sharing === c.id}
                    className="inline-flex items-center gap-1.5 rounded-full bg-primary px-3 py-1.5 font-medium text-primary-foreground disabled:opacity-60"
                  >
                    {sharing === c.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Share2 className="h-3.5 w-3.5" />}
                    {t("gc_share")}
                  </button>
                  <button
                    onClick={() => (c.image_url ? void downloadCard(c) : undefined)}
                    className="inline-flex items-center gap-1.5 rounded-full border border-border/60 px-3 py-1.5 hover:bg-secondary"
                  >
                    <Download className="h-3.5 w-3.5" /> {t("gc_download")}
                  </button>
                  <button
                    onClick={() => navigate({ to: "/create-card", search: { fresh: "1" } })}
                    className="inline-flex items-center gap-1.5 rounded-full border border-border/60 px-3 py-1.5 hover:bg-secondary"
                  >
                    <Plus className="h-3.5 w-3.5" /> {t("gc_new_card")}
                  </button>
                  <button
                    onClick={() => setConfirmDelete(c.id)}
                    className="inline-flex items-center gap-1.5 rounded-full border border-destructive/40 px-3 py-1.5 text-destructive hover:bg-destructive/10"
                  >
                    <Trash2 className="h-3.5 w-3.5" /> {t("gc_delete")}
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {active && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 p-5 backdrop-blur-sm">
          <div className="w-full max-w-[min(92vw,720px)]">
            <button
              onClick={() => setOpen(null)}
              className="mb-3 ml-auto flex h-9 w-9 items-center justify-center rounded-full border border-border/60 bg-card"
              aria-label={t("gc_close")}
            >
              <X className="h-4 w-4" />
            </button>
            <CardPreview
              imageUrl={active.image_url}
              text={active.greeting_text}
              design={normalizeTextDesign(active.text_design)}
              alt={active.prompt}
              aiMark={aiMarked("create_card", `card:${active.id}`)}
            />
          </div>
        </div>
      )}

      {confirmDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/70 p-5 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-border/60 bg-card p-6 shadow-xl">
            <h3 className="font-display text-lg font-semibold text-foreground">{t("gc_confirm_delete_title")}</h3>
            <p className="mt-2 text-sm text-muted-foreground">{t("gc_confirm_delete_desc")}</p>
            <div className="mt-6 flex justify-end gap-3">
              <button
                onClick={() => setConfirmDelete(null)}
                className="rounded-full border border-border/60 px-5 py-2.5 text-sm hover:bg-secondary"
              >
                {t("gc_cancel")}
              </button>
              <button
                onClick={() => del.mutate(confirmDelete)}
                className="rounded-full bg-destructive px-5 py-2.5 text-sm font-medium text-destructive-foreground"
              >
                {t("gc_confirm_delete_yes")}
              </button>
            </div>
          </div>
        </div>
      )}

      {share && (
        <CardFileShareDialog
          open
          onClose={() => setShare(null)}
          title={share.title}
          // Sharing completes this card only, leaving the purchased allowance available.
          onShared={() => {
            void finishCard(share.id, "share");
          }}
          prepareFile={async () => {
            const card = cards.find((c) => c.id === share.id);
            if (!card) throw new Error("media_unavailable");
            try {
              return await cardFile(card);
            } catch (error) {
              // A file held for its AI content marking gets its own clear message.
              const kind = holdKindOf(error);
              if (kind) notifyMarkingHold(kind, t);
              throw error;
            }
          }}
          onDownload={() => {
            const card = cards.find((c) => c.id === share.id);
            if (card?.image_url) void downloadCard(card);
          }}
        />
      )}
    </div>
  );
}
