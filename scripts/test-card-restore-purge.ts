// Disposable-only check: ONE synthetic-owner test card with a tiny R2 file + B2 copy.
// 1) inventory  2) remove the R2 copy of THIS test file → restore from B2  3) admin purge path.
import { storeCustomerFileInR2 } from "../src/lib/storage/customer-files.server";
import { backupToReserve } from "../src/lib/storage/backup.server";
import { providerById } from "../src/lib/storage/registry.server";
import { supabaseAdmin } from "../src/integrations/supabase/client.server";
import { inspectCard, repairCopies } from "../src/lib/admin/card-storage.server";
import { runManualCleanup } from "../src/lib/cleanup/cleanup.server";

const owner = "00000000-0000-4000-8000-00000000c1ea";
const id = crypto.randomUUID();
const f = await storeCustomerFileInR2({ userId: owner, product: "create_card", projectId: id, stage: "completed", fileName: "restore-test.txt", bytes: new TextEncoder().encode("project joy restore/purge test"), contentType: "text/plain" });
const b = await backupToReserve(f.path);
const now = new Date().toISOString(), later = new Date(Date.now() + 7 * 86400_000).toISOString();
const ins = await (supabaseAdmin as any).from("user_greeting_cards").insert({ id, user_id: owner, status: "saved", prompt: "restore test", storage_bucket: f.bucket, storage_path: f.path, final_storage_bucket: f.bucket, final_storage_path: f.path, storage_routing: "r2", deleted_at: now, purge_after: later });
if (ins.error) throw new Error(ins.error.message);
const row = { storage_bucket: f.bucket, storage_path: f.path, final_storage_bucket: f.bucket, final_storage_path: f.path };
const before = await inspectCard(row);
await providerById("r2")!.deleteObject(f.path); // test file only
const r2gone = await inspectCard(row);
const repair = await repairCopies(r2gone.final);
const after = await inspectCard(row);
const purge = await runManualCleanup("card", id, { actorUserId: owner, allowBeforeRetention: true });
const [a, c] = await Promise.all([providerById("r2")!.check(f.path), providerById("b2")!.check(f.path)]);
const versions = (await providerById("b2")!.listVersions(f.path)).filter((v) => v.key === f.path).length;
const { data: left } = await supabaseAdmin.from("user_greeting_cards").select("id").eq("id", id).maybeSingle();
console.log(JSON.stringify({ id, backup: b.status, before: [before.final?.r2, before.final?.b2, before.verdict, before.final?.r2Sha === before.final?.b2Sha], r2gone: [r2gone.final?.r2, r2gone.final?.b2, r2gone.verdict], repair, after: [after.final?.r2, after.final?.b2], purge, r2: a.state, b2: c.state, versions, recordLeft: !!left }, null, 1));
