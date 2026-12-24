// ---------------------------------------------------------------------------
// Sharing a finished Project Joy item hands the real media file to the device
// share sheet. Sharing is never destructive: nothing is delivered, closed or
// deleted because a share sheet was opened, and every failure keeps the work.
// ---------------------------------------------------------------------------

export type ShareMediaResult =
  /** The file reached the system share flow (not proof of delivery). */
  | "shared"
  /** The person dismissed the share sheet. */
  | "cancelled"
  /** This browser or device cannot share files at all. */
  | "unsupported"
  /** The file could not be fetched, prepared or handed over. */
  | "failed";

type NavigatorWithShare = Navigator & {
  canShare?: (data: ShareData) => boolean;
};

/** True when the browser can hand real files to the system share sheet. */
export function canShareFiles(): boolean {
  if (typeof navigator === "undefined") return false;
  const nav = navigator as NavigatorWithShare;
  if (typeof nav.share !== "function" || typeof nav.canShare !== "function") return false;
  try {
    const probe = new File([new Uint8Array([0])], "probe.txt", { type: "text/plain" });
    return nav.canShare({ files: [probe] });
  } catch {
    return false;
  }
}

/** Why the finished file could not be read in the browser. */
export type ShareFileErrorCode =
  /** The request never completed: no connection, or the browser blocked the cross-site read. */
  | "media_network"
  /** The storage answered with an error, e.g. the signed link has expired. */
  | "media_unavailable"
  | "media_empty";

/**
 * Loads the already finished media and checks it is a real, non-empty file.
 * Options are opt-in so existing callers keep their behaviour:
 * - `fresh` reads straight from storage, never from a copy the page's media
 *   player cached without cross-site read permission;
 * - `plainType` hands the file over with its bare type ("video/mp4"), because
 *   share targets refuse types that carry codec parameters.
 */
export async function fetchShareFile(
  url: string,
  filename: string,
  fallbackType: string,
  options?: { fresh?: boolean; plainType?: boolean; signal?: AbortSignal },
): Promise<File> {
  let res: Response;
  try {
    const init: RequestInit = {};
    if (options?.fresh) init.cache = "no-store";
    if (options?.signal) init.signal = options.signal;
    res = await fetch(url, init);
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    throw new Error("media_network");
  }
  if (!res.ok) throw new Error("media_unavailable");
  let blob: Blob;
  try {
    blob = await res.blob();
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    throw new Error("media_network");
  }
  if (!blob.size) throw new Error("media_empty");
  const type = blob.type || fallbackType;
  const bare = (type.split(";")[0] ?? "").trim().toLowerCase();
  return new File([blob], filename, { type: options?.plainType ? bare || fallbackType : type });
}

/**
 * Shares the existing final media file. The media is never regenerated and no
 * credit is ever touched; a cancelled or failed share simply reports back.
 */
export async function shareMediaFile(input: {
  url: string;
  filename: string;
  mimeType: string;
  title?: string;
  text?: string;
  /** Already prepared file, when the caller holds it in memory. */
  file?: File;
}): Promise<ShareMediaResult> {
  if (typeof navigator === "undefined" || typeof navigator.share !== "function") {
    return "unsupported";
  }
  const nav = navigator as NavigatorWithShare;
  let file: File;
  try {
    file = input.file ?? (await fetchShareFile(input.url, input.filename, input.mimeType));
  } catch {
    return "failed";
  }
  const data: ShareData = { files: [file] };
  if (input.title) data.title = input.title;
  if (input.text) data.text = input.text;
  if (typeof nav.canShare === "function" && !nav.canShare(data)) return "unsupported";
  try {
    await nav.share(data);
    return "shared";
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") return "cancelled";
    return "failed";
  }
}

/** A safe file name for the finished item. */
export function shareFileName(title: string | null | undefined, extension: string): string {
  const base = (title || "project-joy").replace(/[^\w-]+/g, "-").replace(/^-+|-+$/g, "");
  return `${base || "project-joy"}.${extension}`;
}
