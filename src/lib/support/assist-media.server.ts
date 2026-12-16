// Joint customer assistance: the project preview of a running session (order 25.1).
// The one place where support staff read a customer's project, and only this much:
// - only the operator of the session, only while it is active (checked again in the
//   database on every call, so it stops the moment the session ends);
// - only the project named in the session, looked up with the customer's own ID;
// - names and pictures the project already has; nothing is written, signed for the
//   browser or listed outside that project.
// A file is streamed through the server for each request; the operator's browser never
// receives a storage address it could use later.
import { createClient } from "@supabase/supabase-js";
import { NO_ASSIST_PROJECT, type AssistProduct, type AssistProjectInfo } from "./assist-model";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const LINK_SECONDS = 60;
const DECORATIONS_BUCKET = "memory-book-decorations";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function service(): Promise<any> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}

interface Running { id: string; customerId: string; product: AssistProduct; projectId: string }

/** The caller's own session, only if it may still run right now. */
async function running(viewer: string, sessionId: string): Promise<Running | null> {
  if (!UUID.test(sessionId)) return null;
  const db = await service();
  const checked = await db.rpc("support_assist_check", { _session: sessionId });
  const s = checked.data as { id?: string; status?: string; operator_id?: string; customer_id?: string; product?: AssistProduct; project_id?: string } | null;
  if (checked.error || !s?.id || s.status !== "active" || s.operator_id !== viewer || !s.customer_id || !s.product || !s.project_id) return null;
  return { id: s.id, customerId: s.customer_id, product: s.product, projectId: s.project_id };
}

/** The signed-in user of a raw request (Authorization: Bearer), or null. */
export async function bearerUser(request: Request): Promise<string | null> {
  const header = request.headers.get("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  const url = process.env["SUPABASE_URL"];
  const key = process.env["SUPABASE_PUBLISHABLE_KEY"];
  if (token.split(".").length !== 3 || !url || !key) return null;
  // Same request shape as the sign-in check of server functions: the caller's token, with the project key only as apikey.
  const client = createClient(url, key, {
    global: {
      headers: { Authorization: `Bearer ${token}` },
      fetch: (input, init) => {
        const headers = new Headers(init?.headers);
        if (headers.get("Authorization") === `Bearer ${key}`) headers.delete("Authorization");
        headers.set("apikey", key);
        return fetch(input, { ...init, headers });
      },
    },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await client.auth.getClaims(token);
  return error || !data?.claims?.sub ? null : data.claims.sub;
}

async function tracks(): Promise<AssistProjectInfo["tracks"]> {
  const { data } = await (await service()).from("music_tracks").select("id, title").eq("is_active", true)
    .order("sort_order", { ascending: true }).order("created_at", { ascending: true }).limit(300);
  return ((data ?? []) as Array<{ id: string; title: string | null }>).map((t) => ({ id: t.id, title: t.title ?? "" }));
}

/** The artwork variants of the card's own creation session, the card itself included. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function cardVariants(db: any, s: Running): Promise<Array<{ id: string; storage_bucket: string | null; storage_path: string | null }>> {
  const own = await db.from("user_greeting_cards").select("id, attempt_session_key, storage_bucket, storage_path")
    .eq("id", s.projectId).eq("user_id", s.customerId).is("deleted_at", null).maybeSingle();
  if (!own.data) return [];
  if (!own.data.attempt_session_key) return [own.data];
  const all = await db.from("user_greeting_cards").select("id, storage_bucket, storage_path")
    .eq("user_id", s.customerId).eq("attempt_session_key", own.data.attempt_session_key).is("deleted_at", null).is("delivered_at", null)
    .order("created_at", { ascending: true }).limit(60);
  return (all.data ?? []).length ? all.data : [own.data];
}

export async function assistProjectInfo(viewer: string, sessionId: string): Promise<AssistProjectInfo> {
  const s = await running(viewer, sessionId);
  if (!s) return NO_ASSIST_PROJECT;
  const db = await service();
  const info: AssistProjectInfo = { ...NO_ASSIST_PROJECT, active: true };
  if (s.product === "create_card") {
    info.variants = (await cardVariants(db, s)).filter((v) => v.storage_bucket && v.storage_path).map((v) => v.id);
  } else if (s.product === "live_card") {
    info.tracks = await tracks();
  } else if (s.product === "video_greeting") {
    const owned = await db.from("pvg_projects").select("id").eq("id", s.projectId).eq("user_id", s.customerId).maybeSingle();
    if (owned.data) {
      const people = await db.from("pvg_people").select("id, name").eq("project_id", s.projectId).order("position", { ascending: true }).limit(20);
      const scenes = await db.from("pvg_scenes").select("id").eq("project_id", s.projectId).eq("status", "ready").order("created_at", { ascending: true }).limit(60);
      info.people = ((people.data ?? []) as Array<{ id: string; name: string | null }>).map((p) => ({ id: p.id, name: p.name ?? "" }));
      info.scenes = ((scenes.data ?? []) as Array<{ id: string }>).map((r) => r.id);
    }
    info.tracks = await tracks();
  } else {
    const materials = await db.from("memory_book_materials").select("id, kind, file_name").eq("book_id", s.projectId).eq("user_id", s.customerId)
      .order("created_at", { ascending: true }).limit(1000);
    for (const m of (materials.data ?? []) as Array<{ id: string; kind: string; file_name: string | null }>) {
      (m.kind === "video" ? info.videos : m.kind === "photo" ? info.photos : []).push({ id: m.id, name: m.file_name ?? "" });
    }
    const library = await db.from("memory_book_decorations").select("id, name, file_type").eq("enabled", true).is("deleted_at", null).is("superseded_at", null)
      .order("sort_order", { ascending: true }).limit(500);
    info.decorations = ((library.data ?? []) as Array<{ id: string; name: string | null; file_type: string | null }>)
      .map((d) => ({ id: d.id, name: d.name ?? "", svg: d.file_type === "svg" }));
  }
  return info;
}

type FileRef = { bucket: string | null; path: string | null } | null;

/** A short-lived address of one file of the session's project, used only inside the server. */
async function locate(s: Running, kind: string, id: string): Promise<string | null> {
  const db = await service();
  if (s.product === "create_card" && kind === "variant" && UUID.test(id)) {
    const row = (await cardVariants(db, s)).find((v) => v.id === id);
    if (!row) return null;
    return (await import("@/lib/greeting-card/storage-routing.server")).signCardFile(row.storage_bucket, row.storage_path, s.customerId, LINK_SECONDS);
  }
  if (s.product === "live_card" && kind === "main") {
    const { data } = await db.from("live_card_animations").select("storage_bucket, storage_path")
      .eq("id", s.projectId).eq("user_id", s.customerId).is("deleted_at", null).maybeSingle();
    if (!data) return null;
    return (await import("@/lib/live-cards/storage.server")).signLiveFile(data.storage_bucket, data.storage_path, LINK_SECONDS);
  }
  if (s.product === "video_greeting" && (kind === "person" || kind === "scene") && UUID.test(id)) {
    const owned = await db.from("pvg_projects").select("id").eq("id", s.projectId).eq("user_id", s.customerId).maybeSingle();
    if (!owned.data) return null;
    const found = kind === "person"
      ? await db.from("pvg_people").select("bucket:optimized_bucket, path:optimized_path").eq("id", id).eq("project_id", s.projectId).maybeSingle()
      : await db.from("pvg_scenes").select("bucket:storage_bucket, path:storage_path").eq("id", id).eq("project_id", s.projectId).eq("status", "ready").maybeSingle();
    const file = found.data as FileRef;
    if (!file) return null;
    return (await import("@/lib/personal-video/storage.server")).pvgSignedUrl(file.bucket, file.path, LINK_SECONDS, { userId: s.customerId, projectId: s.projectId });
  }
  if (s.product === "memory_book") {
    const { memoryBookFileUrl } = await import("@/lib/memory-book/storage.server");
    let file: FileRef = null;
    let shared = false;
    if ((kind === "photo" || kind === "video") && UUID.test(id)) {
      file = (await db.from("memory_book_materials").select("bucket, path").eq("id", id).eq("book_id", s.projectId).eq("user_id", s.customerId).eq("kind", kind).maybeSingle()).data;
    } else if (kind === "decor" && UUID.test(id)) {
      // The shared decoration library is not customer material.
      file = (await db.from("memory_book_decorations").select("bucket, path").eq("id", id).maybeSingle()).data;
      if (file && !file.bucket) file = { bucket: DECORATIONS_BUCKET, path: file.path };
      shared = true;
    } else if (kind === "paper" && /^(-1|[0-9]{1,3})$/.test(id)) {
      // The page's own background, otherwise the design chosen for the cover or the leaves.
      const index = Number(id);
      const page = await db.from("memory_book_pages").select("bucket:background_bucket, path:background_path")
        .eq("book_id", s.projectId).eq("user_id", s.customerId).eq("page_index", index).maybeSingle();
      file = page.data as FileRef;
      if (!file?.bucket || !file.path) {
        const book = await db.from("memory_book_projects").select("selected_cover_id, selected_leaf_id, back_cover_design_id").eq("id", s.projectId).eq("user_id", s.customerId).maybeSingle();
        const design = index === 0 ? book.data?.selected_cover_id : index === -1 ? book.data?.back_cover_design_id : book.data?.selected_leaf_id;
        file = design ? (await db.from("memory_book_designs").select("bucket, path").eq("id", design).eq("book_id", s.projectId).maybeSingle()).data : null;
      }
    }
    if (!file?.bucket || !file.path) return null;
    return shared ? memoryBookFileUrl(file.bucket, file.path, LINK_SECONDS) : memoryBookFileUrl(file.bucket, file.path, LINK_SECONDS, s.projectId);
  }
  return null;
}

/** Largest file passed to the operator's preview; larger videos are not shown. */
const MAX_BYTES = 80 * 1024 * 1024;

/** One file of the caller's own running session, streamed. Never cached, never an address. */
export async function assistMediaResponse(viewer: string, sessionId: string, ref: string): Promise<Response> {
  const s = await running(viewer, sessionId);
  if (!s) return new Response("Forbidden", { status: 403 });
  const [kind = "", id = ""] = ref.split(":");
  let link: string | null = null;
  try { link = await locate(s, kind, id); } catch (error) { console.error("Joint assistance: a preview file could not be located.", error); }
  if (!link) return new Response("Not found", { status: 404 });
  const upstream = await fetch(link);
  if (!upstream.ok || !upstream.body) return new Response("Unavailable", { status: 502 });
  const length = Number(upstream.headers.get("content-length") ?? 0);
  if (length > MAX_BYTES) { void upstream.body.cancel(); return new Response("Too large", { status: 413 }); }
  const headers = new Headers({
    "Content-Type": upstream.headers.get("content-type") ?? "application/octet-stream",
    "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "Content-Disposition": "inline",
    "Content-Security-Policy": "default-src 'none'; sandbox",
  });
  if (length > 0) headers.set("Content-Length", String(length));
  return new Response(upstream.body, { status: 200, headers });
}
