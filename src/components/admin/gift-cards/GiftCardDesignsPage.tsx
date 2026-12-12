// Admin → Gift cards. Every button calls a server function that authorizes
// the caller again; this page only reflects stored values.
import { useCallback, useEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useQueryClient } from "@tanstack/react-query";
import { ShieldCheck, Star, Trash2, Upload } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { GiftDesignFace, type GiftCardTexts, type GiftFaceEdit } from "@/components/store/GiftCardFace";
import {
  StorageBadges, badge, button, card, danger, errorText, field, fileSize, fileToBase64, fill, hint, label, primary, type T,
} from "@/components/admin/site-design/shared";
import {
  deleteGiftDesignFn, loadGiftDesignGrantsFn, loadGiftDesignsAdminFn, setDefaultGiftDesignFn, setGiftDesignGrantFn,
  setGiftDesignPublishedFn, updateGiftDesignFn, uploadGiftDesignFn, type GiftDesignGrantRow,
} from "@/lib/gift-cards/gift-cards.functions";
import {
  DEFAULT_GIFT_BACK_LAYOUT, DEFAULT_GIFT_LAYOUT, GIFT_ALIGNS, GIFT_BACK_LAYERS, GIFT_DESIGN_CATEGORY_MAX, GIFT_DESIGN_MAX_BYTES,
  GIFT_DESIGN_NAME_MAX, GIFT_FONTS, GIFT_FONT_VALUES, GIFT_LAYERS, GIFT_LAYER_SIDE, GIFT_PLATES, GIFT_SIZE_MAX, GIFT_SIZE_MIN, dragGiftLayer,
  type GiftDesignAdmin, type GiftDesignRemovalOutcome, type GiftDesignRights, type GiftDesignRole, type GiftLayer, type GiftLayerId, type GiftLayout,
} from "@/lib/gift-cards/model";
import { CARD_FONTS } from "@/lib/greeting-card/types";
import { LANGS, useI18n, type Lang } from "@/lib/i18n";
import { GIFT_CARD_I18N } from "@/lib/i18n/locales/gift-card";
import { STUDIO } from "@/lib/i18n/locales/studio";
import type { StorageState } from "@/lib/site-design/model";
import { gc } from "./i18n";

type Answer = { ok: true; rights: GiftDesignRights; designs: GiftDesignAdmin[] } | { ok: false; code: string };
type View = { kind: "loading" } | { kind: "forbidden" } | { kind: "failed" } | { kind: "ready"; rights: GiftDesignRights; designs: GiftDesignAdmin[] };

/** The card's standard texts in one language, exactly as the store builds them. */
function textsFor(lang: Lang, amount: number, back = false): GiftCardTexts {
  const own = GIFT_CARD_I18N[lang];
  return {
    brand: "JOY",
    // The common reverse side is headed by the card's name ("JOY Gift Card").
    title: own[back ? "gift_card_name" : "gift_card_title"] ?? "",
    amount: `${amount} ${STUDIO[lang]["studio_credits_word"] ?? ""}`,
    description: own["gift_card_back_desc"] ?? "",
    greeting: own["gift_card_back_title"] ?? "",
  };
}

const outcomeText = (t: T, o: GiftDesignRemovalOutcome): string => {
  if (o.result === "partial") return fill(t("out_partial"), { r2: t(`area_${o.r2}`), b2: t(`area_${o.b2}`) });
  if (o.result === "not_started") return fill(t("out_not_started"), { reason: o.reason });
  return t(`out_${o.result}`);
};

export function GiftCardDesignsPage() {
  const { lang } = useI18n();
  const t: T = (key) => gc(lang, key);
  const queryClient = useQueryClient();
  const load = useServerFn(loadGiftDesignsAdminFn);
  const publish = useServerFn(setGiftDesignPublishedFn);
  const makeDefault = useServerFn(setDefaultGiftDesignFn);
  const [view, setView] = useState<View>({ kind: "loading" });
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);

  /** Shows what the server stored; the store's cached list is dropped so it reads the change. */
  const apply = useCallback((result: Answer, done?: string): boolean => {
    if (result.ok) {
      setView({ kind: "ready", rights: result.rights, designs: result.designs });
      void queryClient.invalidateQueries({ queryKey: ["gift-card-designs"] });
      setNotice(done ? { tone: "ok", text: done } : null);
      return true;
    }
    if (result.code === "forbidden") setView({ kind: "forbidden" });
    else setNotice({ tone: "error", text: errorText((key) => gc(lang, key), result.code) });
    return false;
  }, [lang, queryClient]);

  useEffect(() => {
    let active = true;
    void load().then((result) => {
      if (!active) return;
      if (result.ok) setView({ kind: "ready", rights: result.rights, designs: result.designs });
      else setView({ kind: result.code === "forbidden" ? "forbidden" : "failed" });
    }).catch(() => { if (active) setView({ kind: "failed" }); });
    return () => { active = false; };
  }, [load]);

  async function run(action: () => Promise<Answer>, done?: string): Promise<boolean> {
    setBusy(true);
    try { return apply(await action(), done); } catch { setNotice({ tone: "error", text: t("err_unavailable") }); return false; } finally { setBusy(false); }
  }

  const all = view.kind === "ready" ? view.designs : [];
  const designs = all.filter((d) => d.role === "front");
  const backs = all.filter((d) => d.role === "back");
  const sharedBack = backs.find((d) => d.published && d.url) ?? null;
  const current = designs.find((d) => d.isDefault) ?? null;
  const edited = all.find((d) => d.id === editing) ?? null;
  const removed = all.find((d) => d.id === deleting) ?? null;

  const item = (d: GiftDesignAdmin) => {
    const isBack = d.role === "back";
    return (
      <li key={d.id} className="min-w-0 rounded-xl border border-border/60 bg-background p-3">
        <div className="relative aspect-[8/5] w-full overflow-hidden rounded-2xl bg-muted">
          {d.url
            ? isBack
              ? <GiftDesignFace side="back" url={d.url} layout={d.layout} layers={GIFT_BACK_LAYERS} texts={textsFor(lang, 20, true)} />
              : <GiftDesignFace side="front" url={d.url} layout={d.layout} texts={textsFor(lang, 20)} />
            : <span className={`${hint} absolute inset-0 flex items-center justify-center p-3 text-center`}>{t("no_picture")}</span>}
        </div>
        <p className="mt-2 truncate text-sm font-medium text-foreground">{d.name}</p>
        <p className={`${hint} truncate`}>{isBack ? t("role_back") : d.category || "—"} · {d.width}×{d.height} · {fileSize(d.bytes)}</p>
        <div className="mt-2 flex flex-wrap gap-1">
          <span className={badge}>{d.published ? (isBack ? t("back_in_effect") : t("published")) : t("hidden")}</span>
          {d.isDefault && <span className={badge}>{t("store_default")}</span>}
          {d.removal && <span className={`${badge} border-destructive/50 text-destructive`}>{t("removal_badge")}</span>}
          <StorageBadges t={t} storage={d.storage as StorageState} />
        </div>
        <div className="mt-3 flex flex-wrap gap-1.5">
          {d.removal ? (
            <button type="button" className={danger} disabled={busy} onClick={() => setDeleting(d.id)}>
              <Trash2 className="h-3.5 w-3.5" /> {t("retry_delete")}
            </button>
          ) : (
            <>
              <button type="button" className={button} disabled={busy} onClick={() => setEditing(d.id)}>{t("edit_preview")}</button>
              <button type="button" className={button} disabled={busy}
                onClick={() => void run(() => publish({ data: { id: d.id, published: !d.published } }))}>
                {d.published ? t("hide") : isBack ? t("back_publish") : t("publish")}
              </button>
              {!isBack && (
                <button type="button" className={button} disabled={busy || (!d.published && !d.isDefault)} title={d.published ? undefined : t("default_needs_publish")}
                  onClick={() => void run(() => makeDefault({ data: { id: d.isDefault ? null : d.id } }))}>
                  {d.isDefault ? t("unset_default") : t("make_default")}
                </button>
              )}
              <button type="button" className={danger} disabled={busy} onClick={() => setDeleting(d.id)}>
                <Trash2 className="h-3.5 w-3.5" /> {t("delete")}
              </button>
            </>
          )}
        </div>
      </li>
    );
  };

  return (
    <div className="mx-auto max-w-6xl">
      <h1 className="font-display text-2xl font-semibold text-foreground">{t("title")}</h1>
      <p className={`${hint} mt-1 max-w-3xl`}>{t("intro")}</p>
      {view.kind === "loading" && <p className={`${hint} mt-6`}>{t("loading")}</p>}
      {view.kind === "forbidden" && <p role="alert" className="mt-6 text-sm text-destructive">{t("forbidden")}</p>}
      {view.kind === "failed" && <p role="alert" className="mt-6 text-sm text-destructive">{t("err_unavailable")}</p>}
      {view.kind === "ready" && (
        <div className="mt-6 space-y-6">
          {notice && (
            <p role={notice.tone === "error" ? "alert" : "status"} className={`rounded-lg border px-3 py-2 text-sm ${notice.tone === "error" ? "border-destructive/50 text-destructive" : "border-border/60 text-foreground"}`}>
              {notice.text}
            </p>
          )}
          <UploadForm t={t} busy={busy} onUpload={(data, upload) => run(() => upload({ data }), t("uploaded"))} />

          <section className={card}>
            <p className="text-sm text-foreground">
              <Star className="mr-1 inline h-4 w-4 text-primary" />
              {current ? `${t("store_default")}: ${current.name}` : t("store_default_standard")}
            </p>
            {designs.length === 0 && <p className={`${hint} mt-3`}>{t("empty")}</p>}
            <ul className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {designs.map(item)}
            </ul>
          </section>

          <section className={card}>
            <h2 className="text-sm font-semibold text-foreground">{t("back_title")}</h2>
            <p className={`${hint} mt-1 max-w-3xl`}>{t("back_hint")}</p>
            <p className="mt-2 text-sm text-foreground">{sharedBack ? `${t("back_in_effect")}: ${sharedBack.name}` : t("back_none")}</p>
            <ul className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {backs.map(item)}
            </ul>
          </section>

          {view.rights.superAdmin && <Permissions t={t} />}
        </div>
      )}

      {edited && (
        <DesignEditor key={edited.id} t={t} lang={lang} design={edited} shared={edited.role === "front" ? sharedBack : null} busy={busy} onClose={() => setEditing(null)}
          onSave={async (data, save) => { if (await run(() => save({ data }), t("saved"))) setEditing(null); }} />
      )}
      {removed && (
        <DeleteDialog key={removed.id} t={t} design={removed} onClose={() => setDeleting(null)}
          onDone={(designsNow) => {
            if (view.kind === "ready") setView({ ...view, designs: designsNow });
            void queryClient.invalidateQueries({ queryKey: ["gift-card-designs"] });
          }} />
      )}
    </div>
  );
}

function UploadForm({ t, busy, onUpload }: {
  t: T; busy: boolean;
  onUpload: (data: { name: string; category: string; role: GiftDesignRole; dataBase64: string }, upload: ReturnType<typeof useServerFn<typeof uploadGiftDesignFn>>) => Promise<boolean>;
}) {
  const upload = useServerFn(uploadGiftDesignFn);
  const input = useRef<HTMLInputElement>(null);
  const [name, setName] = useState("");
  const [category, setCategory] = useState("");
  const [role, setRole] = useState<GiftDesignRole>("front");
  const [file, setFile] = useState<File | null>(null);
  const [sending, setSending] = useState(false);
  const tooLarge = file !== null && file.size > GIFT_DESIGN_MAX_BYTES;

  async function submit() {
    if (!file || tooLarge) return;
    setSending(true);
    try {
      const sent = await onUpload({ name: name.trim() || file.name.replace(/\.[^.]+$/, "").slice(0, GIFT_DESIGN_NAME_MAX) || "Design", category: role === "back" ? "" : category.trim(), role, dataBase64: await fileToBase64(file) }, upload);
      if (sent) { setName(""); setFile(null); if (input.current) input.current.value = ""; }
    } finally { setSending(false); }
  }

  return (
    <section className={card}>
      <h2 className="flex items-center gap-1.5 text-sm font-semibold text-foreground"><Upload className="h-4 w-4" /> {t("upload_title")}</h2>
      <p className={`${hint} mt-1`}>{t("upload_hint")}</p>
      <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className={label}>{t("role")}
          <select className={`${field} mt-1`} value={role} onChange={(e) => setRole(e.target.value === "back" ? "back" : "front")}>
            <option value="front">{t("role_front")}</option>
            <option value="back">{t("role_back")}</option>
          </select>
          {role === "back" && <span className={`${hint} mt-1 block font-normal`}>{t("role_back_hint")}</span>}
        </label>
        <label className={label}>{t("file")}
          <input ref={input} type="file" accept="image/png,image/webp,image/jpeg" className={`${field} mt-1`} onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        </label>
        <label className={label}>{t("name")}
          <input className={`${field} mt-1`} value={name} maxLength={GIFT_DESIGN_NAME_MAX} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className={label}>{t("category")}
          <input className={`${field} mt-1`} value={category} disabled={role === "back"} maxLength={GIFT_DESIGN_CATEGORY_MAX} onChange={(e) => setCategory(e.target.value)} />
          <span className={`${hint} mt-1 block font-normal`}>{t("category_hint")}</span>
        </label>
      </div>
      {tooLarge && <p role="alert" className="mt-2 text-xs text-destructive">{t("err_too_large")}</p>}
      <button type="button" className={`${primary} mt-3`} disabled={busy || sending || !file || tooLarge} onClick={() => void submit()}>
        {sending ? t("uploading") : t("upload")}
      </button>
    </section>
  );
}

function DesignEditor({ t, lang, design, shared, busy, onClose, onSave }: {
  t: T; lang: Lang; design: GiftDesignAdmin; busy: boolean; onClose: () => void;
  /** The published common reverse side, shown (not edited) while a front design is open. */
  shared: GiftDesignAdmin | null;
  onSave: (data: { id: string; name: string; category: string; layout: GiftLayout }, save: ReturnType<typeof useServerFn<typeof updateGiftDesignFn>>) => Promise<void>;
}) {
  const save = useServerFn(updateGiftDesignFn);
  const [name, setName] = useState(design.name);
  const [category, setCategory] = useState(design.category);
  const [layout, setLayout] = useState<GiftLayout>(design.layout);
  const [active, setActive] = useState<GiftLayerId>("title");
  const [previewLang, setPreviewLang] = useState<Lang>(lang);
  const [amount, setAmount] = useState(100);
  const isBack = design.role === "back";
  // With a common reverse side in effect, a front design has only its front texts to place.
  const tabs: readonly GiftLayerId[] = isBack ? GIFT_BACK_LAYERS : shared ? GIFT_LAYERS.filter((id) => GIFT_LAYER_SIDE[id] === "front") : GIFT_LAYERS;
  const layer = layout[active];
  const side = isBack ? "back" : GIFT_LAYER_SIDE[active];
  const texts = textsFor(previewLang, amount, isBack);
  const change = (patch: Partial<GiftLayer>) => setLayout((prev) => {
    const next = { ...prev[active], ...patch };
    // A box never reaches past the right or bottom edge of the card.
    return { ...prev, [active]: { ...next, w: Math.min(next.w, 100 - next.x), h: Math.min(next.h, 100 - next.y) } };
  });
  // Dragging on the preview: the pointer's travel, in percent of the card, moves
  // or resizes the layer from where it stood when the drag began.
  const stopDrag = useRef<(() => void) | null>(null);
  useEffect(() => () => stopDrag.current?.(), []);
  const edit: GiftFaceEdit = {
    active,
    onGrab: (id, mode, event) => {
      event.preventDefault();
      event.stopPropagation();
      setActive(id);
      const rect = event.currentTarget.closest("[data-gift-face]")?.getBoundingClientRect();
      if (!rect || rect.width === 0 || rect.height === 0) return;
      stopDrag.current?.();
      const start = layout[id];
      const fromX = event.clientX;
      const fromY = event.clientY;
      const move = (ev: PointerEvent) => {
        const dx = ((ev.clientX - fromX) / rect.width) * 100;
        const dy = ((ev.clientY - fromY) / rect.height) * 100;
        setLayout((prev) => ({ ...prev, [id]: dragGiftLayer(start, mode, dx, dy) }));
      };
      const stop = () => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", stop);
        window.removeEventListener("pointercancel", stop);
        stopDrag.current = null;
      };
      stopDrag.current = stop;
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", stop);
      window.addEventListener("pointercancel", stop);
    },
  };
  const slider = (key: "x" | "y" | "w" | "h" | "size", text: string, min: number, max: number, step: number) => (
    <label className={label}>{text}: {layer[key]}
      <input type="range" className="mt-1 block w-full" min={min} max={max} step={step} value={layer[key]} onChange={(e) => change({ [key]: Number(e.target.value) })} />
    </label>
  );

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-h-[92vh] max-w-4xl overflow-y-auto">
        <DialogTitle>{t("editor_title")}: {design.name}</DialogTitle>
        <DialogDescription>{t("preview_hint")}</DialogDescription>
        <div className="grid gap-5 lg:grid-cols-2">
          <div className="min-w-0 space-y-3">
            <p className={hint}>{t("drag_hint")}</p>
            {(isBack ? (["back"] as const) : (["front", "back"] as const)).map((s) => (
              <div key={s}>
                <p className={hint}>{t(`side_${s}`)}{s === "back" && shared ? ` · ${t("back_shared_note")}` : ""}</p>
                <div className="relative mt-1 aspect-[8/5] w-full">
                  {s === "back" && shared?.url
                    ? <GiftDesignFace side="back" url={shared.url} layout={shared.layout} layers={GIFT_BACK_LAYERS} texts={textsFor(previewLang, amount, true)} />
                    : design.url
                    ? <GiftDesignFace side={s} url={design.url} layout={layout} texts={texts} edit={edit} {...(isBack ? { layers: GIFT_BACK_LAYERS } : {})} />
                    : <span className={`${hint} absolute inset-0 flex items-center justify-center rounded-2xl bg-muted`}>{t("no_picture")}</span>}
                </div>
              </div>
            ))}
            <div className="grid grid-cols-2 gap-3">
              <label className={label}>{t("preview_lang")}
                <select className={`${field} mt-1`} value={previewLang} onChange={(e) => setPreviewLang(LANGS.find((l) => l.code === e.target.value)?.code ?? lang)}>
                  {LANGS.map((l) => <option key={l.code} value={l.code}>{l.label}</option>)}
                </select>
              </label>
              <label className={label}>{t("preview_amount")}
                <select className={`${field} mt-1`} value={amount} onChange={(e) => setAmount(Number(e.target.value))}>
                  {[10, 20, 50, 100].map((v) => <option key={v} value={v}>{v}</option>)}
                </select>
              </label>
            </div>
          </div>

          <div className="min-w-0 space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <label className={label}>{t("name")}
                <input className={`${field} mt-1`} value={name} maxLength={GIFT_DESIGN_NAME_MAX} onChange={(e) => setName(e.target.value)} />
              </label>
              <label className={label}>{t("category")}
                <input className={`${field} mt-1`} value={category} maxLength={GIFT_DESIGN_CATEGORY_MAX} onChange={(e) => setCategory(e.target.value)} />
              </label>
            </div>
            <div>
              <p className={label}>{t("layers")}</p>
              <div role="tablist" className="mt-1 flex flex-wrap gap-1.5">
                {tabs.map((id) => (
                  <button key={id} type="button" role="tab" aria-selected={id === active} onClick={() => setActive(id)}
                    className={`${button} ${id === active ? "border-primary bg-primary/10" : ""}`}>
                    {isBack && id === "title" ? t("layer_back_title") : t(`layer_${id}`)}
                  </button>
                ))}
              </div>
              <p className={`${hint} mt-1`}>{t(`side_${side}`)}{active === "greeting" ? ` · ${t("greeting_note")}` : ""}</p>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              {slider("x", t("pos_x"), 0, 90, 1)}
              {slider("y", t("pos_y"), 0, 90, 1)}
              {slider("w", t("box_width"), 10, 100 - layer.x, 1)}
              {slider("size", t("text_size"), GIFT_SIZE_MIN, GIFT_SIZE_MAX, 0.1)}
              {slider("h", t("area_height"), 0, 100 - layer.y, 1)}
              <label className={label}>{t("font")}
                <select className={`${field} mt-1`} value={layer.font} onChange={(e) => change({ font: GIFT_FONT_VALUES.find((f) => f === e.target.value) ?? layer.font })}>
                  {GIFT_FONTS.map((f) => <option key={f} value={f}>{t(`font_${f}`)}</option>)}
                  {CARD_FONTS.map((f) => <option key={f.value} value={f.value}>{f.label}</option>)}
                </select>
              </label>
              <label className={label}>{t("color")}
                <input type="color" className="mt-1 block h-9 w-full rounded-md border border-border/60 bg-background" value={layer.color} onChange={(e) => change({ color: e.target.value })} />
              </label>
              <label className={label}>{t("align")}
                <select className={`${field} mt-1`} value={layer.align} onChange={(e) => change({ align: GIFT_ALIGNS.find((a) => a === e.target.value) ?? layer.align })}>
                  {GIFT_ALIGNS.map((a) => <option key={a} value={a}>{t(`align_${a}`)}</option>)}
                </select>
              </label>
              <label className={label}>{t("plate")}
                <select className={`${field} mt-1`} value={layer.plate} onChange={(e) => change({ plate: GIFT_PLATES.find((p) => p === e.target.value) ?? layer.plate })}>
                  {GIFT_PLATES.map((p) => <option key={p} value={p}>{t(`plate_${p}`)}</option>)}
                </select>
              </label>
            </div>
            <button type="button" className={button} onClick={() => setLayout(isBack ? DEFAULT_GIFT_BACK_LAYOUT : DEFAULT_GIFT_LAYOUT)}>{t("reset_layout")}</button>
          </div>
        </div>
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className={button} disabled={busy} onClick={onClose}>{t("cancel")}</button>
          <button type="button" className={primary} disabled={busy || !name.trim()} onClick={() => void onSave({ id: design.id, name: name.trim(), category: category.trim(), layout }, save)}>
            {busy ? t("saving") : t("save")}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function DeleteDialog({ t, design, onClose, onDone }: {
  t: T; design: GiftDesignAdmin; onClose: () => void; onDone: (designs: GiftDesignAdmin[]) => void;
}) {
  const remove = useServerFn(deleteGiftDesignFn);
  const [typed, setTyped] = useState("");
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  async function confirm() {
    setRunning(true);
    try {
      const answer = await remove({ data: { id: design.id, confirmation: typed } });
      if (!answer.ok) { setResult({ tone: "error", text: errorText(t, answer.code) }); return; }
      onDone(answer.designs);
      const fine = answer.outcome.result === "deleted" || answer.outcome.result === "retained" || answer.outcome.result === "already_deleted";
      setResult({ tone: fine ? "ok" : "error", text: outcomeText(t, answer.outcome) });
    } catch {
      setResult({ tone: "error", text: t("err_unavailable") });
    } finally {
      setRunning(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !running) onClose(); }}>
      <DialogContent className="max-w-md">
        <DialogTitle>{t("del_title")}</DialogTitle>
        <DialogDescription>{design.name}</DialogDescription>
        {result ? (
          <p role={result.tone === "error" ? "alert" : "status"} className={`text-sm ${result.tone === "error" ? "text-destructive" : "text-foreground"}`}>{result.text}</p>
        ) : (
          <>
            <p className="text-sm text-muted-foreground">{t("del_text")}</p>
            <label className={label}>{t("del_type")}
              <input className={`${field} mt-1`} value={typed} autoComplete="off" onChange={(e) => setTyped(e.target.value)} />
            </label>
          </>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className={button} disabled={running} onClick={onClose}>{result ? t("close") : t("cancel")}</button>
          {!result && (
            <button type="button" className={danger} disabled={running || typed !== "DELETE"} onClick={() => void confirm()}>
              <Trash2 className="h-3.5 w-3.5" /> {running ? t("del_running") : t("delete")}
            </button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function Permissions({ t }: { t: T }) {
  const load = useServerFn(loadGiftDesignGrantsFn);
  const change = useServerFn(setGiftDesignGrantFn);
  const [rows, setRows] = useState<GiftDesignGrantRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [pending, setPending] = useState(false);

  const reload = useCallback(async () => {
    try {
      const result = await load();
      setRows(result.ok ? result.rows : null);
      setFailed(!result.ok);
    } catch {
      setRows(null);
      setFailed(true);
    }
  }, [load]);
  useEffect(() => { void reload(); }, [reload]);

  async function toggle(userId: string, grant: boolean) {
    setPending(true);
    let ok = false;
    try { ok = (await change({ data: { userId, grant } })).ok; } catch { ok = false; }
    // The ticks always show what is stored, never what was clicked.
    await reload();
    if (!ok) setFailed(true);
    setPending(false);
  }

  return (
    <section className={card}>
      <h2 className="flex items-center gap-1.5 text-sm font-semibold text-foreground"><ShieldCheck className="h-4 w-4" /> {t("perm_title")}</h2>
      <p className={`${hint} mt-1`}>{t("perm_hint")}</p>
      {failed && <p role="alert" className="mt-2 text-xs text-destructive">{t("err_unavailable")}</p>}
      {rows && rows.length === 0 && <p className={`${hint} mt-2`}>{t("perm_none")}</p>}
      {rows && rows.length > 0 && (
        <ul className="mt-3 space-y-2">
          {rows.map((r) => (
            <li key={r.userId} className="rounded-lg border border-border/60 bg-background px-3 py-2">
              <p className="truncate text-xs font-medium text-foreground">{r.email ?? r.userId} · {t(`role_${r.role}`)}</p>
              <label className="mt-2 flex items-center gap-1.5 text-xs text-foreground">
                <input type="checkbox" checked={r.granted} disabled={pending} onChange={(e) => void toggle(r.userId, e.target.checked)} />
                {t("perm_name")}
              </label>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
