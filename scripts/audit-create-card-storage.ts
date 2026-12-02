// READ-ONLY inventory of every Create Card record against real R2/B2/legacy storage.
import { supabaseAdmin } from "../src/integrations/supabase/client.server";
import { inspectCard } from "../src/lib/admin/card-storage.server";
import { available, integrity } from "../src/lib/admin/card-storage";

const { data, error } = await supabaseAdmin.from("user_greeting_cards")
  .select("id, user_id, created_at, delivered_at, deleted_at, is_shared, recovered_at, purge_after, storage_bucket, storage_path, final_storage_bucket, final_storage_path")
  .order("created_at", { ascending: true });
if (error) throw error;
const out = [];
for (const r of data ?? []) {
  const inv = await inspectCard(r as never);
  out.push({ id: r.id, user: r.user_id, created: r.created_at, downloaded: r.delivered_at, deleted: r.deleted_at, shared: r.is_shared, recovered: r.recovered_at, expires: r.purge_after,
    orig_loc: inv.original?.location ?? null, orig_r2: inv.original?.r2, orig_b2: inv.original?.b2, orig_legacy: inv.original?.legacy, orig_avail: available(inv.original), orig_sha: integrity(inv.original),
    final_loc: inv.final?.location ?? null, final_r2: inv.final?.r2, final_b2: inv.final?.b2, final_legacy: inv.final?.legacy, final_avail: inv.final ? available(inv.final) : "none", final_sha: integrity(inv.final), verdict: inv.verdict });
}
console.log(JSON.stringify(out));
