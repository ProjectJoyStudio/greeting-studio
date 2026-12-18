// Server-only: the finished-film access window (7 days after first download).
// The database function pvg_begin_download is the single authority for the
// window; this module only checks the file and hands out short-lived links.
import { pvgAccessEnd, pvgAccessOpen, pvgDownloadName } from "./delivery";
import type { HoldKind } from "@/lib/content-marking/hold";

const LINK_SECONDS = 60 * 30;

async function admin() {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}

interface FilmRow {
  id: string;
  project_id: string;
  user_id: string;
  status: string;
  storage_bucket: string | null;
  storage_path: string | null;
  mix_storage_path: string | null;
  duration_seconds: number | null;
}

/**
 * Short-lived link to the authoritative file: the music mix when present, else the original.
 * The file leaves only through the release check for AI content marking: the marked copy when
 * one is recorded, nothing when a required marking is missing under enforcement. While marking
 * is off the stored file passes unchanged. `process` false only looks up what is recorded.
 */
async function filmLink(
  row: FilmRow, seconds: number, process: boolean,
  // Opened once by a caller that asks for many films.
  gate?: import("@/lib/content-marking/products.server").ReleaseGate,
  // Told why the film is held, when its AI content marking is still missing.
  onHold?: (kind: HoldKind) => void,
): Promise<string | null> {
  const { pvgSignedUrl } = await import("./storage.server");
  const path = row.mix_storage_path ?? row.storage_path;
  if (row.storage_bucket && path) {
    const marking = await import("@/lib/content-marking/products.server");
    const release = await (gate ?? (await marking.openReleaseGate())).release({ key: marking.contentKeys.pvgFilm(row.id), file: { bucket: row.storage_bucket, path } }, { process });
    if (!release.allowed) {
      onHold?.(release.hold ?? "delayed");
      return null;
    }
    if (release.marked) return marking.signMarkedCopy(release.file, seconds);
  }
  return pvgSignedUrl(row.storage_bucket, path, seconds, {
    userId: row.user_id,
    projectId: row.project_id,
  });
}

/** Proves the file is really there (one byte) before the clock may start. */
async function fileReachable(url: string): Promise<boolean> {
  try {
    const res = await fetch(url, { headers: { Range: "bytes=0-0" } });
    void res.body?.cancel();
    return res.ok || res.status === 206;
  } catch {
    return false;
  }
}

async function readFilm(userId: string, videoId: string): Promise<FilmRow | null> {
  const db = await admin();
  const { data } = await db
    .from("pvg_videos")
    .select("id, project_id, user_id, status, storage_bucket, storage_path, mix_storage_path, duration_seconds")
    .eq("id", videoId)
    .eq("user_id", userId)
    .maybeSingle();
  return (data as FilmRow | null) ?? null;
}

export type BeginDownloadResult =
  | { ok: true; url: string; fileName: string; firstDownloadAt: string; accessExpiresAt: string; started: boolean }
  | { ok: false; error: "pvd_not_found" | "pvd_expired" | "pvd_unavailable"; accessExpiresAt?: string; hold?: HoldKind };

export async function beginDownload(userId: string, projectId: string, videoId: string): Promise<BeginDownloadResult> {
  const db = await admin();
  const { data: proj } = await db
    .from("pvg_projects")
    .select("id, user_id, recipient_name, delivered_video_id, first_download_at, access_expires_at, access_restored_at, retention_deadline, deleted_at")
    .eq("id", projectId)
    .eq("user_id", userId)
    .maybeSingle();
  const project = proj as {
    recipient_name: string | null; delivered_video_id: string | null;
    first_download_at: string | null; access_expires_at: string | null; deleted_at: string | null;
    access_restored_at: string | null; retention_deadline: string | null;
  } | null;
  if (!project || project.deleted_at) return { ok: false, error: "pvd_not_found" };
  const accessEnd = pvgAccessEnd(project.access_expires_at, project.access_restored_at, project.retention_deadline);
  if (project.first_download_at && !pvgAccessOpen(accessEnd)) {
    return accessEnd
      ? { ok: false, error: "pvd_expired", accessExpiresAt: accessEnd }
      : { ok: false, error: "pvd_expired" };
  }
  // After the first download only the delivered film is offered.
  const film = await readFilm(userId, project.delivered_video_id ?? videoId);
  if (!film || film.project_id !== projectId || film.status !== "ready") return { ok: false, error: "pvd_not_found" };
  const held: { kind: HoldKind | null } = { kind: null };
  const url = await filmLink(film, LINK_SECONDS, true, undefined, (kind) => { held.kind = kind; });
  // The film exists but waits for its AI content marking: nothing starts, nothing is charged.
  if (!url && held.kind) return { ok: false, error: "pvd_unavailable", hold: held.kind };
  if (!url || !(await fileReachable(url))) return { ok: false, error: "pvd_unavailable" };

  const { data, error } = await db.rpc("pvg_begin_download" as never, {
    _user_id: userId, _project_id: projectId, _video_id: film.id,
  } as never);
  const res = data as { ok: boolean; error?: string; started?: boolean; video_id?: string; first_download_at?: string; access_expires_at?: string } | null;
  if (error || !res) return { ok: false, error: "pvd_unavailable" };
  if (!res.ok) return res.error === "expired" ? { ok: false, error: "pvd_expired" } : { ok: false, error: "pvd_not_found" };
  return {
    ok: true,
    url,
    fileName: pvgDownloadName(project.recipient_name),
    firstDownloadAt: res.first_download_at!,
    accessExpiresAt: res.access_expires_at!,
    started: Boolean(res.started),
  };
}

export interface FinishedPvg {
  projectId: string;
  videoId: string;
  recipientName: string | null;
  occasion: string | null;
  durationSeconds: number | null;
  firstDownloadAt: string;
  accessExpiresAt: string;
  open: boolean;
  /** Watch/share link, issued only while access is open. */
  videoUrl: string | null;
  /** Why the film is not offered yet, when its AI content marking is still missing. */
  hold: HoldKind | null;
  fileName: string;
}

export async function listFinished(userId: string): Promise<FinishedPvg[]> {
  const db = await admin();
  const { data } = await db
    .from("pvg_projects")
    .select("id, recipient_name, occasion, delivered_video_id, first_download_at, access_expires_at, access_restored_at, retention_deadline")
    .eq("user_id", userId)
    .is("deleted_at", null)
    .not("first_download_at", "is", null)
    .order("first_download_at", { ascending: false })
    .limit(50);
  const rows = (data ?? []) as Array<{
    id: string; recipient_name: string | null; occasion: string | null;
    delivered_video_id: string | null; first_download_at: string; access_expires_at: string;
    access_restored_at: string | null; retention_deadline: string | null;
  }>;
  const gate = await (await import("@/lib/content-marking/products.server")).openReleaseGate();
  return Promise.all(
    rows
      .filter((r) => r.delivered_video_id)
      .map(async (r) => {
        const accessEnd = pvgAccessEnd(r.access_expires_at, r.access_restored_at, r.retention_deadline) ?? r.access_expires_at;
        const open = pvgAccessOpen(accessEnd);
        const film = await readFilm(userId, r.delivered_video_id!);
        const remaining = Math.floor((new Date(accessEnd).getTime() - Date.now()) / 1000);
        const held: { kind: HoldKind | null } = { kind: null };
        const videoUrl = open && film && film.status === "ready" ? await filmLink(film, Math.max(60, Math.min(LINK_SECONDS, remaining)), false, gate, (kind) => { held.kind = kind; }) : null;
        return {
          projectId: r.id,
          videoId: r.delivered_video_id!,
          recipientName: r.recipient_name,
          occasion: r.occasion,
          durationSeconds: film?.duration_seconds ?? null,
          firstDownloadAt: r.first_download_at,
          accessExpiresAt: accessEnd,
          open,
          videoUrl,
          hold: held.kind,
          fileName: pvgDownloadName(r.recipient_name),
        };
      }),
  );
}
