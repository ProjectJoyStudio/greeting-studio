import type { PlannedObject } from '@/lib/cleanup/engine';
export async function liveOrderInventory(orderId: string, physical = false) {
  const { supabaseAdmin } = await import('@/integrations/supabase/client.server');
  const db = supabaseAdmin;
  const order = await db.from('live_card_attempt_sessions').select('*').eq('id', orderId).single();
  if (order.error) throw new Error(order.error.message);
  const s = order.data;
  const [cards, animations, music, photos] = await Promise.all([
    db.from('live_greeting_cards').select('*').eq('user_id', s.user_id).eq('session_id', s.session_key),
    db.from('live_card_animations').select('*').eq('user_id', s.user_id).eq('session_id', s.session_key),
    db.from('music_generation_operations').select('storage_bucket,storage_path').eq('product', 'live_cards').eq('product_order_id', s.id).eq('owner_user_id', s.user_id).eq('origin','customer'),
    // Reference photographs of the starting picture belong to the same order.
    db.from('live_card_photos').select('storage_bucket,storage_path').eq('order_id', s.id).eq('user_id', s.user_id).is('files_deleted_at', null),
  ]);
  if (cards.error || animations.error || music.error || photos.error) throw new Error('live_order_inventory_unknown');
  const objects: PlannedObject[] = [];
  const projects = new Set<string>([s.id]);
  if (/^[0-9a-f-]{36}$/i.test(s.session_key)) projects.add(s.session_key);
  const add = (bucket: string | null, key: string | null, role: string) => {
    if (!bucket || !key) return;
    objects.push({ bucket, key, role });
    const m = key.match(new RegExp(`^users/${s.user_id}/live-card/([0-9a-f-]{36})/`, 'i'));
    if (bucket === 'r2' && m?.[1]) projects.add(m[1]);
  };
  for (const c of cards.data ?? []) { add(c.storage_bucket,c.storage_path,'source'); add(c.video_storage_bucket,c.video_storage_path,'source_video'); }
  for (const a of animations.data ?? []) { add(a.source_bucket,a.source_path,'source'); add(a.storage_bucket,a.storage_path,'animation'); add(a.final_bucket,a.final_path,'final'); add(a.music_storage_bucket,a.music_storage_path,'music'); }
  for (const m of music.data ?? []) add(m.storage_bucket,m.storage_path,'private_music');
  for (const p of photos.data ?? []) add(p.storage_bucket,p.storage_path,'reference_photo');
  if (physical) {
    const { providerById } = await import('@/lib/storage/registry.server');
    for (const project of projects) {
      const prefix = `users/${s.user_id}/live-card/${project}/`;
      const placements = await db.from('storage_placements').select('object_key').like('object_key', `${prefix}%`);
      if (placements.error) throw new Error('live_order_placements_unknown');
      for (const p of placements.data ?? []) add('r2',p.object_key,'order_revision');
      // Legacy-only orders must not acquire an R2 dependency.
      if (!objects.some(o => o.bucket === 'r2')) continue;
      for (const provider of [providerById('r2'),providerById('b2')]) {
        if (!provider?.isReady() || !provider.listKeys) throw new Error('live_order_provider_inventory_unknown');
        for (const key of await provider.listKeys(prefix)) add('r2',key,'order_physical');
      }
    }
  }
  const seen = new Set<string>();
  return { order:s, projects:[...projects], objects:objects.filter(o => { const k=`${o.bucket}/${o.key}`; if(seen.has(k))return false;seen.add(k);return true; }) };
}
