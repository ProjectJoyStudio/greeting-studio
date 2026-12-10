ALTER TABLE public.pvg_projects
  ADD COLUMN IF NOT EXISTS retention_deadline timestamptz,
  ADD COLUMN IF NOT EXISTS retention_days_applied integer,
  ADD COLUMN IF NOT EXISTS access_restored_at timestamptz,
  ADD COLUMN IF NOT EXISTS access_restored_by uuid,
  ADD COLUMN IF NOT EXISTS status_before_delete text;

COMMENT ON COLUMN public.pvg_projects.retention_deadline IS 'Administrative retention deadline of a downloaded film: first_download_at + the global delivered_days at that moment. Written once by pvg_begin_download; never recalculated.';
COMMENT ON COLUMN public.pvg_projects.retention_days_applied IS 'The global delivered_days value that produced retention_deadline.';
COMMENT ON COLUMN public.pvg_projects.access_restored_at IS 'An administrator gave the finished film back to its owner; customer access then lasts until retention_deadline.';
COMMENT ON COLUMN public.pvg_projects.status_before_delete IS 'Project status at the moment it entered the recycle bin; restored by admin_restore_pvg_project.';

CREATE INDEX IF NOT EXISTS pvg_projects_retention_deadline_idx
  ON public.pvg_projects (retention_deadline)
  WHERE retention_deadline IS NOT NULL AND deleted_at IS NULL AND permanently_deleted = false;

-- Recycle-bin period of a project its owner deleted (app_settings pvg_retention_days: 1, 2 or 3 days).
CREATE OR REPLACE FUNCTION public.pvg_deleted_retention_days()
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT CASE WHEN v IN ('1','2','3') THEN v::integer ELSE 3 END
  FROM (SELECT (SELECT value->>'days' FROM public.app_settings WHERE key = 'pvg_retention_days') AS v) s
$$;
REVOKE ALL ON FUNCTION public.pvg_deleted_retention_days() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pvg_deleted_retention_days() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.guard_pvg_project_write()
RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public' AS $function$
DECLARE _client boolean := public.is_client_write();
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF _client THEN RAISE EXCEPTION 'protected_field' USING ERRCODE = '42501'; END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF _client THEN
      NEW.generations_used := 0; NEW.generations_limit := 5; NEW.scene_packs := 0; NEW.credits_charged := 0;
      NEW.credit_history := '[]'::jsonb; NEW.permanently_deleted := false; NEW.restored_at := NULL;
      NEW.restored_by := NULL; NEW.delivered_at := NULL; NEW.status := 'draft'; NEW.scene_paid_attempts := 0; NEW.scene_paid_credits := 0;
      NEW.first_download_at := NULL; NEW.access_expires_at := NULL; NEW.delivered_video_id := NULL;
      NEW.retention_deadline := NULL; NEW.retention_days_applied := NULL; NEW.access_restored_at := NULL;
      NEW.access_restored_by := NULL; NEW.status_before_delete := NULL;
    END IF;
    RETURN NEW;
  END IF;
  IF _client THEN
    IF (NEW.user_id, NEW.generations_used, NEW.generations_limit, NEW.scene_packs, NEW.credits_charged, NEW.credit_history,
        NEW.permanently_deleted, NEW.restored_at, NEW.restored_by, NEW.delivered_at, NEW.scene_paid_attempts, NEW.scene_paid_credits,
        NEW.first_download_at, NEW.access_expires_at, NEW.delivered_video_id,
        NEW.retention_deadline, NEW.retention_days_applied, NEW.access_restored_at, NEW.access_restored_by, NEW.status_before_delete)
       IS DISTINCT FROM
       (OLD.user_id, OLD.generations_used, OLD.generations_limit, OLD.scene_packs, OLD.credits_charged, OLD.credit_history,
        OLD.permanently_deleted, OLD.restored_at, OLD.restored_by, OLD.delivered_at, OLD.scene_paid_attempts, OLD.scene_paid_credits,
        OLD.first_download_at, OLD.access_expires_at, OLD.delivered_video_id,
        OLD.retention_deadline, OLD.retention_days_applied, OLD.access_restored_at, OLD.access_restored_by, OLD.status_before_delete)
       OR (NEW.status IS DISTINCT FROM OLD.status AND NEW.status NOT IN ('draft','scene_selected','deleted_by_user')) THEN
      RAISE EXCEPTION 'protected_field' USING ERRCODE = '42501';
    END IF;
    -- The recycle bin: an owner may put a project in, never take it out or move its deadline.
    IF OLD.deleted_at IS NOT NULL THEN
      IF NEW.deleted_at IS DISTINCT FROM OLD.deleted_at OR NEW.purge_after IS DISTINCT FROM OLD.purge_after THEN
        RAISE EXCEPTION 'protected_field' USING ERRCODE = '42501';
      END IF;
    ELSIF NEW.deleted_at IS NOT NULL THEN
      NEW.deleted_at := now();
      IF NEW.purge_after IS NOT NULL THEN
        NEW.purge_after := now() + make_interval(days => public.pvg_deleted_retention_days());
      END IF;
    ELSIF NEW.purge_after IS DISTINCT FROM OLD.purge_after THEN
      RAISE EXCEPTION 'protected_field' USING ERRCODE = '42501';
    END IF;
  END IF;
  IF OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL THEN
    NEW.status_before_delete := OLD.status;
  END IF;
  RETURN NEW;
END $function$;

-- First server-authorized download: starts the 7-day customer access and, once,
-- the administrative retention deadline from the global delivered_days setting.
CREATE OR REPLACE FUNCTION public.pvg_begin_download(_user_id uuid, _project_id uuid, _video_id uuid, _now timestamp with time zone DEFAULT now())
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE _p public.pvg_projects%ROWTYPE; _v public.pvg_videos%ROWTYPE; _days integer; _until timestamptz;
BEGIN
  SELECT * INTO _p FROM public.pvg_projects WHERE id = _project_id AND user_id = _user_id FOR UPDATE;
  IF NOT FOUND OR _p.deleted_at IS NOT NULL OR coalesce(_p.permanently_deleted,false) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;
  IF _p.first_download_at IS NOT NULL THEN
    IF _p.delivered_video_id IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
    _until := _p.access_expires_at;
    -- A film an administrator gave back stays open until its recorded retention deadline.
    IF _p.access_restored_at IS NOT NULL AND _p.retention_deadline IS NOT NULL AND _p.retention_deadline > _until THEN
      _until := _p.retention_deadline;
    END IF;
    IF _now >= _until THEN
      RETURN jsonb_build_object('ok', false, 'error', 'expired', 'access_expires_at', _until);
    END IF;
    RETURN jsonb_build_object('ok', true, 'started', false, 'video_id', _p.delivered_video_id,
      'first_download_at', _p.first_download_at, 'access_expires_at', _until);
  END IF;
  SELECT * INTO _v FROM public.pvg_videos WHERE id = _video_id AND project_id = _project_id AND user_id = _user_id AND status = 'ready';
  IF NOT FOUND OR _v.storage_path IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
  SELECT value INTO _days FROM public.product_retention_settings WHERE product = 'pvg' AND key = 'delivered_days';
  IF _days IS NOT NULL AND _days < 7 THEN _days := NULL; END IF;
  UPDATE public.pvg_projects SET first_download_at = _now, access_expires_at = _now + interval '7 days',
    delivered_video_id = _v.id, delivered_at = coalesce(delivered_at, _now), status = 'completed',
    retention_deadline = CASE WHEN _days IS NULL THEN NULL ELSE _now + make_interval(days => _days) END,
    retention_days_applied = _days
  WHERE id = _p.id;
  UPDATE public.pvg_videos SET delivered_at = coalesce(delivered_at, _now) WHERE id = _v.id;
  RETURN jsonb_build_object('ok', true, 'started', true, 'video_id', _v.id,
    'first_download_at', _now, 'access_expires_at', _now + interval '7 days');
END $function$;
REVOKE ALL ON FUNCTION public.pvg_begin_download(uuid, uuid, uuid, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pvg_begin_download(uuid, uuid, uuid, timestamptz) TO service_role;

-- The one recovery rule for every staff screen. Reads only; never invents a date.
CREATE OR REPLACE FUNCTION public.pvg_recovery_state(_project uuid, _now timestamptz DEFAULT now())
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE _p public.pvg_projects%ROWTYPE; _c record; _kind text; _started timestamptz; _deadline timestamptz; _reason text; _holds integer;
BEGIN
  SELECT * INTO _p FROM public.pvg_projects WHERE id = _project;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('kind', 'none', 'eligible', false, 'reason', 'not_found');
  END IF;
  SELECT o.status, o.objects_total, o.objects_verified, o.objects_absent, o.objects_protected, o.objects_unresolved,
         o.record_finalized_at, left(o.last_error, 200) AS last_error
    INTO _c FROM public.cleanup_operations o
   WHERE o.entity_type = 'pvg_project' AND o.entity_id = _project
   ORDER BY o.created_at DESC LIMIT 1;
  SELECT count(*) INTO _holds FROM public.pvg_media_dependencies d WHERE d.project_id = _project AND d.released_at IS NULL;

  IF _p.deleted_at IS NOT NULL THEN
    -- Deleted by its owner: the existing recycle-bin deadline governs; an earlier download deadline wins.
    _kind := 'deleted'; _started := _p.deleted_at;
    _deadline := CASE WHEN _p.purge_after IS NULL THEN NULL
                      WHEN _p.retention_deadline IS NULL THEN _p.purge_after
                      ELSE least(_p.purge_after, _p.retention_deadline) END;
  ELSIF _p.first_download_at IS NOT NULL THEN
    _kind := 'downloaded'; _started := _p.first_download_at; _deadline := _p.retention_deadline;
  ELSE
    _kind := 'active';
  END IF;

  _reason := CASE
    WHEN _p.permanently_deleted THEN 'already_removed'
    WHEN _kind = 'active' THEN 'not_deleted'
    WHEN _c.status IS NOT NULL AND _c.status <> 'CANCELLED' THEN 'purge_in_progress'
    WHEN _deadline IS NULL THEN 'needs_review'
    WHEN _deadline <= _now THEN 'recovery_expired'
    WHEN _kind = 'downloaded' AND (_p.access_expires_at > _now OR _p.access_restored_at IS NOT NULL) THEN 'access_open'
    ELSE NULL END;

  RETURN jsonb_build_object(
    'kind', _kind, 'eligible', _reason IS NULL, 'reason', _reason,
    'started_at', _started, 'deadline', _deadline,
    'status', _p.status, 'removed', _p.permanently_deleted, 'storage_routing', _p.storage_routing,
    'first_download_at', _p.first_download_at, 'access_expires_at', _p.access_expires_at,
    'retention_deadline', _p.retention_deadline, 'retention_days', _p.retention_days_applied,
    'access_restored_at', _p.access_restored_at, 'restored_at', _p.restored_at,
    'holds', _holds,
    'cleanup', CASE WHEN _c.status IS NULL THEN NULL ELSE jsonb_build_object(
      'status', _c.status, 'total', _c.objects_total, 'verified', _c.objects_verified, 'absent', _c.objects_absent,
      'protected', _c.objects_protected, 'unresolved', _c.objects_unresolved,
      'finalized_at', _c.record_finalized_at, 'last_error', _c.last_error) END);
END $function$;
REVOKE ALL ON FUNCTION public.pvg_recovery_state(uuid, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pvg_recovery_state(uuid, timestamptz) TO service_role;

CREATE OR REPLACE FUNCTION public.pvg_recovery_states(_projects uuid[])
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
  SELECT coalesce(jsonb_object_agg(id::text, public.pvg_recovery_state(id, now())), '{}'::jsonb)
  FROM (SELECT DISTINCT unnest(_projects) AS id) x WHERE id IS NOT NULL
$function$;
REVOKE ALL ON FUNCTION public.pvg_recovery_states(uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pvg_recovery_states(uuid[]) TO service_role;

-- The one restore. Same project, owner, files and routing; no generation, charge or message.
-- The retention anchor (first_download_at, retention_deadline) is never touched.
CREATE OR REPLACE FUNCTION public.admin_restore_pvg_project(_actor uuid, _project uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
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
           AND _p.status_before_delete NOT IN ('deleted_by_user','permanently_deleted','restored_by_admin') THEN _p.status_before_delete
      WHEN _p.status NOT IN ('deleted_by_user','permanently_deleted') THEN _p.status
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
REVOKE ALL ON FUNCTION public.admin_restore_pvg_project(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_restore_pvg_project(uuid, uuid) TO service_role;