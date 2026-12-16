// Joint Customer Assistance, operator side: the live preview of the customer's project and
// the arrangement controls of a Memory Book page. The composition is what the customer's
// own open editor reports right now (unsaved input included); pictures and videos come from
// the checked assist-media route, are held only in this page's memory and are dropped when
// the session ends. Every change is still only a proposal applied by the customer's editor.
import { useEffect, useState, type ReactNode } from "react";
import { field, hint } from "@/components/admin/greeting-calendar/shared";
import { CardPreview, hexToRgba } from "@/components/greeting-card/CardPreview";
import { LiveVideoPreview } from "@/components/live-cards/LiveVideoPreview";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import {
  MEMORY_BOOK_MAX_DECORATIONS_PER_PAGE, clampFrame, clampPlacedDecoration, clampSlot, emptySlot, findLayout,
  type MemoryBookFrame, type MemoryBookPage, type MemoryBookPhotoSlot, type MemoryBookPlacedDecoration,
} from "@/lib/memory-book/pages";
import { designFromAssistState, reportedBookPage } from "@/lib/support/assist-book";
import { assistJson, type AssistProjectInfo, type AssistState, type AssistValue, type AssistWork } from "@/lib/support/assist-model";
import type { Tr } from "./pages";

// ---- Files of the running session, kept in memory only ----

const held = new Map<string, Promise<string | null>>();
const keyOf = (sessionId: string, ref: string) => `${sessionId}|${ref}`;

async function fetchMedia(sessionId: string, ref: string): Promise<string | null> {
  const token = (await supabase.auth.getSession()).data.session?.access_token;
  if (!token) return null;
  const response = await fetch(`/api/support/assist-media?s=${sessionId}&r=${encodeURIComponent(ref)}`, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" });
  return response.ok ? URL.createObjectURL(await response.blob()) : null;
}

/** Forgets every file of a session: called when it is no longer active. */
export function dropAssistMedia(sessionId: string): void {
  for (const [key, pending] of held) {
    if (!key.startsWith(`${sessionId}|`)) continue;
    held.delete(key);
    void pending.then((url) => { if (url) URL.revokeObjectURL(url); });
  }
}

/** One picture or video of the session's project, or null while loading or when it cannot be shown. */
export function useAssistMedia(sessionId: string, ref: string | null): { url: string | null; failed: boolean } {
  const [result, setResult] = useState<{ ref: string | null; url: string | null; failed: boolean }>({ ref: null, url: null, failed: false });
  useEffect(() => {
    if (!ref) return;
    let stopped = false;
    const key = keyOf(sessionId, ref);
    let pending = held.get(key);
    if (!pending) {
      pending = fetchMedia(sessionId, ref).catch(() => null);
      held.set(key, pending);
    }
    void pending.then((url) => {
      if (!url && held.get(key) === pending) held.delete(key);
      if (!stopped) setResult({ ref, url, failed: url === null });
    });
    return () => { stopped = true; };
  }, [sessionId, ref]);
  return result.ref === ref ? { url: result.url, failed: result.failed } : { url: null, failed: false };
}

function Picture({ sessionId, mediaRef, className, alt = "" }: { sessionId: string; mediaRef: string; className: string; alt?: string }) {
  const { url } = useAssistMedia(sessionId, mediaRef);
  return url ? <img src={url} alt={alt} draggable={false} className={className} /> : <div className={`${className} bg-muted`} aria-hidden="true" />;
}

const text = (state: AssistState, name: string): string => { const value = state[name]; return typeof value === "string" ? value : ""; };

// ---- Previews ----

function CardView({ session }: { session: AssistWork }) {
  const variant = text(session.state, "variant") || session.projectId;
  const { url } = useAssistMedia(session.id, `variant:${variant}`);
  return <CardPreview imageUrl={url} text={text(session.state, "text")} design={designFromAssistState(session.state)} alt="" className="max-w-sm" />;
}

function LiveView({ session, t }: { session: AssistWork; t: Tr }) {
  const { url, failed } = useAssistMedia(session.id, "main");
  if (failed) return <p className={hint}>{t("as_media_failed")}</p>;
  return <div className="max-w-sm"><LiveVideoPreview videoUrl={url} text={text(session.state, "text")} design={designFromAssistState(session.state)} /></div>;
}

function VideoGreetingView({ session, info, t }: { session: AssistWork; info: AssistProjectInfo; t: Tr }) {
  const selected = text(session.state, "selectedScene");
  return (
    <div className="space-y-3">
      <div className={info.people.length ? "" : "hidden"}>
        <p className="text-xs font-medium text-foreground">{t("as_people")}</p>
        <ul className="mt-1 flex flex-wrap gap-2">
          {info.people.map((person) => (
            <li key={person.id} className="w-20 text-center">
              <Picture sessionId={session.id} mediaRef={`person:${person.id}`} className="h-20 w-20 rounded-lg object-cover" />
              <span className="block truncate text-[11px] text-muted-foreground">{person.name}</span>
            </li>
          ))}
        </ul>
      </div>
      <div className={info.scenes.length ? "" : "hidden"}>
        <p className="text-xs font-medium text-foreground">{t("as_scenes")}</p>
        <ul className="mt-1 flex flex-wrap gap-2">
          {info.scenes.map((scene) => (
            <li key={scene} className={`overflow-hidden rounded-lg border-2 ${scene === selected ? "border-primary" : "border-transparent"}`}>
              <Picture sessionId={session.id} mediaRef={`scene:${scene}`} className="h-28 w-28 object-cover" />
            </li>
          ))}
        </ul>
      </div>
      {info.people.length === 0 && info.scenes.length === 0 && <p className={hint}>{t("as_preview_empty")}</p>}
    </div>
  );
}

function BookPhoto({ sessionId, slot }: { sessionId: string; slot: MemoryBookPhotoSlot }) {
  const { url } = useAssistMedia(sessionId, slot.materialId ? `photo:${slot.materialId}` : null);
  if (!url) return null;
  return (
    <img src={url} alt="" draggable={false} className="h-full w-full select-none object-cover"
      style={{ transform: `translate(${slot.offsetX * 100}%, ${slot.offsetY * 100}%) scale(${slot.scale})` }} />
  );
}

function BookDecoration({ sessionId, item, svg }: { sessionId: string; item: MemoryBookPlacedDecoration; svg: boolean }) {
  const { url } = useAssistMedia(sessionId, `decor:${item.decorationId}`);
  if (!url) return null;
  const mask = `url(${url})`;
  return (
    <div className="pointer-events-none absolute" style={{ left: `${item.x}%`, top: `${item.y}%`, width: `${item.size}%`, transform: `translate(-50%, -50%) rotate(${item.rotation}deg)` }}>
      {item.color && svg ? (
        <>
          <img src={url} alt="" draggable={false} className="block w-full opacity-0" />
          <span aria-hidden className="absolute inset-0" style={{ backgroundColor: item.color, maskImage: mask, maskRepeat: "no-repeat", maskSize: "contain", maskPosition: "center" }} />
        </>
      ) : <img src={url} alt="" draggable={false} className="block w-full" />}
    </div>
  );
}

function BookVideo({ sessionId, id, t }: { sessionId: string; id: string; t: Tr }) {
  const [wanted, setWanted] = useState(false);
  const { url, failed } = useAssistMedia(sessionId, wanted ? `video:${id}` : null);
  if (url) return <video src={url} controls muted playsInline className="h-full w-full bg-foreground object-cover" />;
  return (
    <div className="flex h-full w-full items-center justify-center bg-foreground/80 p-1">
      <Button type="button" size="sm" variant="secondary" disabled={wanted && !failed} onClick={() => setWanted(true)}>
        <span>{t(failed ? "as_media_failed" : "as_load_video")}</span>
      </Button>
    </div>
  );
}

/** The page the customer has open, drawn the way the book draws it. */
function BookView({ session, info, page, t }: { session: AssistWork; info: AssistProjectInfo; page: MemoryBookPage; t: Tr }) {
  const paper = useAssistMedia(session.id, `paper:${page.pageIndex}`);
  const layout = findLayout(page.layout);
  const design = page.textDesign;
  return (
    <div className="relative w-full max-w-sm overflow-hidden rounded-xl border border-border/60 bg-card"
      style={{ aspectRatio: "3 / 4", containerType: "inline-size", backgroundImage: paper.url ? `url(${paper.url})` : undefined, backgroundSize: "cover", backgroundPosition: "center" }}>
      {layout && (
        <div className="absolute inset-0" style={{ transform: `translate(${page.frame.x}%, ${page.frame.y}%) scale(${page.frame.scale})`, transformOrigin: "center center" }}>
          {layout.areas.map((area, i) => (
            <div key={i} className="absolute overflow-hidden rounded-md bg-muted/40" style={{ left: `${area.left}%`, top: `${area.top}%`, width: `${area.width}%`, height: `${area.height}%` }}>
              <BookPhoto sessionId={session.id} slot={page.slots[i] ?? emptySlot()} />
            </div>
          ))}
        </div>
      )}
      {page.text.trim() && (
        <div className="pointer-events-none absolute select-none" style={{
          left: `${design.x}%`, top: `${design.y}%`, width: `${design.width}%`, transform: "translate(-50%, -50%)", textAlign: design.align, color: design.color,
          fontFamily: design.fontFamily, fontSize: `${design.fontSize}cqw`, lineHeight: 1.25, whiteSpace: "pre-wrap", wordBreak: "break-word",
          textShadow: design.shadow ? "0 2px 10px rgba(0,0,0,0.55)" : undefined, WebkitTextStroke: design.outline ? `0.02em ${design.outlineColor}` : undefined,
          background: design.background ? hexToRgba(design.backgroundColor, design.backgroundOpacity) : undefined,
          padding: design.background ? "0.6em 0.8em" : undefined, borderRadius: design.background ? "0.6em" : undefined,
        }}>{page.text}</div>
      )}
      {page.videoMaterialId && (
        <div className="absolute overflow-hidden rounded-xl" style={{ left: `${page.videoFrame.x}%`, top: `${page.videoFrame.y}%`, width: `${page.videoFrame.width}%`, height: `${page.videoFrame.height}%` }}>
          <BookVideo key={page.videoMaterialId} sessionId={session.id} id={page.videoMaterialId} t={t} />
        </div>
      )}
      {page.decorations.map((item) => (
        <BookDecoration key={item.id} sessionId={session.id} item={item} svg={info.decorations.find((d) => d.id === item.decorationId)?.svg ?? false} />
      ))}
    </div>
  );
}

type Propose = (field: string, value: AssistValue, base: AssistValue) => void;

/** The live picture of the customer's project for the operator of the session, with what can be chosen directly in it. */
export function AssistPreview({ session, info, busy, propose, t }: { session: AssistWork; info: AssistProjectInfo; busy: boolean; propose: Propose; t: Tr }) {
  const page = session.product === "memory_book" ? reportedBookPage(session.state) : null;
  const variant = text(session.state, "variant");
  return (
    <div className="space-y-3 rounded-lg border border-border/60 bg-background/60 p-3">
      <h3 className="text-xs font-semibold text-foreground">{t("as_preview")}</h3>
      {session.product === "create_card" && (
        <>
          <CardView session={session} />
          {info.variants.length > 1 && (
            <div>
              <p className="text-xs font-medium text-foreground">{t("as_f_variant")}</p>
              <ul className="mt-1 flex flex-wrap gap-2">
                {info.variants.map((id) => (
                  <li key={id} className="w-24 space-y-1">
                    <Picture sessionId={session.id} mediaRef={`variant:${id}`} className={`h-24 w-24 rounded-lg border-2 object-cover ${id === variant ? "border-primary" : "border-transparent"}`} />
                    <Button type="button" size="sm" variant="outline" className="w-full" disabled={busy || !variant || id === variant} onClick={() => propose("variant", id, variant)}>
                      <span>{t(id === variant ? "as_chosen" : "as_choose")}</span>
                    </Button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
      {session.product === "live_card" && <LiveView session={session} t={t} />}
      {session.product === "video_greeting" && <VideoGreetingView session={session} info={info} t={t} />}
      {session.product === "memory_book" && (page ? <BookView session={session} info={info} page={page} t={t} /> : <p className={hint}>{t("as_preview_empty")}</p>)}
    </div>
  );
}

// ---- Memory Book page arrangement ----

const num = (raw: string): number => Number(raw.replace(",", "."));
function Num({ label, value, min, max, step, disabled, onChange }: { label: string; value: number; min: number; max: number; step: number; disabled: boolean; onChange: (value: number) => void }) {
  return (
    <label className="flex flex-col gap-1 text-[11px] text-muted-foreground">
      <span>{label}</span>
      <input type="number" className={`${field} w-24`} value={String(value)} min={min} max={max} step={step} disabled={disabled}
        onChange={(event) => { const next = num(event.target.value); if (Number.isFinite(next)) onChange(next); }} />
    </label>
  );
}
function Block({ title, children, canApply, busy, onApply, t }: { title: string; children: ReactNode; canApply: boolean; busy: boolean; onApply: () => void; t: Tr }) {
  return (
    <li className="space-y-2 rounded-lg border border-border/60 bg-background/60 p-3">
      <p className="text-xs font-medium text-foreground">{title}</p>
      {children}
      <Button type="button" size="sm" variant="outline" disabled={busy || !canApply} onClick={onApply}><span>{t("as_apply")}</span></Button>
    </li>
  );
}

/** Which of the book's own photos sits in each area of the layout, and how it is cropped. */
export function SlotsEditor({ title, name, value, layoutId, info, busy, propose, t }: {
  title: string; name: string; value: string; layoutId: string; info: AssistProjectInfo; busy: boolean; propose: Propose; t: Tr;
}) {
  const count = findLayout(layoutId)?.areas.length ?? 0;
  const read = (): MemoryBookPhotoSlot[] => {
    const parsed = assistJson(value);
    const list = Array.isArray(parsed) ? (parsed as MemoryBookPhotoSlot[]) : [];
    return Array.from({ length: count }, (_, i) => clampSlot({ ...emptySlot(), ...(list[i] ?? {}) }));
  };
  const [draft, setDraft] = useState(read);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { setDraft(read()); }, [value, count]);
  if (count === 0) return null;
  const next = JSON.stringify(draft.map(clampSlot));
  const set = (i: number, patch: Partial<MemoryBookPhotoSlot>) => setDraft((list) => list.map((slot, k) => (k === i ? clampSlot({ ...slot, ...patch }) : slot)));
  return (
    <Block title={title} canApply={next !== value} busy={busy} onApply={() => propose(name, next, value)} t={t}>
      {draft.map((slot, i) => (
        <div key={i} className="flex flex-wrap items-end gap-2">
          <label className="flex min-w-0 flex-1 basis-48 flex-col gap-1 text-[11px] text-muted-foreground">
            <span>{t("as_photo")} {i + 1}</span>
            <select className={field} value={slot.materialId ?? ""} disabled={busy}
              onChange={(event) => set(i, event.target.value ? { materialId: event.target.value, offsetX: 0, offsetY: 0, scale: 1 } : emptySlot())}>
              <option value="">{t("as_none")}</option>
              {info.photos.map((photo, k) => <option key={photo.id} value={photo.id}>{photo.name || `${t("as_photo")} ${k + 1}`}</option>)}
            </select>
          </label>
          <Num label={t("as_zoom")} value={slot.scale} min={1} max={4} step={0.1} disabled={busy || !slot.materialId} onChange={(scale) => set(i, { scale })} />
          <Num label={t("as_shift_x")} value={slot.offsetX} min={-1.5} max={1.5} step={0.05} disabled={busy || !slot.materialId} onChange={(offsetX) => set(i, { offsetX })} />
          <Num label={t("as_shift_y")} value={slot.offsetY} min={-1.5} max={1.5} step={0.05} disabled={busy || !slot.materialId} onChange={(offsetY) => set(i, { offsetY })} />
        </div>
      ))}
    </Block>
  );
}

/** Place and size of the whole photo composition on the page. */
export function FrameEditor({ title, name, value, busy, propose, t }: { title: string; name: string; value: string; busy: boolean; propose: Propose; t: Tr }) {
  const read = (): MemoryBookFrame => clampFrame((assistJson(value) ?? null) as Partial<MemoryBookFrame> | null);
  const [draft, setDraft] = useState(read);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { setDraft(read()); }, [value]);
  const next = JSON.stringify(clampFrame(draft));
  return (
    <Block title={title} canApply={next !== value} busy={busy} onApply={() => propose(name, next, value)} t={t}>
      <div className="flex flex-wrap items-end gap-2">
        <Num label={t("as_scale")} value={draft.scale} min={0.35} max={1} step={0.05} disabled={busy} onChange={(scale) => setDraft((f) => clampFrame({ ...f, scale }))} />
        <Num label={t("as_shift_x")} value={draft.x} min={-50} max={50} step={1} disabled={busy} onChange={(x) => setDraft((f) => clampFrame({ ...f, x }))} />
        <Num label={t("as_shift_y")} value={draft.y} min={-50} max={50} step={1} disabled={busy} onChange={(y) => setDraft((f) => clampFrame({ ...f, y }))} />
      </div>
    </Block>
  );
}

/** Decorations of the shared library on the page: add, move, resize, rotate, recolour, take off the page. */
export function DecorationsEditor({ title, name, value, info, busy, propose, t }: {
  title: string; name: string; value: string; info: AssistProjectInfo; busy: boolean; propose: Propose; t: Tr;
}) {
  const read = (): MemoryBookPlacedDecoration[] => { const parsed = assistJson(value); return Array.isArray(parsed) ? (parsed as MemoryBookPlacedDecoration[]).map(clampPlacedDecoration) : []; };
  const [draft, setDraft] = useState(read);
  const [pick, setPick] = useState("");
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { setDraft(read()); }, [value]);
  const next = JSON.stringify(draft);
  const set = (id: string, patch: Partial<MemoryBookPlacedDecoration>) => setDraft((list) => list.map((d) => (d.id === id ? clampPlacedDecoration({ ...d, ...patch }) : d)));
  const nameOf = (id: string) => info.decorations.find((d) => d.id === id)?.name || t("as_decoration");
  const add = () => {
    if (!pick || draft.length >= MEMORY_BOOK_MAX_DECORATIONS_PER_PAGE) return;
    setDraft((list) => [...list, clampPlacedDecoration({ id: crypto.randomUUID(), decorationId: pick, x: 50, y: 50, size: 25, rotation: 0, color: null })]);
  };
  return (
    <Block title={title} canApply={next !== value} busy={busy} onApply={() => propose(name, next, value)} t={t}>
      {draft.map((item) => (
        <div key={item.id} className="flex flex-wrap items-end gap-2 border-b border-border/40 pb-2">
          <span className="min-w-0 flex-1 basis-32 truncate text-xs text-foreground">{nameOf(item.decorationId)}</span>
          <Num label="X, %" value={item.x} min={0} max={100} step={1} disabled={busy} onChange={(x) => set(item.id, { x })} />
          <Num label="Y, %" value={item.y} min={0} max={100} step={1} disabled={busy} onChange={(y) => set(item.id, { y })} />
          <Num label={t("as_size")} value={item.size} min={4} max={100} step={1} disabled={busy} onChange={(size) => set(item.id, { size })} />
          <Num label={t("as_rotation")} value={item.rotation} min={0} max={360} step={5} disabled={busy} onChange={(rotation) => set(item.id, { rotation })} />
          <label className={info.decorations.find((d) => d.id === item.decorationId)?.svg ? "flex flex-col gap-1 text-[11px] text-muted-foreground" : "hidden"}>
            <span>{t("as_f_color")}</span>
            <span className="flex items-center gap-1">
              <input type="checkbox" checked={item.color !== null} disabled={busy} onChange={(event) => set(item.id, { color: event.target.checked ? "#000000" : null })} />
              <input type="color" className="h-9 w-12 rounded-md border border-border/60 bg-background" value={item.color ?? "#000000"} disabled={busy || item.color === null}
                onChange={(event) => set(item.id, { color: event.target.value })} />
            </span>
          </label>
          <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => setDraft((list) => list.filter((d) => d.id !== item.id))}><span>{t("as_take_off")}</span></Button>
        </div>
      ))}
      <div className="flex flex-wrap items-center gap-2">
        <select className={`${field} min-w-0 flex-1 basis-48`} value={pick} disabled={busy} onChange={(event) => setPick(event.target.value)} aria-label={t("as_add_decoration")}>
          <option value="">{t("as_add_decoration")}</option>
          {info.decorations.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        </select>
        <Button type="button" size="sm" variant="ghost" disabled={busy || !pick || draft.length >= MEMORY_BOOK_MAX_DECORATIONS_PER_PAGE} onClick={add}><span>{t("as_add")}</span></Button>
      </div>
    </Block>
  );
}
