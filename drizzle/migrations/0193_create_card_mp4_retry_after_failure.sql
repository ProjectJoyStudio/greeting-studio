ALTER TABLE public.create_card_mp4_jobs ADD COLUMN IF NOT EXISTS retry_count integer NOT NULL DEFAULT 0;
ALTER TABLE public.create_card_mp4_jobs ADD COLUMN IF NOT EXISTS failure_history jsonb NOT NULL DEFAULT '[]'::jsonb;
COMMENT ON COLUMN public.create_card_mp4_jobs.retry_count IS 'Customer-requested new attempts after a provider-confirmed failure (at most 2).';
COMMENT ON COLUMN public.create_card_mp4_jobs.failure_history IS 'Earlier confirmed failures of this order''s MP4: provider job, error, times and cost.';

CREATE OR REPLACE FUNCTION public.prepare_create_card_mp4(_user_id uuid,_order_id uuid,_card_id uuid) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$ DECLARE s public.user_card_attempt_sessions%ROWTYPE; c public.user_greeting_cards%ROWTYPE; sel public.create_card_music_selections%ROWTYPE; m public.music_generation_operations%ROWTYPE; t public.music_tracks%ROWTYPE; j public.create_card_mp4_jobs%ROWTYPE; jid uuid:=gen_random_uuid(); snapshot jsonb; retry boolean:=false; BEGIN
SELECT * INTO s FROM public.user_card_attempt_sessions WHERE id=_order_id AND user_id=_user_id FOR UPDATE;
IF NOT FOUND OR s.closed_at IS NOT NULL OR s.delivery_snapshot IS NOT NULL THEN RAISE EXCEPTION 'order_not_open'; END IF;
IF NOT EXISTS(SELECT 1 FROM public.music_runtime_state WHERE id AND customer_enabled AND mp4_enabled) THEN RAISE EXCEPTION 'music_delivery_not_activated'; END IF;
SELECT * INTO j FROM public.create_card_mp4_jobs WHERE order_id=_order_id FOR UPDATE;
IF FOUND THEN
 -- Only a provider-confirmed failure may be prepared again; every other state stays fixed.
 IF j.status<>'failed' THEN IF j.card_id IS DISTINCT FROM _card_id THEN RAISE EXCEPTION 'final_delivery_locked'; END IF; RETURN j.id; END IF;
 IF j.lease_until IS NOT NULL AND j.lease_until>now() THEN RETURN j.id; END IF;
 IF j.retry_count>=2 THEN RAISE EXCEPTION 'card_mp4_retry_limit'; END IF;
 retry:=true;
END IF;
SELECT * INTO c FROM public.user_greeting_cards WHERE id=_card_id AND user_id=_user_id AND attempt_session_key=s.session_key AND deleted_at IS NULL AND permanently_deleted_at IS NULL;
IF NOT FOUND OR c.delivered_at IS NOT NULL OR c.final_storage_path IS NULL THEN RAISE EXCEPTION 'final_card_image_required'; END IF;
SELECT * INTO sel FROM public.create_card_music_selections WHERE order_id=_order_id AND owner_user_id=_user_id;
IF NOT FOUND OR sel.mode='none' THEN RAISE EXCEPTION 'music_selection_required'; END IF;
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