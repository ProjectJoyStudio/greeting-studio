ALTER TABLE public.pvg_projects
  ADD COLUMN IF NOT EXISTS first_download_at timestamptz,
  ADD COLUMN IF NOT EXISTS access_expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS delivered_video_id uuid;
COMMENT ON COLUMN public.pvg_projects.first_download_at IS 'First successful server-authorized download initiation of the finished film (server-only).';
COMMENT ON COLUMN public.pvg_projects.access_expires_at IS 'Customer access end: exactly first_download_at + 7 days; never extended. Separate from physical retention.';

UPDATE public.pvg_projects p SET
  first_download_at = p.delivered_at,
  access_expires_at = p.delivered_at + interval '7 days',
  delivered_video_id = (SELECT v.id FROM public.pvg_videos v WHERE v.project_id = p.id AND v.delivered_at IS NOT NULL ORDER BY v.delivered_at DESC LIMIT 1)
WHERE p.delivered_at IS NOT NULL AND p.first_download_at IS NULL;

ALTER TABLE public.pvg_projects ADD CONSTRAINT pvg_access_window_exact
  CHECK ((first_download_at IS NULL AND access_expires_at IS NULL) OR access_expires_at = first_download_at + interval '7 days');

CREATE OR REPLACE FUNCTION public.guard_pvg_project_write()
 RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT public.is_client_write() THEN RETURN COALESCE(NEW, OLD); END IF;
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'protected_field' USING ERRCODE = '42501'; END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.generations_used := 0; NEW.generations_limit := 5; NEW.scene_packs := 0; NEW.credits_charged := 0;
    NEW.credit_history := '[]'::jsonb; NEW.permanently_deleted := false; NEW.restored_at := NULL;
    NEW.restored_by := NULL; NEW.delivered_at := NULL; NEW.status := 'draft'; NEW.scene_paid_attempts := 0; NEW.scene_paid_credits := 0;
    NEW.first_download_at := NULL; NEW.access_expires_at := NULL; NEW.delivered_video_id := NULL;
    RETURN NEW;
  END IF;
  IF (NEW.user_id, NEW.generations_used, NEW.generations_limit, NEW.scene_packs, NEW.credits_charged, NEW.credit_history,
      NEW.permanently_deleted, NEW.restored_at, NEW.restored_by, NEW.delivered_at, NEW.scene_paid_attempts, NEW.scene_paid_credits,
      NEW.first_download_at, NEW.access_expires_at, NEW.delivered_video_id)
     IS DISTINCT FROM
     (OLD.user_id, OLD.generations_used, OLD.generations_limit, OLD.scene_packs, OLD.credits_charged, OLD.credit_history,
      OLD.permanently_deleted, OLD.restored_at, OLD.restored_by, OLD.delivered_at, OLD.scene_paid_attempts, OLD.scene_paid_credits,
      OLD.first_download_at, OLD.access_expires_at, OLD.delivered_video_id)
     OR (NEW.status IS DISTINCT FROM OLD.status AND NEW.status NOT IN ('draft','scene_selected','deleted_by_user')) THEN
    RAISE EXCEPTION 'protected_field' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION public.pvg_begin_download(_user_id uuid, _project_id uuid, _video_id uuid, _now timestamptz DEFAULT now())
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE _p public.pvg_projects%ROWTYPE; _v public.pvg_videos%ROWTYPE;
BEGIN
  SELECT * INTO _p FROM public.pvg_projects WHERE id = _project_id AND user_id = _user_id FOR UPDATE;
  IF NOT FOUND OR _p.deleted_at IS NOT NULL OR coalesce(_p.permanently_deleted,false) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;
  IF _p.first_download_at IS NOT NULL THEN
    IF _p.delivered_video_id IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
    IF _now >= _p.access_expires_at THEN
      RETURN jsonb_build_object('ok', false, 'error', 'expired', 'access_expires_at', _p.access_expires_at);
    END IF;
    RETURN jsonb_build_object('ok', true, 'started', false, 'video_id', _p.delivered_video_id,
      'first_download_at', _p.first_download_at, 'access_expires_at', _p.access_expires_at);
  END IF;
  SELECT * INTO _v FROM public.pvg_videos WHERE id = _video_id AND project_id = _project_id AND user_id = _user_id AND status = 'ready';
  IF NOT FOUND OR _v.storage_path IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
  UPDATE public.pvg_projects SET first_download_at = _now, access_expires_at = _now + interval '7 days',
    delivered_video_id = _v.id, delivered_at = coalesce(delivered_at, _now), status = 'completed'
  WHERE id = _p.id;
  UPDATE public.pvg_videos SET delivered_at = coalesce(delivered_at, _now) WHERE id = _v.id;
  RETURN jsonb_build_object('ok', true, 'started', true, 'video_id', _v.id,
    'first_download_at', _now, 'access_expires_at', _now + interval '7 days');
END $function$;
REVOKE ALL ON FUNCTION public.pvg_begin_download(uuid,uuid,uuid,timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pvg_begin_download(uuid,uuid,uuid,timestamptz) TO service_role;

CREATE OR REPLACE FUNCTION public.admin_save_product_retention(_product text, _values jsonb)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE k text; v jsonb; n numeric; before_value jsonb; hi integer;
BEGIN
  IF NOT public.is_admin(auth.uid()) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
  IF _product NOT IN ('create_card','live_card','pvg') OR jsonb_typeof(_values)<>'object' OR _values='{}'::jsonb THEN RAISE EXCEPTION 'invalid'; END IF;
  SELECT jsonb_object_agg(key,value) INTO before_value FROM public.product_retention_settings WHERE product=_product;
  FOR k,v IN SELECT * FROM jsonb_each(_values) LOOP
    IF k NOT IN ('drafts_days','temporary_days','delivered_days','delivery_safety_hours') THEN RAISE EXCEPTION 'invalid'; END IF;
    IF jsonb_typeof(v)='null' THEN
      UPDATE public.product_retention_settings SET value=NULL,updated_by=auth.uid(),updated_at=now() WHERE product=_product AND key=k;
      CONTINUE;
    END IF;
    IF jsonb_typeof(v)<>'number' THEN RAISE EXCEPTION 'invalid'; END IF;
    n := (v::text)::numeric;
    hi := 3650;
    IF k = 'delivery_safety_hours' THEN hi := 720; END IF;
    IF trunc(n)<>n OR n<1 OR n>hi THEN RAISE EXCEPTION 'invalid'; END IF;
    IF _product = 'pvg' AND k = 'delivered_days' AND n < 7 THEN RAISE EXCEPTION 'pvg_delivered_below_access'; END IF;
    UPDATE public.product_retention_settings SET value=n::integer,updated_by=auth.uid(),updated_at=now() WHERE product=_product AND key=k;
  END LOOP;
  INSERT INTO public.admin_audit_log(actor_user_id,action,entity_type,entity_id,previous_data,new_data)
  VALUES(auth.uid(),'product.retention_updated','product_retention_settings',_product,before_value,_values);
END $function$;
REVOKE ALL ON FUNCTION public.admin_save_product_retention(text,jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_save_product_retention(text,jsonb) TO authenticated, service_role;