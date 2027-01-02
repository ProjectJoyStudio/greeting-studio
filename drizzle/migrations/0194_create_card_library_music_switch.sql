ALTER TABLE public.music_runtime_state ADD COLUMN IF NOT EXISTS library_enabled boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.music_runtime_state.library_enabled IS 'Create Card: customers may attach free library music. Independent of paid generation (generation_enabled/customer_enabled); needs dispatch_enabled and mp4_enabled. Off until a Super Admin enables it.';

CREATE OR REPLACE FUNCTION public.admin_set_music_runtime_flag(_actor uuid,_flag text,_enabled boolean,_expected_updated_at timestamptz) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE before_row public.music_runtime_state%ROWTYPE; selected_key text;
BEGIN
IF NOT public.has_role(_actor,'super_admin') THEN RAISE EXCEPTION 'forbidden'; END IF;
IF _flag NOT IN ('generation_enabled','customer_enabled','dispatch_enabled','library_enabled') OR _flag IS NULL OR _enabled IS NULL THEN RAISE EXCEPTION 'invalid_music_runtime_flag'; END IF;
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
 -- Library music needs only background processing and the card video step, never a generator.
 IF _flag='library_enabled' THEN
  IF NOT before_row.dispatch_enabled THEN RAISE EXCEPTION 'music_dispatch_not_activated'; END IF;
  IF NOT before_row.mp4_enabled THEN RAISE EXCEPTION 'card_mp4_disabled'; END IF;
 END IF;
END IF;
UPDATE public.music_runtime_state SET generation_enabled=CASE WHEN _flag='generation_enabled' THEN _enabled ELSE generation_enabled END,customer_enabled=CASE WHEN _flag='customer_enabled' THEN _enabled ELSE customer_enabled END,dispatch_enabled=CASE WHEN _flag='dispatch_enabled' THEN _enabled ELSE dispatch_enabled END,library_enabled=CASE WHEN _flag='library_enabled' THEN _enabled ELSE library_enabled END,updated_at=clock_timestamp() WHERE id;
INSERT INTO public.admin_audit_log(actor_user_id,action,entity_type,entity_id,previous_data,new_data) VALUES(_actor,'music.runtime_flag_set','music_runtime_state','global',jsonb_build_object(_flag,to_jsonb(before_row)->_flag),jsonb_build_object(_flag,_enabled));
END $$;
REVOKE ALL ON FUNCTION public.admin_set_music_runtime_flag(uuid,text,boolean,timestamptz) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.admin_set_music_runtime_flag(uuid,text,boolean,timestamptz) TO service_role;

CREATE OR REPLACE FUNCTION public.select_create_card_music(_user_id uuid,_order_id uuid,_mode text,_track_id uuid,_generation_id uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$ DECLARE s public.user_card_attempt_sessions%ROWTYPE; BEGIN
SELECT * INTO s FROM public.user_card_attempt_sessions WHERE id=_order_id AND user_id=_user_id FOR UPDATE; IF NOT FOUND OR s.closed_at IS NOT NULL THEN RAISE EXCEPTION 'order_not_open'; END IF;
IF _mode IS NULL OR _mode NOT IN ('none','library','generated') THEN RAISE EXCEPTION 'music_selection_required'; END IF;
IF _mode='library' AND NOT EXISTS(SELECT 1 FROM public.music_runtime_state WHERE id AND mp4_enabled AND library_enabled) THEN RAISE EXCEPTION 'music_library_not_activated'; END IF;
IF _mode='generated' AND NOT EXISTS(SELECT 1 FROM public.music_runtime_state WHERE id AND mp4_enabled AND customer_enabled) THEN RAISE EXCEPTION 'music_delivery_not_activated'; END IF;
IF EXISTS(SELECT 1 FROM public.create_card_mp4_jobs WHERE order_id=_order_id AND status NOT IN ('failed')) THEN RAISE EXCEPTION 'final_delivery_locked'; END IF;
IF _mode='library' AND NOT EXISTS(SELECT 1 FROM public.music_tracks WHERE id=_track_id AND is_active) THEN RAISE EXCEPTION 'music_track_unavailable'; END IF;
IF _mode='generated' AND NOT EXISTS(SELECT 1 FROM public.music_generation_operations WHERE id=_generation_id AND owner_user_id=_user_id AND order_id=_order_id AND origin='customer' AND status='succeeded' AND storage_path IS NOT NULL) THEN RAISE EXCEPTION 'music_generation_unavailable'; END IF;
INSERT INTO public.create_card_music_selections(order_id,owner_user_id,mode,library_track_id,generation_id) VALUES(_order_id,_user_id,_mode,_track_id,_generation_id) ON CONFLICT(order_id) DO UPDATE SET mode=excluded.mode,library_track_id=excluded.library_track_id,generation_id=excluded.generation_id,updated_at=now(); END $$;
REVOKE ALL ON FUNCTION public.select_create_card_music(uuid,uuid,text,uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.select_create_card_music(uuid,uuid,text,uuid,uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.prepare_create_card_mp4(_user_id uuid,_order_id uuid,_card_id uuid) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$ DECLARE s public.user_card_attempt_sessions%ROWTYPE; c public.user_greeting_cards%ROWTYPE; sel public.create_card_music_selections%ROWTYPE; m public.music_generation_operations%ROWTYPE; t public.music_tracks%ROWTYPE; j public.create_card_mp4_jobs%ROWTYPE; rt public.music_runtime_state%ROWTYPE; jid uuid:=gen_random_uuid(); snapshot jsonb; retry boolean:=false; has_sel boolean; BEGIN
SELECT * INTO s FROM public.user_card_attempt_sessions WHERE id=_order_id AND user_id=_user_id FOR UPDATE;
IF NOT FOUND OR s.closed_at IS NOT NULL OR s.delivery_snapshot IS NOT NULL THEN RAISE EXCEPTION 'order_not_open'; END IF;
SELECT * INTO rt FROM public.music_runtime_state WHERE id;
SELECT * INTO sel FROM public.create_card_music_selections WHERE order_id=_order_id AND owner_user_id=_user_id;
has_sel:=FOUND;
SELECT * INTO j FROM public.create_card_mp4_jobs WHERE order_id=_order_id FOR UPDATE;
-- A video file that was already accepted keeps its record whatever the switches say now.
IF FOUND AND j.status<>'failed' AND has_sel AND sel.mode='library' THEN
 IF j.card_id IS DISTINCT FROM _card_id THEN RAISE EXCEPTION 'final_delivery_locked'; END IF; RETURN j.id;
END IF;
-- Library music and paid compositions are switched on separately; both need the card video step.
IF has_sel AND sel.mode='library' THEN
 IF NOT COALESCE(rt.mp4_enabled AND rt.library_enabled,false) THEN RAISE EXCEPTION 'music_library_not_activated'; END IF;
ELSIF NOT COALESCE(rt.mp4_enabled AND rt.customer_enabled,false) THEN RAISE EXCEPTION 'music_delivery_not_activated'; END IF;
IF j.id IS NOT NULL THEN
 -- Only a provider-confirmed failure may be prepared again; every other state stays fixed.
 IF j.status<>'failed' THEN IF j.card_id IS DISTINCT FROM _card_id THEN RAISE EXCEPTION 'final_delivery_locked'; END IF; RETURN j.id; END IF;
 IF j.lease_until IS NOT NULL AND j.lease_until>now() THEN RETURN j.id; END IF;
 IF j.retry_count>=2 THEN RAISE EXCEPTION 'card_mp4_retry_limit'; END IF;
 retry:=true;
END IF;
SELECT * INTO c FROM public.user_greeting_cards WHERE id=_card_id AND user_id=_user_id AND attempt_session_key=s.session_key AND deleted_at IS NULL AND permanently_deleted_at IS NULL;
IF NOT FOUND OR c.delivered_at IS NOT NULL OR c.final_storage_path IS NULL THEN RAISE EXCEPTION 'final_card_image_required'; END IF;
IF NOT has_sel OR sel.mode='none' THEN RAISE EXCEPTION 'music_selection_required'; END IF;
snapshot:=jsonb_build_object('imageBucket',c.final_storage_bucket,'imagePath',c.final_storage_path,'generationId',sel.generation_id,'libraryTrackId',sel.library_track_id);
IF sel.mode='generated' THEN
 SELECT * INTO m FROM public.music_generation_operations WHERE id=sel.generation_id AND order_id=_order_id AND owner_user_id=_user_id AND origin='customer' AND status='succeeded';
 IF NOT FOUND OR m.storage_path IS NULL THEN RAISE EXCEPTION 'music_audio_unavailable'; END IF;
 snapshot:=snapshot||jsonb_build_object('audioBucket',m.storage_bucket,'audioPath',m.storage_path,'audioDuration',m.duration_seconds);
ELSE
 SELECT * INTO t FROM public.music_tracks WHERE id=sel.library_track_id AND is_active;
 IF NOT FOUND THEN RAISE EXCEPTION 'music_track_unavailable'; END IF;
 snapshot:=snapshot||jsonb_build_object('audioBucket',t.storage_bucket,'audioPath',t.storage_path,'audioDuration',t.duration_seconds);
END IF;
IF retry THEN
 UPDATE public.create_card_mp4_jobs SET
  failure_history=failure_history||jsonb_build_array(jsonb_build_object('providerJobId',j.provider_job_id,'error',j.error_code,'submittedAt',j.submitted_at,'completedAt',j.completed_at,'executionMs',j.provider_execution_ms,'delayMs',j.provider_delay_ms,'costUsd',j.cost_usd,'cardId',j.card_id,'input',j.input_snapshot)),
  retry_count=retry_count+1,card_id=_card_id,input_snapshot=snapshot,status='queued',provider_job_id=NULL,error_code=NULL,output_receipt=NULL,size_bytes=NULL,sha256=NULL,duration_seconds=NULL,submitted_at=NULL,completed_at=NULL,provider_execution_ms=NULL,provider_delay_ms=NULL,cost_usd=NULL,lease_token=NULL,lease_until=NULL,next_attempt_at=now(),updated_at=now()
 WHERE id=j.id;
 RETURN j.id;
END IF;
INSERT INTO public.create_card_mp4_jobs(id,order_id,owner_user_id,card_id,input_snapshot,output_key) VALUES(jid,_order_id,_user_id,_card_id,snapshot,'users/'||_user_id::text||'/standard-card/'||_order_id::text||'/completed/mp4-'||jid::text||'.mp4');
RETURN jid; END $$;
REVOKE ALL ON FUNCTION public.prepare_create_card_mp4(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.prepare_create_card_mp4(uuid,uuid,uuid) TO service_role;