CREATE OR REPLACE VIEW public.storage_file_refs WITH (security_invoker = true) AS
-- Create Card
SELECT 'create_card'::text AS product, c.id AS project_id, c.user_id AS owner_user_id, c.id AS file_id, 'user_greeting_cards'::text AS source_table, 'card_image'::text AS category, 'source'::text AS stage, c.storage_bucket AS bucket, c.storage_path AS object_path, c.created_at, c.delivered_at, NULL::text AS delivery_status, c.purge_after AS recycle_deadline, c.deleted_at, false AS permanently_deleted
  FROM public.user_greeting_cards c WHERE c.storage_path IS NOT NULL
UNION ALL SELECT 'create_card', c.id, c.user_id, c.id, 'user_greeting_cards', 'card_final', 'final', c.final_storage_bucket, c.final_storage_path, c.created_at, c.delivered_at, NULL, c.purge_after, c.deleted_at, false
  FROM public.user_greeting_cards c WHERE c.final_storage_path IS NOT NULL
UNION ALL SELECT 'create_card', d.id, d.user_id, d.id, 'user_card_drafts', 'card_draft', 'temporary', d.storage_bucket, d.storage_path, d.created_at, NULL, NULL, NULL, NULL, false
  FROM public.user_card_drafts d WHERE d.storage_path IS NOT NULL
-- Live Cards
UNION ALL SELECT 'live_card', g.id, g.user_id, g.id, 'live_greeting_cards', 'start_image', 'source', g.storage_bucket, g.storage_path, g.created_at, NULL, NULL, g.purge_after, g.deleted_at, false
  FROM public.live_greeting_cards g WHERE g.storage_path IS NOT NULL
UNION ALL SELECT 'live_card', g.id, g.user_id, g.id, 'live_greeting_cards', 'animation_video', 'temporary', g.video_storage_bucket, g.video_storage_path, g.created_at, NULL, NULL, g.purge_after, g.deleted_at, false
  FROM public.live_greeting_cards g WHERE g.video_storage_path IS NOT NULL
UNION ALL SELECT 'live_card', a.id, a.user_id, a.id, 'live_card_animations', 'source_image', 'source', a.source_bucket, a.source_path, a.created_at, a.delivered_at, a.delivery_status, a.purge_after, a.deleted_at, false
  FROM public.live_card_animations a WHERE a.source_path IS NOT NULL
UNION ALL SELECT 'live_card', a.id, a.user_id, a.id, 'live_card_animations', 'animation_video', 'temporary', a.storage_bucket, a.storage_path, a.created_at, a.delivered_at, a.delivery_status, a.purge_after, a.deleted_at, false
  FROM public.live_card_animations a WHERE a.storage_path IS NOT NULL
UNION ALL SELECT 'live_card', a.id, a.user_id, a.id, 'live_card_animations', 'finished_video', 'final', a.final_bucket, a.final_path, a.created_at, a.delivered_at, a.delivery_status, a.purge_after, a.deleted_at, false
  FROM public.live_card_animations a WHERE a.final_path IS NOT NULL
UNION ALL SELECT 'live_card', a.id, a.user_id, a.id, 'live_card_animations', 'music_mix', 'final', a.music_storage_bucket, a.music_storage_path, a.created_at, a.delivered_at, a.delivery_status, a.purge_after, a.deleted_at, false
  FROM public.live_card_animations a WHERE a.music_storage_path IS NOT NULL
-- Personal Video Greetings
UNION ALL SELECT 'pvg', s.project_id, s.user_id, s.id, 'pvg_scenes', 'start_scene', 'source', s.storage_bucket, s.storage_path, s.created_at, NULL, NULL, p.purge_after, p.deleted_at, coalesce(p.permanently_deleted,false)
  FROM public.pvg_scenes s LEFT JOIN public.pvg_projects p ON p.id = s.project_id WHERE s.storage_path IS NOT NULL
UNION ALL SELECT 'pvg', pe.project_id, pe.user_id, pe.id, 'pvg_people', 'uploaded_photo', 'source', pe.original_bucket, pe.original_path, pe.created_at, NULL, NULL, p.purge_after, p.deleted_at, coalesce(p.permanently_deleted,false)
  FROM public.pvg_people pe LEFT JOIN public.pvg_projects p ON p.id = pe.project_id WHERE pe.original_path IS NOT NULL
UNION ALL SELECT 'pvg', pe.project_id, pe.user_id, pe.id, 'pvg_people', 'optimized_photo', 'temporary', pe.optimized_bucket, pe.optimized_path, pe.created_at, NULL, NULL, p.purge_after, p.deleted_at, coalesce(p.permanently_deleted,false)
  FROM public.pvg_people pe LEFT JOIN public.pvg_projects p ON p.id = pe.project_id WHERE pe.optimized_path IS NOT NULL
UNION ALL SELECT 'pvg', pe.project_id, pe.user_id, pe.id, 'pvg_people', 'voice_recording', 'source', pe.recording_bucket, pe.recording_path, pe.created_at, NULL, NULL, p.purge_after, p.deleted_at, coalesce(p.permanently_deleted,false)
  FROM public.pvg_people pe LEFT JOIN public.pvg_projects p ON p.id = pe.project_id WHERE pe.recording_path IS NOT NULL
UNION ALL SELECT 'pvg', r.project_id, r.user_id, r.id, 'pvg_voice_recordings', 'voice_recording', 'source', r.original_bucket, r.original_path, r.created_at, NULL, NULL, p.purge_after, p.deleted_at, coalesce(p.permanently_deleted,false)
  FROM public.pvg_voice_recordings r LEFT JOIN public.pvg_projects p ON p.id = r.project_id WHERE r.original_path IS NOT NULL
UNION ALL SELECT 'pvg', r.project_id, r.user_id, r.id, 'pvg_voice_recordings', 'voice_processed', 'temporary', coalesce(r.processed_bucket, r.original_bucket), r.processed_path, r.created_at, NULL, NULL, p.purge_after, p.deleted_at, coalesce(p.permanently_deleted,false)
  FROM public.pvg_voice_recordings r LEFT JOIN public.pvg_projects p ON p.id = r.project_id WHERE r.processed_path IS NOT NULL
UNION ALL SELECT 'pvg', r.project_id, r.user_id, r.id, 'pvg_voice_recordings', 'voice_enhanced', 'temporary', coalesce(r.enhanced_bucket, r.original_bucket), r.enhanced_path, r.created_at, NULL, NULL, p.purge_after, p.deleted_at, coalesce(p.permanently_deleted,false)
  FROM public.pvg_voice_recordings r LEFT JOIN public.pvg_projects p ON p.id = r.project_id WHERE r.enhanced_path IS NOT NULL
UNION ALL SELECT 'pvg', v.project_id, v.user_id, v.id, 'pvg_voiceovers', 'voiceover', 'temporary', v.storage_bucket, v.storage_path, v.created_at, NULL, NULL, p.purge_after, p.deleted_at, coalesce(p.permanently_deleted,false)
  FROM public.pvg_voiceovers v LEFT JOIN public.pvg_projects p ON p.id = v.project_id WHERE v.storage_path IS NOT NULL
UNION ALL SELECT 'pvg', v.project_id, v.user_id, v.id, 'pvg_videos', 'final_video', 'final', v.storage_bucket, v.storage_path, v.created_at, v.delivered_at, NULL, p.purge_after, p.deleted_at, coalesce(p.permanently_deleted,false)
  FROM public.pvg_videos v LEFT JOIN public.pvg_projects p ON p.id = v.project_id WHERE v.storage_path IS NOT NULL
UNION ALL SELECT 'pvg', v.project_id, v.user_id, v.id, 'pvg_videos', 'intermediate_video', 'temporary', coalesce(v.silent_bucket, v.storage_bucket), v.silent_path, v.created_at, v.delivered_at, NULL, p.purge_after, p.deleted_at, coalesce(p.permanently_deleted,false)
  FROM public.pvg_videos v LEFT JOIN public.pvg_projects p ON p.id = v.project_id WHERE v.silent_path IS NOT NULL
UNION ALL SELECT 'pvg', v.project_id, v.user_id, v.id, 'pvg_videos', 'mixed_final', 'final', v.storage_bucket, v.mix_storage_path, v.created_at, v.delivered_at, NULL, p.purge_after, p.deleted_at, coalesce(p.permanently_deleted,false)
  FROM public.pvg_videos v LEFT JOIN public.pvg_projects p ON p.id = v.project_id WHERE v.mix_storage_path IS NOT NULL
UNION ALL SELECT 'pvg', pv.project_id, pv.user_id, pv.id, 'pvg_personal_voices', 'personal_voice_sample', 'source', pv.source_bucket, pv.source_path, pv.created_at, NULL, NULL, NULL, NULL, false
  FROM public.pvg_personal_voices pv WHERE pv.source_path IS NOT NULL
-- Memory Book (read-only: existing R2/B2 placements plus Cloud-bucket materials/designs)
UNION ALL SELECT 'memory_book',
    coalesce(k.project_id, CASE WHEN split_part(k.object_key,'/',3) ~ '^[0-9a-f-]{36}$' THEN split_part(k.object_key,'/',3)::uuid END),
    coalesce(k.user_id, CASE WHEN split_part(k.object_key,'/',2) ~ '^[0-9a-f-]{36}$' THEN split_part(k.object_key,'/',2)::uuid END),
    NULL::uuid, 'storage_placements',
    CASE WHEN k.object_key LIKE '%/designs/%' THEN 'design' WHEN k.object_key LIKE '%/photos/%' THEN 'photo' WHEN k.object_key LIKE '%.mp4' THEN 'video' WHEN k.object_key LIKE '%/music/%' THEN 'music' ELSE 'book_file' END,
    CASE WHEN k.object_key LIKE '%/completed/%' THEN 'final' WHEN k.object_key LIKE '%/working/%' THEN 'source' ELSE 'unknown' END,
    'r2', k.object_key, k.created_at, NULL, NULL, NULL, NULL, false
  FROM (SELECT DISTINCT ON (object_key) object_key, user_id, project_id, created_at FROM public.storage_placements
        WHERE product = 'memory-book' OR object_key LIKE 'memory-book/%' OR object_key LIKE 'users/%/memory-book/%'
        ORDER BY object_key, (provider = 'r2') DESC) k
UNION ALL SELECT 'memory_book', m.book_id, m.user_id, m.id, 'memory_book_materials', 'material_' || coalesce(m.kind,'file'), 'source', m.bucket, m.path, m.created_at, NULL, NULL, NULL, NULL, false
  FROM public.memory_book_materials m WHERE m.bucket <> 'r2' AND m.path IS NOT NULL
UNION ALL SELECT 'memory_book', d.book_id, d.user_id, d.id, 'memory_book_designs', 'design', 'source', d.bucket, d.path, d.created_at, NULL, NULL, NULL, NULL, false
  FROM public.memory_book_designs d WHERE d.bucket <> 'r2' AND d.path IS NOT NULL;

COMMENT ON VIEW public.storage_file_refs IS 'Logical file registry derived from existing product records (read-only, service-only). Physical copies: storage.objects (Lovable Cloud) and storage_placements (R2/B2).';

CREATE OR REPLACE VIEW public.storage_file_registry WITH (security_invoker = true) AS
SELECT f.product, f.project_id, f.owner_user_id, f.file_id, f.source_table, f.category, f.stage, f.bucket, f.object_path,
  f.created_at, f.delivered_at, f.delivery_status, f.recycle_deadline, f.deleted_at, f.permanently_deleted,
  CASE WHEN f.bucket = 'r2' THEN 'r2' ELSE 'lovable_cloud' END AS primary_provider,
  CASE WHEN f.bucket = 'r2' THEN coalesce(r2.status, 'unknown')
       WHEN o.id IS NOT NULL THEN 'present_recorded' ELSE 'not_found' END AS primary_status,
  CASE WHEN f.bucket = 'r2' THEN r2.verified_at ELSE NULL END AS primary_verified_at,
  CASE WHEN f.bucket = 'r2' THEN r2.size_bytes ELSE nullif(o.metadata->>'size','')::bigint END AS size_bytes,
  CASE WHEN f.bucket = 'r2' THEN 'b2' ELSE NULL END AS backup_provider,
  CASE WHEN f.bucket <> 'r2' THEN 'not_configured'
       WHEN b2.status IS NULL THEN 'missing'
       WHEN b2.status = 'present' AND b2.verified_at IS NOT NULL THEN 'verified'
       WHEN b2.status = 'present' THEN 'unknown'
       WHEN b2.status IN ('pending','copying') THEN 'pending'
       ELSE b2.status END AS backup_status,
  b2.verified_at AS backup_verified_at,
  CASE WHEN f.owner_user_id IS NULL THEN 'needs_review'
       WHEN position(f.owner_user_id::text IN coalesce(f.object_path,'')) = 0 THEN 'needs_review'
       ELSE 'consistent' END AS ownership_state,
  CASE WHEN f.permanently_deleted THEN 'permanently_deleted' WHEN f.deleted_at IS NOT NULL THEN 'in_recycle_bin'
       WHEN f.bucket = 'r2' AND r2.status = 'deleted' THEN 'deleted' ELSE 'active' END AS cleanup_state
FROM public.storage_file_refs f
LEFT JOIN storage.objects o ON f.bucket <> 'r2' AND o.bucket_id = f.bucket AND o.name = f.object_path
LEFT JOIN public.storage_placements r2 ON f.bucket = 'r2' AND r2.object_key = f.object_path AND r2.provider = 'r2'
LEFT JOIN public.storage_placements b2 ON f.bucket = 'r2' AND b2.object_key = f.object_path AND b2.provider = 'b2';

COMMENT ON VIEW public.storage_file_registry IS 'Admin search over logical files with physical-copy status. Read-only, service_role only.';

REVOKE ALL ON public.storage_file_refs FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.storage_file_registry FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.storage_file_refs TO service_role;
GRANT SELECT ON public.storage_file_registry TO service_role;