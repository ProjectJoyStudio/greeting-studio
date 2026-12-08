CREATE OR REPLACE FUNCTION public.admin_save_live_retention(_actor uuid,_kind text,_hours integer,_confirm boolean DEFAULT false) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE k text;old_hours integer;was_enabled boolean;affected integer;expired integer;applies boolean;
BEGIN
IF NOT (public.has_role(_actor,'admin') OR public.has_role(_actor,'super_admin')) THEN RAISE EXCEPTION 'forbidden';END IF;
IF _kind NOT IN ('completed','deleted') OR _hours NOT BETWEEN 1 AND 876000 THEN RAISE EXCEPTION 'invalid_duration';END IF;
k:='live_card_'||_kind||'_retention';
SELECT coalesce((value->>'hours')::integer,720),coalesce((value->>'enabled')::boolean,false) INTO old_hours,was_enabled FROM public.app_settings WHERE key=k FOR UPDATE;
IF NOT FOUND THEN RAISE EXCEPTION 'setting_missing';END IF;
-- The recycle-bin period is always in force; the after-delivery period only while automatic expiry is on.
applies:=(_kind='deleted' OR was_enabled);
SELECT count(*),count(*) FILTER(WHERE (CASE WHEN _kind='completed' THEN first_delivered_at ELSE coalesce(deleted_at,recovery_started_at) END)+_hours*interval '1 hour'<=now()) INTO affected,expired FROM public.live_card_attempt_sessions WHERE lifecycle_version=1 AND purge_started_at IS NULL AND permanently_deleted_at IS NULL AND (CASE WHEN _kind='completed' THEN first_delivered_at ELSE coalesce(deleted_at,recovery_started_at) END) IS NOT NULL;
IF applies AND _hours<old_hours AND NOT _confirm THEN RETURN jsonb_build_object('ok',false,'needsConfirm',true,'affected',affected,'wouldExpire',expired);END IF;
UPDATE public.app_settings SET value=CASE WHEN _kind='completed' THEN jsonb_build_object('hours',_hours,'enabled',was_enabled) ELSE jsonb_build_object('hours',_hours) END,updated_by=_actor,updated_at=now() WHERE key=k;
IF _kind='completed' AND was_enabled THEN
  UPDATE public.live_card_attempt_sessions SET retention_deadline=first_delivered_at+_hours*interval '1 hour' WHERE lifecycle_version=1 AND first_delivered_at IS NOT NULL AND purge_started_at IS NULL AND permanently_deleted_at IS NULL;
ELSIF _kind='deleted' THEN
  UPDATE public.live_card_attempt_sessions SET recovery_deadline=coalesce(deleted_at,recovery_started_at)+_hours*interval '1 hour',recovery_hold_until=CASE WHEN recovery_hold_until IS NOT NULL THEN coalesce(deleted_at,recovery_started_at)+_hours*interval '1 hour' ELSE NULL END WHERE lifecycle_version=1 AND coalesce(deleted_at,recovery_started_at) IS NOT NULL AND purge_started_at IS NULL AND permanently_deleted_at IS NULL;
END IF;
INSERT INTO public.admin_audit_log(actor_user_id,action,entity_type,entity_id,old_data,new_data) VALUES(_actor,'live_card.retention_settings','app_setting',k,jsonb_build_object('hours',old_hours,'enabled',applies),jsonb_build_object('hours',_hours,'enabled',applies,'deadlines_recalculated',applies,'affected',CASE WHEN applies THEN affected ELSE 0 END,'would_expire',CASE WHEN applies THEN expired ELSE 0 END,'policy','all_managed_orders_from_original_events'));
RETURN jsonb_build_object('ok',true,'recalculated',applies,'affected',CASE WHEN applies THEN affected ELSE 0 END,'wouldExpire',CASE WHEN applies THEN expired ELSE 0 END);
END $$;
REVOKE ALL ON FUNCTION public.admin_save_live_retention(uuid,text,integer,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.admin_save_live_retention(uuid,text,integer,boolean) TO service_role;

CREATE FUNCTION public.admin_set_live_expiry(_actor uuid,_enabled boolean,_confirm boolean DEFAULT false) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE k text:='live_card_completed_retention';hrs integer;was_enabled boolean;affected integer;expired integer;
BEGIN
IF NOT (public.has_role(_actor,'admin') OR public.has_role(_actor,'super_admin')) THEN RAISE EXCEPTION 'forbidden';END IF;
IF _enabled IS NULL THEN RAISE EXCEPTION 'invalid_state';END IF;
SELECT coalesce((value->>'hours')::integer,720),coalesce((value->>'enabled')::boolean,false) INTO hrs,was_enabled FROM public.app_settings WHERE key=k FOR UPDATE;
IF NOT FOUND THEN RAISE EXCEPTION 'setting_missing';END IF;
SELECT count(*),count(*) FILTER(WHERE first_delivered_at+hrs*interval '1 hour'<=now()) INTO affected,expired FROM public.live_card_attempt_sessions WHERE lifecycle_version=1 AND first_delivered_at IS NOT NULL AND purge_started_at IS NULL AND permanently_deleted_at IS NULL;
IF was_enabled=_enabled THEN RETURN jsonb_build_object('ok',true,'changed',false,'enabled',was_enabled,'hours',hrs,'affected',0,'wouldExpire',0);END IF;
-- Switching automatic expiry on is never silent: it always needs an explicit confirmation.
IF _enabled AND NOT _confirm THEN RETURN jsonb_build_object('ok',false,'needsConfirm',true,'hours',hrs,'affected',affected,'wouldExpire',expired);END IF;
UPDATE public.app_settings SET value=jsonb_build_object('hours',hrs,'enabled',_enabled),updated_by=_actor,updated_at=now() WHERE key=k;
-- Deadlines always come from the original first delivery; first_delivered_at itself is never touched.
UPDATE public.live_card_attempt_sessions SET retention_deadline=CASE WHEN _enabled THEN first_delivered_at+hrs*interval '1 hour' ELSE NULL END WHERE lifecycle_version=1 AND first_delivered_at IS NOT NULL AND purge_started_at IS NULL AND permanently_deleted_at IS NULL;
INSERT INTO public.admin_audit_log(actor_user_id,action,entity_type,entity_id,old_data,new_data) VALUES(_actor,'live_card.retention_expiry','app_setting',k,jsonb_build_object('hours',hrs,'enabled',was_enabled),jsonb_build_object('hours',hrs,'enabled',_enabled,'affected',affected,'would_expire',CASE WHEN _enabled THEN expired ELSE 0 END,'policy','all_managed_orders_from_original_events'));
RETURN jsonb_build_object('ok',true,'changed',true,'enabled',_enabled,'hours',hrs,'affected',affected,'wouldExpire',CASE WHEN _enabled THEN expired ELSE 0 END);
END $$;
REVOKE ALL ON FUNCTION public.admin_set_live_expiry(uuid,boolean,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.admin_set_live_expiry(uuid,boolean,boolean) TO service_role;