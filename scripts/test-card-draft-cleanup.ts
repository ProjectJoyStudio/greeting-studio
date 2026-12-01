// ONE disposable Admin draft, no historical candidates. Run create -> automatic
// -> browser manual recovery -> verify. State is retained outside the checkout.
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { supabaseAdmin as db } from "../src/integrations/supabase/client.server";
import { storeCustomerFileInR2 } from "../src/lib/storage/customer-files.server";
import { providerById } from "../src/lib/storage/registry.server";
import { serverDeps } from "../src/lib/cleanup/cleanup.server";
import { runCleanup } from "../src/lib/cleanup/engine";

const dir = "/tmp/browser/draft-cleanup";
const stateFile = `${dir}/state.json`;
const phase = process.argv[2];
const owner = "ddb9c1b8-8531-4371-a5f0-ef1f10089632";
const r2 = providerById("r2");
const b2 = providerById("b2");
if (!r2 || !b2) throw new Error("providers_not_ready");
function check(ok: unknown, msg: string): asserts ok { if (!ok) throw new Error(msg); }

if (phase === "create") {
  await mkdir(dir, { recursive: true });
  let exists = false;
  try { await readFile(stateFile); exists = true; } catch { /* First run only. */ }
  check(!exists, "one_disposable_draft_already_created");
  const session = await db.from("user_card_attempt_sessions").select("session_key").eq("user_id", owner).not("closed_at", "is", null).limit(1).maybeSingle();
  check(!session.error && session.data, "closed_source_order_required");
  const id = crypto.randomUUID();
  const source = crypto.randomUUID();
  const bytes = new TextEncoder().encode("Project Joy isolated obsolete Admin draft cleanup");
  const file = await storeCustomerFileInR2({ userId: owner, product: "create_card", projectId: source, stage: "working", fileName: "disposable-draft.txt", bytes, contentType: "text/plain" });
  // Write state immediately; a failed later step must never create a second file.
  await writeFile(stateFile, JSON.stringify({ id, key: file.path, source }));
  const hashes = await Promise.all([r2.digest(file.path), b2.digest(file.path)]);
  check(hashes[0]?.checksum && hashes[0].checksum === hashes[1]?.checksum, "backup_sha256_mismatch");
  check(await b2.put(file.path, bytes as unknown as BodyInit, "text/plain"), "second_exact_version_failed");
  const start = new Date(Date.now() - 31 * 86400000);
  const ins = await db.from("user_card_drafts").insert({ id, user_id: owner, prompt: "Isolated obsolete draft cleanup test", greeting_text: "", keywords: [], storage_bucket: "r2", storage_path: file.path, source_card_id: source, source_session_key: session.data.session_key, deleted_at: start.toISOString(), purge_after: new Date(start.getTime() + 30 * 86400000).toISOString(), deleted_by: owner });
  check(!ins.error, ins.error?.message ?? "draft_insert_failed");
  const again = await db.rpc("retire_card_drafts", { _ids: [id], _actor: owner });
  check(!again.error && again.data === 0, "retirement_is_not_idempotent");
  console.log(JSON.stringify({ id, key: file.path, sha256Match: true, b2Versions: (await b2.listVersions(file.path)).filter(v => v.key === file.path).length }));
} else {
  const state = JSON.parse(await readFile(stateFile, "utf8")) as { id: string; key: string };
  if (phase === "automatic") {
    const original = b2.deleteVersion;
    // Simulate interruption after the real R2 deletion, before B2 deletion.
    b2.deleteVersion = async () => { throw new Error("isolated_simulated_b2_interruption"); };
    try {
      const result = await runCleanup(await serverDeps({ onlyIds: [state.id] }), ["card_draft"]);
      check(result.retrying === 1, "automatic_retry_not_recorded");
      check((await r2.check(state.key)).state === "missing", "automatic_r2_not_deleted");
      check((await b2.listVersions(state.key)).some(v => v.key === state.key), "b2_not_preserved_for_recovery");
      console.log(JSON.stringify({ automatic: "RETRY_REQUIRED", r2: "missing", b2: "retained", onlyDraft: state.id }));
    } finally { b2.deleteVersion = original; }
  } else if (phase === "verify") {
    const physical = await Promise.all([r2.check(state.key), b2.check(state.key)]);
    const versions = (await b2.listVersions(state.key)).filter(v => v.key === state.key);
    const audit = await db.from("cleanup_object_audit").select("status, attempt").eq("entity_type", "card_draft").eq("entity_id", state.id);
    const draft = await db.from("user_card_drafts").select("id").eq("id", state.id).maybeSingle();
    check(physical.every(v => v.state === "missing") && versions.length === 0, "physical_absence_not_verified");
    check(!draft.error && !draft.data, "draft_not_finalized");
    check(!audit.error && audit.data?.length === 1 && audit.data[0]?.status === "VERIFIED_DELETED", "audit_not_verified");
    console.log(JSON.stringify({ r2: "missing", b2: "missing", b2Versions: 0, draftFinalized: true, audit: audit.data }));
  } else throw new Error("expected_create_automatic_or_verify");
}