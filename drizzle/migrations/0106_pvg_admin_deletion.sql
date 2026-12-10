-- What still works on a project: unresolved or running films and scenes, queue jobs, speech checks, held files.
CREATE OR REPLACE FUNCTION public.pvg_generation_busy(_project uuid)
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
  SELECT CASE
    WHEN EXISTS (SELECT 1 FROM public.pvg_videos v WHERE v.project_id = _project AND v.needs_review IS TRUE) THEN 'film_unresolved'
    WHEN EXISTS (SELECT 1 FROM public.pvg_videos v WHERE v.project_id = _project
                  AND (v.status IS NULL OR v.status NOT IN ('ready','failed','discarded','not_selected','selected','saved','preview','delivered','cancelled','canceled','completed','succeeded','error'))) THEN 'film_running'
    WHEN EXISTS (SELECT 1 FROM public.pvg_scenes s WHERE s.project_id = _project
                  AND (s.status IS NULL OR s.status NOT IN ('ready','failed','discarded','not_selected','selected','saved','preview','delivered','cancelled','canceled','completed','succeeded','error'))) THEN 'scene_running'
    WHEN EXISTS (SELECT 1 FROM public.generator_jobs j WHERE j.product = 'pvg' AND j.subject = _project::text
                  AND j.status IN ('waiting','submitting','needs_review')) THEN 'queue_job_active'
    WHEN EXISTS (SELECT 1 FROM public.pvg_listening_attempts l WHERE l.project_id = _project
                  AND l.status IN ('waiting','running','needs_review')) THEN 'speech_check_active'
    WHEN EXISTS (SELECT 1 FROM public.pvg_media_dependencies d WHERE d.project_id = _project AND d.released_at IS NULL) THEN 'media_hold'
    ELSE NULL END
$$;
REVOKE ALL ON FUNCTION public.pvg_generation_busy(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pvg_generation_busy(uuid) TO service_role;

-- Staff "move to recycle bin": same recycle-bin period as an owner's deletion; nothing is removed.
CREATE OR REPLACE FUNCTION public.admin_trash_pvg_project(_actor uuid, _project uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE _p public.pvg_projects%ROWTYPE; _busy text; _at timestamptz := now(); _until timestamptz;
BEGIN
  SELECT * INTO _p FROM public.pvg_projects WHERE id = _project FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'reason', 'not_found'); END IF;
  IF _p.permanently_deleted THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'already_removed', 'user_id', _p.user_id);
  END IF;
  IF _p.deleted_at IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'already_deleted', 'user_id', _p.user_id);
  END IF;
  _busy := public.pvg_generation_busy(_project);
  IF _busy IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'generation_active', 'detail', _busy, 'user_id', _p.user_id);
  END IF;
  _until := _at + make_interval(days => public.pvg_deleted_retention_days());
  UPDATE public.pvg_projects
     SET deleted_at = _at, purge_after = _until, status = 'deleted_by_admin'
   WHERE id = _project;
  RETURN jsonb_build_object('ok', true, 'user_id', _p.user_id, 'deleted_at', _at, 'purge_after', _until,
    'previous', jsonb_build_object('status', _p.status, 'storage_routing', _p.storage_routing,
      'first_download_at', _p.first_download_at, 'retention_deadline', _p.retention_deadline));
END $$;
REVOKE ALL ON FUNCTION public.admin_trash_pvg_project(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_trash_pvg_project(uuid, uuid) TO service_role;

-- Facts for a manual permanent removal of ONE project through R2 + B2 only.
-- Any file in the earlier storage, any file without a recorded place, any
-- running work or in-flight backup makes the project ineligible.
CREATE OR REPLACE FUNCTION public.pvg_permanent_delete_check(_project uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE
  _p public.pvg_projects%ROWTYPE; _prefix text; _busy text; _reason text; _keys text[];
  _r2_out integer; _legacy integer; _unplaced integer; _shared integer; _inflight integer;
  _b2_recorded integer; _b2_other integer; _b2_none integer; _samples integer; _deferred integer; _op text;
BEGIN
  SELECT * INTO _p FROM public.pvg_projects WHERE id = _project;
  IF NOT FOUND THEN RETURN jsonb_build_object('eligible', false, 'reason', 'not_found'); END IF;
  _prefix := 'users/' || _p.user_id::text || '/personal-video-greeting/' || _p.id::text || '/';

  WITH refs AS (
    SELECT DISTINCT r.bucket, r.object_path FROM public.storage_file_refs r
     WHERE r.product = 'pvg' AND r.project_id = _project AND r.object_path IS NOT NULL AND r.object_path <> '')
  SELECT count(*) FILTER (WHERE bucket = 'r2' AND NOT starts_with(object_path, _prefix)),
         count(*) FILTER (WHERE bucket IS DISTINCT FROM 'r2'),
         count(*) FILTER (WHERE bucket = 'r2' AND starts_with(object_path, _prefix)
                           AND NOT EXISTS (SELECT 1 FROM public.storage_placements pl WHERE pl.object_key = refs.object_path AND pl.provider = 'r2')),
         coalesce(sum(CASE WHEN bucket = 'r2' AND starts_with(object_path, _prefix)
                            AND public.cleanup_object_reference_count('r2', object_path, 'pvg_project', _project) > 0 THEN 1 ELSE 0 END), 0)
    INTO _r2_out, _legacy, _unplaced, _shared FROM refs;

  SELECT coalesce(array_agg(DISTINCT u.k), '{}') INTO _keys FROM (
    SELECT r.object_path AS k FROM public.storage_file_refs r
     WHERE r.product = 'pvg' AND r.project_id = _project AND r.bucket = 'r2' AND starts_with(r.object_path, _prefix)
    UNION
    SELECT pl.object_key FROM public.storage_placements pl WHERE starts_with(pl.object_key, _prefix)) u;

  SELECT count(*) FILTER (WHERE b.status = 'present'),
         count(*) FILTER (WHERE b.status IS NOT NULL AND b.status NOT IN ('present','deleted')),
         count(*) FILTER (WHERE b.status IS NULL)
    INTO _b2_recorded, _b2_other, _b2_none
    FROM unnest(_keys) AS k
    LEFT JOIN LATERAL (SELECT pl.status FROM public.storage_placements pl
                        WHERE pl.object_key = k AND pl.provider = 'b2' ORDER BY pl.updated_at DESC LIMIT 1) b ON true;

  SELECT count(*) INTO _inflight FROM public.storage_placements pl
   WHERE starts_with(pl.object_key, _prefix) AND (pl.status = 'copying' OR pl.backup_lease_until > now());
  SELECT count(*) INTO _samples FROM public.pvg_listening_attempts l
   WHERE l.project_id = _project AND l.sample_path IS NOT NULL AND l.sample_removed_at IS NULL
     AND l.sample_bucket IS DISTINCT FROM 'r2';
  SELECT count(*) INTO _deferred FROM public.pvg_deferred_file_removals r
   WHERE r.project_id = _project AND r.removed_at IS NULL AND r.bucket IS DISTINCT FROM 'r2';
  SELECT o.status INTO _op FROM public.cleanup_operations o
   WHERE o.entity_type = 'pvg_project' AND o.entity_id = _project ORDER BY o.created_at DESC LIMIT 1;
  _busy := public.pvg_generation_busy(_project);

  _reason := CASE
    WHEN _p.permanently_deleted THEN 'already_removed'
    WHEN _p.deleted_at IS NULL THEN 'not_in_trash'
    WHEN _p.storage_routing IS DISTINCT FROM 'r2' THEN 'legacy_storage'
    WHEN _legacy + _samples + _deferred > 0 THEN 'mixed_storage'
    WHEN _unplaced > 0 THEN 'unknown_location'
    WHEN _busy IS NOT NULL THEN 'generation_active'
    WHEN _inflight > 0 THEN 'backup_in_flight'
    ELSE NULL END;

  RETURN jsonb_build_object(
    'eligible', _reason IS NULL, 'reason', _reason, 'busy', _busy,
    'project_id', _p.id, 'user_id', _p.user_id, 'email', (SELECT email FROM auth.users WHERE id = _p.user_id),
    'storage_routing', _p.storage_routing, 'status', _p.status,
    'deleted_at', _p.deleted_at, 'purge_after', _p.purge_after, 'removed', _p.permanently_deleted,
    'prefix', _prefix, 'files', coalesce(array_length(_keys, 1), 0),
    'kept_outside_folder', _r2_out, 'kept_shared', _shared,
    'legacy_files', _legacy + _samples + _deferred, 'unplaced', _unplaced, 'in_flight', _inflight,
    'b2_recorded', _b2_recorded, 'b2_other', _b2_other, 'b2_no_record', _b2_none,
    'operation', _op);
END $$;
REVOKE ALL ON FUNCTION public.pvg_permanent_delete_check(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pvg_permanent_delete_check(uuid) TO service_role;

-- Restore: a project a staff member put in the bin returns with its earlier status as well.
CREATE OR REPLACE FUNCTION public.admin_restore_pvg_project(_actor uuid, _project uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _p public.pvg_projects%ROWTYPE; _s jsonb; _status text;
BEGIN
  SELECT * INTO _p FROM public.pvg_projects WHERE id = _project FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'reason', 'not_found'); END IF;
  _s := public.pvg_recovery_state(_project, now());
  IF NOT coalesce((_s->>'eligible')::boolean, false) THEN
    RETURN jsonb_build_object('ok', false, 'reason', coalesce(_s->>'reason', 'unavailable'), 'user_id', _p.user_id, 'state', _s);
  END IF;
  IF _s->>'kind' = 'deleted' THEN
    _status := CASE
      WHEN _p.status_before_delete IS NOT NULL
           AND _p.status_before_delete NOT IN ('deleted_by_user','deleted_by_admin','permanently_deleted','restored_by_admin') THEN _p.status_before_delete
      WHEN _p.status NOT IN ('deleted_by_user','deleted_by_admin','permanently_deleted') THEN _p.status
      WHEN _p.first_download_at IS NOT NULL OR _p.delivered_at IS NOT NULL THEN 'completed'
      ELSE 'restored_by_admin' END;
    UPDATE public.pvg_projects
       SET deleted_at = NULL, purge_after = NULL, status = _status, status_before_delete = NULL,
           restored_at = now(), restored_by = _actor
     WHERE id = _project;
  ELSE
    _status := _p.status;
    UPDATE public.pvg_projects
       SET access_restored_at = now(), access_restored_by = _actor, restored_at = now(), restored_by = _actor
     WHERE id = _project;
  END IF;
  RETURN jsonb_build_object('ok', true, 'kind', _s->>'kind', 'user_id', _p.user_id, 'status', _status,
    'previous', jsonb_build_object('status', _p.status, 'deleted_at', _p.deleted_at, 'purge_after', _p.purge_after,
      'first_download_at', _p.first_download_at, 'retention_deadline', _p.retention_deadline),
    'deadline', _s->'deadline');
END $function$;