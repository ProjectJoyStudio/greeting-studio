// Joint customer assistance in the customer's browser. An operator never touches a
// project: a proposed change arrives here and is applied by the customer's own open
// editor through its ordinary state, so the customer sees it at once and the editor's own
// saving stores it. A change is applied only when the field still holds the value the
// operator saw; otherwise the customer's newer input wins and the operator is told.
import { useEffect, useRef, useSyncExternalStore } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { useAuth } from "@/lib/auth/AuthContext";
import { CARD_FONTS, type CardTextDesign } from "@/lib/greeting-card/types";
import { useI18n } from "@/lib/i18n";
import { ackAssistFn, assistPresenceFn } from "./assist.functions";
import { sameAssistValue, type AssistProduct, type AssistState, type AssistValue } from "./assist-model";
import { useSupportLive } from "./live";
import { supportUnreadFn } from "./support.functions";

/** The same light request as the unread counter of the support button (SUPPORT_KEYS.unread). */
export const ASSIST_PULSE_KEY = ["support", "unread"] as const;

export function useSupportPulse(enabled: boolean) {
  const load = useServerFn(supportUnreadFn);
  return useQuery({ queryKey: ASSIST_PULSE_KEY, queryFn: () => load(), enabled, staleTime: 60_000, retry: false });
}

// Which session an open editor is serving right now, so the indicator sends no second heartbeat.
let attached: string | null = null;
const listeners = new Set<() => void>();
function setAttached(id: string | null) {
  if (attached === id) return;
  attached = id;
  for (const listener of listeners) listener();
}
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export const useAssistAttached = (): string | null => useSyncExternalStore(subscribe, () => attached, () => null);

export interface AssistAdapter {
  /** The permitted fields as the editor shows them now, unsaved input included. */
  read: () => AssistState;
  /** Puts one value into the editor's own state, through the editor's own functions and limits. False = this editor cannot take it now. */
  apply: (field: string, value: AssistValue) => boolean | Promise<boolean>;
}

const BEAT_MS = 20_000;

/**
 * Connects an open product editor to a running assistance session for exactly this
 * project. Does nothing — no request, no subscription — unless the customer accepted such
 * a session. Pass `projectId` null while the editor is not ready or the project is finished;
 * a card passes the IDs of all its artwork variants, because the session names one of them.
 */
export function useAssistEditor(product: AssistProduct, projectId: string | readonly string[] | null | undefined, adapter: AssistAdapter): void {
  const { isAuthenticated } = useAuth();
  const { t } = useI18n();
  const client = useQueryClient();
  const pulse = useSupportPulse(isAuthenticated);
  const ids = typeof projectId === "string" ? [projectId] : projectId ?? [];
  const sessionId = (ids.length > 0 && isAuthenticated
    ? pulse.data?.assist.find((s) => s.status === "active" && s.product === product && ids.includes(s.projectId))?.id : null) ?? null;
  const beat = useServerFn(assistPresenceFn);
  const ack = useServerFn(ackAssistFn);
  const latest = useRef({ adapter, beat, ack, t, client });
  latest.current = { adapter, beat, ack, t, client };
  const kick = useRef<(fromSignal: boolean) => void>(() => undefined);

  useEffect(() => {
    if (!sessionId) return;
    let stopped = false;
    let busy = false;
    let again = false;
    let sent = "";
    let sentAt = 0;
    /** Changes already decided here: applied or refused. Never applied twice. */
    const decided = new Map<string, boolean>();

    const run = async (force: boolean) => {
      if (stopped || document.hidden) return;
      if (busy) { again = again || force; return; }
      const now = latest.current;
      const state = now.adapter.read();
      const json = JSON.stringify(state);
      if (!force && json === sent && Date.now() - sentAt < BEAT_MS) return;
      busy = true;
      try {
        const result = await now.beat({ data: { id: sessionId, product, state } });
        sent = json;
        sentAt = Date.now();
        if (stopped) return;
        if (result.status !== "active") { void now.client.invalidateQueries({ queryKey: ASSIST_PULSE_KEY }); return; }
        for (const action of result.actions) {
          let applied = decided.get(action.id);
          if (applied === undefined) {
            const current = latest.current.adapter.read()[action.field];
            applied = false;
            if (current !== undefined && action.base !== null && sameAssistValue(current, action.base)) {
              try { applied = await latest.current.adapter.apply(action.field, action.value); } catch { applied = false; }
            }
            decided.set(action.id, applied);
            if (applied) { toast(latest.current.t("assist_changed")); again = true; }
          }
          await now.ack({ data: { id: sessionId, action: action.id, applied } }).catch(() => undefined);
        }
      } catch { /* the next beat tries again */ } finally {
        busy = false;
        if (again && !stopped) { again = false; setTimeout(() => void run(true), 400); }
      }
    };

    kick.current = (fromSignal) => { if (!fromSignal || Date.now() - sentAt > 1500) void run(true); };
    setAttached(sessionId);
    void run(true);
    const timer = setInterval(() => void run(false), 4000);
    const onVisible = () => { if (!document.hidden) void run(true); };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      kick.current = () => undefined;
      setAttached(null);
    };
  }, [sessionId, product]);

  // A proposed change arrives without waiting for the next beat.
  useSupportLive(sessionId ? `session_id=eq.${sessionId}` : null, sessionId !== null, () => kick.current(true), "support_assist_signals");
}

/** The permitted fields of a text with the shared Project Joy text design. `prefix` names a Memory Book page ("p3."). */
export function textAssistState(text: string, design: CardTextDesign, prefix = ""): AssistState {
  return {
    [`${prefix}text`]: text, [`${prefix}fontFamily`]: design.fontFamily, [`${prefix}fontSize`]: design.fontSize, [`${prefix}color`]: design.color,
    [`${prefix}x`]: design.x, [`${prefix}y`]: design.y, [`${prefix}width`]: design.width, [`${prefix}align`]: design.align,
    [`${prefix}shadow`]: design.shadow, [`${prefix}outline`]: design.outline, [`${prefix}outlineColor`]: design.outlineColor,
    [`${prefix}background`]: design.background, [`${prefix}backgroundColor`]: design.backgroundColor, [`${prefix}backgroundOpacity`]: design.backgroundOpacity,
  };
}

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);
const HEX = /^#[0-9a-fA-F]{6}$/;

/** Applies one permitted change of a text or its look through the editor's own setters, within the limits of the editor's own controls. */
export function applyTextAssist(
  kind: string, value: AssistValue, textMax: number,
  set: { text: (text: string) => void; design: (patch: Partial<CardTextDesign>) => void },
): boolean {
  if (kind === "text") { if (typeof value !== "string") return false; set.text(value.slice(0, textMax)); return true; }
  if (kind === "color" || kind === "outlineColor" || kind === "backgroundColor") {
    if (typeof value !== "string" || !HEX.test(value)) return false;
    set.design({ [kind]: value });
    return true;
  }
  if (kind === "align") { if (value !== "left" && value !== "center" && value !== "right") return false; set.design({ align: value }); return true; }
  if (kind === "fontFamily") { if (typeof value !== "string" || !CARD_FONTS.some((font) => font.value === value)) return false; set.design({ fontFamily: value }); return true; }
  if (kind === "shadow" || kind === "outline" || kind === "background") { if (typeof value !== "boolean") return false; set.design({ [kind]: value }); return true; }
  if (typeof value !== "number" || !Number.isFinite(value)) return false;
  if (kind === "fontSize") { set.design({ fontSize: clamp(value, 2, 14) }); return true; }
  if (kind === "x" || kind === "y") { set.design({ [kind]: clamp(value, 5, 95) }); return true; }
  if (kind === "width") { set.design({ width: clamp(value, 20, 95) }); return true; }
  if (kind === "backgroundOpacity") { set.design({ backgroundOpacity: clamp(value, 0, 1) }); return true; }
  return false;
}
