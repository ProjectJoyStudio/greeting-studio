// The marking engines that exist, and the ones that cannot run on this server and why.
// A gap is reported as unavailable; nothing pretends to apply or verify it.
import type { EngineGap, MarkingEngine } from "./engines";
import { visibleImageEngine } from "./visible-image";

export const MARKING_ENGINES: readonly MarkingEngine[] = [visibleImageEngine];

export const ENGINE_GAPS: readonly EngineGap[] = [
  // Drawing into video frames needs a video encoder; the web server has none.
  { id: "pj.visible.eu-icon.video", channel: "visible", media: ["video"], reason: "needs_video_processing_worker" },
  // The open watermark libraries (TrustMark for pictures, VideoSeal for video, AudioSeal for sound)
  // are neural models that need a Python or GPU runtime; the web server cannot run them.
  { id: "pj.watermark.image", channel: "watermark", media: ["image"], reason: "needs_model_runtime_trustmark" },
  { id: "pj.watermark.video", channel: "watermark", media: ["video"], reason: "needs_model_runtime_videoseal" },
  { id: "pj.watermark.audio", channel: "watermark", media: ["audio"], reason: "needs_model_runtime_audioseal" },
  // Signing content credentials needs Project Joy's own signing certificate and key; none exists.
  { id: "pj.credentials.sign", channel: "credentials", media: ["image", "video", "audio"], reason: "needs_signing_certificate" },
];

export interface EngineStatus {
  id: string;
  channel: string;
  media: readonly string[];
  formats: readonly string[];
  available: boolean;
  reason: string | null;
}

// For reports and later administrative pages.
export function engineStatus(engines: readonly MarkingEngine[] = MARKING_ENGINES): EngineStatus[] {
  return [
    ...engines.map((e): EngineStatus => {
      const a = e.availability();
      return { id: e.id, channel: e.channel, media: e.media, formats: e.formats, available: a.available, reason: a.available ? null : a.reason };
    }),
    ...ENGINE_GAPS.map((g): EngineStatus => ({ id: g.id, channel: g.channel, media: g.media, formats: [], available: false, reason: g.reason })),
  ];
}
