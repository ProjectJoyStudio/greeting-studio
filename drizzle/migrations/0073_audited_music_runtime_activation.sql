CREATE OR REPLACE FUNCTION public.admin_set_music_runtime_flag(_actor uuid,_flag text,_enabled boolean,_expected_updated_at timestamptz) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE before_row public.music_runtime_state%ROWTYPE; selected_key text;
BEGIN
IF NOT public.has_role(_actor,'super_admin') THEN RAISE EXCEPTION 'forbidden'; END IF;
IF _flag NOT IN ('generation_enabled','customer_enabled','dispatch_enabled') OR _flag IS NULL OR _enabled IS NULL THEN RAISE EXCEPTION 'invalid_music_runtime_flag'; END IF;
SELECT * INTO before_row FROM public.music_runtime_state WHERE id FOR UPDATE;
IF NOT FOUND THEN RAISE EXCEPTION 'music_settings_unavailable'; END IF;
IF before_row.updated_at IS DISTINCT FROM _expected_updated_at THEN RAISE EXCEPTION 'music_configuration_changed'; END IF;
IF _enabled THEN
 IF NOT EXISTS(SELECT 1 FROM public.music_queue_signal WHERE id AND last_callback_at BETWEEN now()-make_interval(secs=>COALESCE(schedule_interval_seconds,120)*3) AND now()+interval '30 seconds') THEN RAISE EXCEPTION 'music_background_unavailable'; END IF;
 SELECT value->'functions'->'shared_music.composition'->>'primary' INTO selected_key FROM public.app_settings WHERE key='generator_control';
 IF _flag IN ('generation_enabled','customer_enabled') AND (selected_key IS NULL OR NOT EXISTS(SELECT 1 FROM public.app_settings WHERE key='generator_control' AND (value->'generators'->selected_key->>'enabled')::boolean IS TRUE)) THEN RAISE EXCEPTION 'music_no_eligible_generator'; END IF;
 IF _flag='generation_enabled' AND NOT before_row.dispatch_enabled THEN RAISE EXCEPTION 'music_dispatch_not_activated'; END IF;
 IF _flag='customer_enabled' THEN
  IF NOT (before_row.generation_enabled AND before_row.dispatch_enabled AND before_row.mp4_enabled) THEN RAISE EXCEPTION 'music_processing_not_activated'; END IF;
  IF NOT EXISTS(SELECT 1 FROM (VALUES ('instrumental'),('vocal')) AS kinds(kind) WHERE EXISTS(SELECT 1 FROM public.tariff_settings WHERE product='create_card' AND key='music_'||kind||'_enabled' AND credits=1) AND EXISTS(SELECT 1 FROM public.tariff_settings WHERE product='create_card' AND key='music_'||kind||'_credits' AND credits>=0) AND EXISTS(SELECT 1 FROM public.tariff_settings WHERE product='create_card' AND key='music_'||kind||'_repeat_credits' AND credits>=0) AND EXISTS(SELECT 1 FROM public.tariff_settings WHERE product='create_card' AND key='music_'||kind||'_max_seconds' AND credits>0)) THEN RAISE EXCEPTION 'music_tariffs_not_configured'; END IF;
 END IF;
END IF;
UPDATE public.music_runtime_state SET generation_enabled=CASE WHEN _flag='generation_enabled' THEN _enabled ELSE generation_enabled END,customer_enabled=CASE WHEN _flag='customer_enabled' THEN _enabled ELSE customer_enabled END,dispatch_enabled=CASE WHEN _flag='dispatch_enabled' THEN _enabled ELSE dispatch_enabled END,updated_at=clock_timestamp() WHERE id;
INSERT INTO public.admin_audit_log(actor_user_id,action,entity_type,entity_id,previous_data,new_data) VALUES(_actor,'music.runtime_flag_set','music_runtime_state','global',jsonb_build_object(_flag,to_jsonb(before_row)->_flag),jsonb_build_object(_flag,_enabled));
END $$;
REVOKE ALL ON FUNCTION public.admin_set_music_runtime_flag(uuid,text,boolean,timestamptz) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.admin_set_music_runtime_flag(uuid,text,boolean,timestamptz) TO service_role;
COMMENT ON FUNCTION public.admin_set_music_runtime_flag(uuid,text,boolean,timestamptz) IS 'Service-only; server verifies signed-in Super Admin, secrets and readiness before calling. Existing runtime flags stay off until explicit owner activation.';
CREATE OR REPLACE FUNCTION public.admin_set_card_mp4_submissions(_enabled boolean) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$ DECLARE before_value boolean; BEGIN
IF NOT (public.has_role(auth.uid(),'admin') OR public.has_role(auth.uid(),'super_admin')) THEN RAISE EXCEPTION 'forbidden'; END IF;
SELECT mp4_enabled INTO before_value FROM public.music_runtime_state WHERE id FOR UPDATE;
UPDATE public.music_runtime_state SET mp4_enabled=_enabled,updated_at=clock_timestamp() WHERE id;
INSERT INTO public.admin_audit_log(actor_user_id,action,entity_type,entity_id,previous_data,new_data) VALUES(auth.uid(),'music.mp4_submissions_set','music_runtime_state','global',jsonb_build_object('mp4_enabled',before_value),jsonb_build_object('mp4_enabled',_enabled)); END $$;
REVOKE ALL ON FUNCTION public.admin_set_card_mp4_submissions(boolean) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.admin_set_card_mp4_submissions(boolean) TO authenticated,service_role;