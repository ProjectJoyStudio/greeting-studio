// Isolated one-card check of Create Card R2/B2 cleanup. Creates ONE disposable
// test card (synthetic owner) with one tiny R2 file + B2 copy, puts it in the
// recycle bin past retention and runs cleanup for that card ID only.
import { storeCustomerFileInR2 } from "../src/lib/storage/customer-files.server";
import { runCleanup } from "../src/lib/cleanup/cleanup.server";
import { providerById } from "../src/lib/storage/registry.server";
import { supabaseAdmin } from "../src/integrations/supabase/client.server";

const owner = "00000000-0000-4000-8000-00000000c1ea";
const id = crypto.randomUUID();
const step = process.argv[2];
if (step === "check") {
  const key = process.argv[3]!;
  const [a, b] = await Promise.all([providerById("r2")!.check(key), providerById("b2")!.check(key)]);
  const v = (await providerById("b2")!.listVersions(key)).filter((x) => x.key === key);
  console.log(JSON.stringify({ r2: a.state, b2: b.state, b2Versions: v.length }));
  process.exit(0);
}
const f = await storeCustomerFileInR2({ userId: owner, product: "create_card", projectId: id, stage: "source", fileName: "cleanup-test.txt", bytes: new TextEncoder().encode("project joy create card r2 cleanup test"), contentType: "text/plain" });
const past = new Date(Date.now() - 86400_000).toISOString();
const ins = await (supabaseAdmin as any).from("user_greeting_cards").insert({ id, user_id: owner, status: "saved", prompt: "cleanup test", storage_bucket: f.bucket, storage_path: f.path, storage_routing: "r2", deleted_at: past, purge_after: past });
if (ins.error) throw new Error(ins.error.message);
console.log(JSON.stringify({ id, key: f.path }));
