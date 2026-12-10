-- 1. Permission names of the PVG family (pvg_view, pvg_media, pvg_recover, pvg_delete).
ALTER TABLE public.admin_permissions DROP CONSTRAINT admin_permissions_permission_check;
ALTER TABLE public.admin_permissions ADD CONSTRAINT admin_permissions_permission_check
  CHECK (permission = 'card_recovery' OR permission ~ '^(generator|incident|live|pvg)_[a-z_]{2,40}$');

-- 2. Read-only search over Personal Video Greeting projects.
CREATE OR REPLACE FUNCTION public.admin_pvg_projects(_user uuid, _email text, _id uuid, _stage text, _limit integer, _offset integer)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
WITH owners AS (
  SELECT id FROM auth.users WHERE _email IS NOT NULL AND lower(email) = lower(_email)
), staged AS (
  SELECT p.id, p.user_id, p.status, p.workflow_step, p.created_at, p.updated_at, p.delivered_at, p.first_download_at,
         p.access_expires_at, p.deleted_at, p.purge_after, p.restored_at, p.permanently_deleted, p.storage_routing,
         sc.total AS scenes, sc.active AS scenes_active, sc.ready AS scenes_ready, sc.failed AS scenes_failed,
         vd.total AS films, vd.queued AS films_queued, vd.running AS films_running, vd.ready AS films_ready,
         vd.failed AS films_failed, vd.review AS films_review,
         ls.active AS speech_active, ls.review AS speech_review, gj.waiting AS jobs_waiting,
         CASE
           WHEN p.permanently_deleted THEN 'removed'
           WHEN p.deleted_at IS NOT NULL THEN 'deleted'
           WHEN vd.review > 0 OR ls.review > 0 THEN 'review'
           WHEN vd.running > 0 THEN 'film_processing'
           WHEN vd.queued > 0 THEN 'film_queued'
           WHEN sc.active > 0 THEN 'scene_generating'
           WHEN ls.active > 0 THEN 'speech_check'
           WHEN gj.waiting > 0 THEN 'queued'
           WHEN p.delivered_at IS NOT NULL OR p.status = 'completed' THEN 'completed'
           WHEN vd.ready > 0 THEN 'film_ready'
           WHEN vd.failed > 0 OR (sc.total > 0 AND sc.ready = 0 AND sc.failed > 0) THEN 'failed'
           ELSE 'draft'
         END AS stage
  FROM public.pvg_projects p
  CROSS JOIN LATERAL (
    SELECT count(*) AS total,
           count(*) FILTER (WHERE s.status NOT IN ('ready','failed')) AS active,
           count(*) FILTER (WHERE s.status = 'ready') AS ready,
           count(*) FILTER (WHERE s.status = 'failed') AS failed
    FROM public.pvg_scenes s WHERE s.project_id = p.id) sc
  CROSS JOIN LATERAL (
    SELECT count(*) AS total,
           count(*) FILTER (WHERE v.status = 'pending') AS queued,
           count(*) FILTER (WHERE v.status NOT IN ('pending','ready','failed')) AS running,
           count(*) FILTER (WHERE v.status = 'ready') AS ready,
           count(*) FILTER (WHERE v.status = 'failed') AS failed,
           count(*) FILTER (WHERE v.needs_review OR (v.status NOT IN ('ready','failed') AND coalesce(v.submission_state,'') LIKE '%uncertain%')) AS review
    FROM public.pvg_videos v WHERE v.project_id = p.id) vd
  CROSS JOIN LATERAL (
    SELECT count(*) FILTER (WHERE l.status IN ('stored','waiting','processing')) AS active,
           count(*) FILTER (WHERE l.status = 'needs_review') AS review
    FROM public.pvg_listening_attempts l WHERE l.project_id = p.id) ls
  CROSS JOIN LATERAL (
    SELECT count(*) AS waiting FROM public.generator_jobs g
    WHERE g.product = 'pvg' AND g.subject = p.id::text AND g.status IN ('waiting','submitting')) gj
  WHERE (_user IS NULL OR p.user_id = _user)
    AND (_email IS NULL OR p.user_id IN (SELECT id FROM owners))
    AND (_id IS NULL OR p.id = _id OR EXISTS (SELECT 1 FROM public.pvg_videos v WHERE v.project_id = p.id AND v.id = _id))
), filtered AS (
  SELECT * FROM staged t
  WHERE _stage IS NULL OR t.stage = _stage
     OR (_stage = 'unfinished' AND t.stage NOT IN ('completed','deleted','removed'))
), page AS (
  SELECT * FROM filtered ORDER BY updated_at DESC NULLS LAST, id
  LIMIT greatest(1, least(coalesce(_limit, 25), 100)) OFFSET greatest(0, coalesce(_offset, 0))
)
SELECT jsonb_build_object(
  'total', (SELECT count(*) FROM filtered),
  'rows', coalesce((
    SELECT jsonb_agg(jsonb_build_object(
      'id', t.id, 'user_id', t.user_id, 'email', u.email, 'status', t.status, 'workflow_step', t.workflow_step,
      'stage', t.stage, 'created_at', t.created_at, 'updated_at', t.updated_at,
      'delivered_at', t.delivered_at, 'first_download_at', t.first_download_at, 'access_expires_at', t.access_expires_at,
      'deleted_at', t.deleted_at, 'purge_after', t.purge_after, 'restored_at', t.restored_at,
      'recoverable', (t.deleted_at IS NOT NULL AND NOT t.permanently_deleted AND (t.purge_after IS NULL OR t.purge_after > now())),
      'storage_routing', t.storage_routing,
      'scenes', t.scenes, 'scenes_active', t.scenes_active, 'scenes_ready', t.scenes_ready, 'scenes_failed', t.scenes_failed,
      'films', t.films, 'films_queued', t.films_queued, 'films_running', t.films_running, 'films_ready', t.films_ready,
      'films_failed', t.films_failed, 'films_review', t.films_review,
      'speech_active', t.speech_active, 'jobs_waiting', t.jobs_waiting,
      'files', f.files, 'files_recorded', f.recorded, 'r2_files', f.r2_files, 'b2_verified', f.b2_verified, 'b2_failed', f.b2_failed,
      'holds', h.holds
    ) ORDER BY t.updated_at DESC NULLS LAST, t.id)
    FROM page t
    LEFT JOIN auth.users u ON u.id = t.user_id
    CROSS JOIN LATERAL (
      SELECT count(*) AS files,
             count(*) FILTER (WHERE r.primary_status IN ('present','present_recorded')) AS recorded,
             count(*) FILTER (WHERE r.primary_provider = 'r2') AS r2_files,
             count(*) FILTER (WHERE r.primary_provider = 'r2' AND r.backup_status = 'verified') AS b2_verified,
             count(*) FILTER (WHERE r.primary_provider = 'r2' AND r.backup_status = 'failed') AS b2_failed
      FROM public.storage_file_registry r WHERE r.product = 'pvg' AND r.project_id = t.id) f
    CROSS JOIN LATERAL (
      SELECT count(*) AS holds FROM public.pvg_media_dependencies d WHERE d.project_id = t.id AND d.released_at IS NULL) h
  ), '[]'::jsonb));
$$;
REVOKE ALL ON FUNCTION public.admin_pvg_projects(uuid, text, uuid, text, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_pvg_projects(uuid, text, uuid, text, integer, integer) TO service_role;

-- 3. Read-only details of one project: records and recorded storage state, no file is touched.
CREATE OR REPLACE FUNCTION public.admin_pvg_project_details(_project uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
SELECT jsonb_build_object(
  'project', (SELECT jsonb_build_object(
      'id', p.id, 'user_id', p.user_id, 'email', (SELECT email FROM auth.users WHERE id = p.user_id),
      'recipient_name', p.recipient_name, 'occasion', p.occasion, 'scene_description', p.scene_description,
      'greeting_mode', p.greeting_mode, 'greeting_text', p.greeting_text, 'status', p.status, 'workflow_step', p.workflow_step,
      'video_duration_seconds', p.video_duration_seconds, 'speech_mode', p.speech_mode, 'storage_routing', p.storage_routing,
      'created_at', p.created_at, 'updated_at', p.updated_at, 'delivered_at', p.delivered_at,
      'first_download_at', p.first_download_at, 'access_expires_at', p.access_expires_at,
      'delivered_video_id', p.delivered_video_id, 'selected_scene_id', p.selected_scene_id,
      'deleted_at', p.deleted_at, 'purge_after', p.purge_after, 'restored_at', p.restored_at,
      'permanently_deleted', p.permanently_deleted)
    FROM public.pvg_projects p WHERE p.id = _project),
  'people', coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id', e.id, 'name', e.name, 'position', e.position, 'role', e.role, 'face_quality', e.face_quality,
      'voice_name', e.voice_name, 'voice_source', e.voice_source, 'part_text', e.part_text,
      'extra_photos', CASE WHEN jsonb_typeof(e.extra_photos) = 'array' THEN jsonb_array_length(e.extra_photos) ELSE 0 END)
      ORDER BY e.position, e.created_at) FROM public.pvg_people e WHERE e.project_id = _project), '[]'::jsonb),
  'scenes', coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id', s.id, 'variation_index', s.variation_index, 'status', s.status, 'generator_key', s.generator_key,
      'generator_model', s.generator_model, 'error_code', s.error_code, 'created_at', s.created_at,
      'submitted_at', s.submitted_at, 'wait_deadline', s.wait_deadline, 'completed_at', s.completed_at)
      ORDER BY s.created_at, s.variation_index) FROM public.pvg_scenes s WHERE s.project_id = _project), '[]'::jsonb),
  'videos', coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id', v.id, 'status', v.status, 'stage', v.stage, 'submission_state', v.submission_state, 'speech_route', v.speech_route,
      'duration_seconds', v.duration_seconds, 'video_generator_key', v.video_generator_key,
      'video_generator_model', v.video_generator_model, 'lipsync_generator_key', v.lipsync_generator_key,
      'video_prediction_id', v.video_prediction_id, 'lipsync_prediction_id', v.lipsync_prediction_id,
      'error_code', v.error_code, 'needs_review', v.needs_review, 'review_reason', v.review_reason,
      'reconcile_attempts', v.reconcile_attempts, 'last_reconcile_at', v.last_reconcile_at,
      'next_reconcile_at', v.next_reconcile_at, 'last_reconcile_error', left(v.last_reconcile_error, 200),
      'callback_count', v.callback_count, 'is_selected', v.is_selected, 'has_music_mix', v.mix_storage_path IS NOT NULL,
      'created_at', v.created_at, 'completed_at', v.completed_at, 'delivered_at', v.delivered_at)
      ORDER BY v.created_at) FROM public.pvg_videos v WHERE v.project_id = _project), '[]'::jsonb),
  'voiceovers', coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id', o.id, 'provider', o.provider, 'voice_name', o.voice_name, 'language', o.language, 'model_label', o.model_label,
      'duration_seconds', o.duration_seconds, 'character_count', o.character_count, 'speech_mode', o.speech_mode,
      'greeting_text', o.greeting_text, 'generated_at', o.generated_at)
      ORDER BY o.generated_at) FROM public.pvg_voiceovers o WHERE o.project_id = _project), '[]'::jsonb),
  'recordings', coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id', c.id, 'person_id', c.person_id, 'language', c.language, 'duration_seconds', c.duration_seconds,
      'processing_status', c.processing_status, 'processing_error', left(c.processing_error, 200),
      'voice_model_status', c.voice_model_status, 'active_version', c.active_version, 'created_at', c.created_at)
      ORDER BY c.created_at) FROM public.pvg_voice_recordings c WHERE c.project_id = _project), '[]'::jsonb),
  'listening', coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id', l.id, 'status', l.status, 'language', l.language, 'sample_state', l.sample_state,
      'created_at', l.created_at, 'settled_at', l.settled_at)
      ORDER BY l.created_at) FROM public.pvg_listening_attempts l WHERE l.project_id = _project), '[]'::jsonb),
  'jobs', coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id', g.id, 'function_id', g.function_id, 'status', g.status, 'generator_key', g.generator_key,
      'error_code', g.error_code, 'attempts', g.attempts, 'queued_at', g.queued_at, 'wait_deadline', g.wait_deadline,
      'contacted_at', g.contacted_at, 'finished_at', g.finished_at)
      ORDER BY g.created_at DESC) FROM (
        SELECT * FROM public.generator_jobs j WHERE j.product = 'pvg' AND j.subject = _project::text
        ORDER BY j.created_at DESC LIMIT 50) g), '[]'::jsonb),
  'holds', (SELECT count(*) FROM public.pvg_media_dependencies d WHERE d.project_id = _project AND d.released_at IS NULL),
  'deferred_removals', (SELECT count(*) FROM public.pvg_deferred_file_removals r WHERE r.project_id = _project AND r.removed_at IS NULL),
  'cleanup', (SELECT jsonb_build_object('status', o.status, 'last_error', left(o.last_error, 200), 'updated_at', o.updated_at)
      FROM public.cleanup_operations o WHERE o.entity_type = 'pvg_project' AND o.entity_id::text = _project::text
      ORDER BY o.created_at DESC LIMIT 1),
  'files', coalesce((SELECT jsonb_agg(jsonb_build_object(
      'file_id', r.file_id, 'source_table', r.source_table, 'category', r.category, 'stage', r.stage,
      'bucket', r.bucket, 'key', r.object_path, 'primary_provider', r.primary_provider, 'primary_status', r.primary_status,
      'primary_verified_at', r.primary_verified_at, 'size_bytes', r.size_bytes,
      'backup_status', r.backup_status, 'backup_verified_at', r.backup_verified_at, 'sha256_state', r.sha256_state,
      'backup_last_error', left(r.backup_last_error, 200), 'backup_retry_count', r.backup_retry_count,
      'cleanup_state', r.cleanup_state,
      'checksum', (SELECT pl.checksum FROM public.storage_placements pl
                   WHERE r.bucket = 'r2' AND pl.object_key = r.object_path AND pl.provider = 'r2' LIMIT 1))
      ORDER BY r.source_table, r.category, r.created_at)
    FROM public.storage_file_registry r WHERE r.product = 'pvg' AND r.project_id = _project), '[]'::jsonb)
);
$$;
REVOKE ALL ON FUNCTION public.admin_pvg_project_details(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_pvg_project_details(uuid) TO service_role;