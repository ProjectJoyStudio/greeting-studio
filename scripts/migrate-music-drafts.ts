// One-off maintenance run: copies legacy Admin music drafts to R2
// system/music/drafts/ (verified B2 copy first), and repoints PVG projects whose
// library choice still names the legacy file of a track already in system/music/
// — only when legacy, R2 and B2 SHA-256 all match. Legacy originals stay.
import { createHash } from "node:crypto";
import { supabaseAdmin as db } from "../src/integrations/supabase/client.server";
import { storageFor } from "../src/lib/storage/registry.server";
import { recordPrimary, backupToReserve } from "../src/lib/storage/backup.server";

const primary = storageFor("primary")!;
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
async function legacy(bucket: string, path: string) {
  const { data } = await db.storage.from(bucket).download(path);
  return data ? new Uint8Array(await data.arrayBuffer()) : null;
}
async function verified(key: string, hash: string): Promise<boolean> {
  const { data } = await db.from("storage_placements").select("role, status, checksum").eq("object_key", key);
  const rows = (data ?? []) as { role: string; status: string; checksum: string | null }[];
  const ok = (role: string) => rows.some((r) => r.role === role && r.status === "present" && r.checksum?.replace(/^sha256:/, "") === hash);
  return ok("primary") && ok("backup");
}
async function ensure(key: string, bytes: Uint8Array, hash: string) {
  const head = await primary.head(key);
  if (!head || head.sizeBytes !== bytes.byteLength) await primary.put(key, bytes as unknown as BodyInit, "audio/mpeg");
  await recordPrimary(key);
  if (!(await verified(key, hash))) await backupToReserve(key);
  return verified(key, hash);
}

const drafts: unknown[] = [];
const { data: dr } = await db.from("admin_music_drafts").select("id, bucket, path").neq("bucket", "r2");
for (const d of (dr ?? []) as { id: string; bucket: string; path: string }[]) {
  const bytes = await legacy(d.bucket, d.path);
  if (!bytes) { drafts.push({ id: d.id, result: "missing" }); continue; }
  const hash = sha(bytes); const key = `system/music/drafts/${d.id}.mp3`;
  if (!(await ensure(key, bytes, hash))) { drafts.push({ id: d.id, key, result: "unverified" }); continue; }
  await db.from("admin_music_drafts").update({ bucket: "r2", path: key } as never).eq("id", d.id).eq("bucket", d.bucket).eq("path", d.path);
  drafts.push({ id: d.id, key, sha256: hash, result: "migrated" });
}

const projects: unknown[] = [];
const { data: pr } = await db.from("pvg_projects").select("id, music_settings");
const hashCache = new Map<string, string | null>();
for (const p of (pr ?? []) as { id: string; music_settings: Record<string, unknown> | null }[]) {
  const m = p.music_settings ?? {};
  if (m["mode"] !== "library" || !m["trackBucket"] || m["trackBucket"] === "r2" || !m["trackId"]) continue;
  const oldB = String(m["trackBucket"]), oldP = String(m["trackPath"]);
  const { data: t } = await db.from("music_tracks").select("storage_bucket, storage_path").eq("id", String(m["trackId"])).maybeSingle();
  const track = t as { storage_bucket: string; storage_path: string } | null;
  if (track?.storage_bucket !== "r2" || !track.storage_path.startsWith("system/music/")) { projects.push({ id: p.id, result: "no_r2_track" }); continue; }
  const ck = `${oldB}/${oldP}`;
  if (!hashCache.has(ck)) { const b = await legacy(oldB, oldP); hashCache.set(ck, b ? sha(b) : null); }
  const hash = hashCache.get(ck);
  if (!hash || !(await verified(track.storage_path, hash))) { projects.push({ id: p.id, result: "hash_mismatch_or_missing" }); continue; }
  const next = { ...m, trackBucket: "r2", trackPath: track.storage_path };
  const { error } = await db.from("pvg_projects").update({ music_settings: next } as never).eq("id", p.id);
  if (error) { projects.push({ id: p.id, result: "update_failed", error: error.message }); continue; }
  // Same bytes, new address: keep existing mixes recognised so finished films are not re-mixed.
  const { data: vids } = await db.from("pvg_videos").select("id, mix_signature").eq("project_id", p.id).not("mix_signature", "is", null);
  let sigs = 0;
  for (const v of (vids ?? []) as { id: string; mix_signature: string }[]) {
    const from = `|${ck}|`, to = `|r2/${track.storage_path}|`;
    if (!v.mix_signature.includes(from)) continue;
    await db.from("pvg_videos").update({ mix_signature: v.mix_signature.replace(from, to) } as never).eq("id", v.id).eq("mix_signature", v.mix_signature);
    sigs++;
  }
  projects.push({ id: p.id, result: "updated", sha256: hash, mixSignaturesKept: sigs });
}
console.log(JSON.stringify({ drafts, projects }, null, 2));
