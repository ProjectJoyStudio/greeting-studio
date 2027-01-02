-- Order 72.4: Super Admin recovery of Create Card video files and refund of an undeliverable paid composition.
ALTER TABLE public.create_card_mp4_jobs
  ADD COLUMN IF NOT EXISTS recheck_at timestamptz,
  ADD COLUMN IF NOT EXISTS extra_retries integer NOT NULL DEFAULT 0;
ALTER TABLE public.create_card_mp4_jobs ADD CONSTRAINT create_card_mp4_jobs_extra_retries_check CHECK (extra_retries BETWEEN 0 AND 50);
COMMENT ON COLUMN public.create_card_mp4_jobs.recheck_at IS 'When a Super Admin last asked to re-read the provider outcome of a job under review; restarts the reconciliation window only.';
COMMENT ON COLUMN public.create_card_mp4_jobs.extra_retries IS 'Additional preparations granted by a Super Admin beyond the two automatic ones.';

-- A refunded composition can no longer be attached or turned into a video file.
CREATE OR REPLACE FUNCTION public.select_create_card_music(_user_id uuid,_order_id uuid,_mode text,_track_id uuid,_generation_id uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$ DECLARE s public.user_card_attempt_sessions%ROWTYPE; BEGIN
SELECT * INTO s FROM public.user_card_attempt_sessions WHERE id=_order_id AND user_id=_user_id FOR UPDATE; IF NOT FOUND OR s.closed_at IS NOT NULL THEN RAISE EXCEPTION 'order_not_open'; END IF;
IF _mode IS NULL OR _mode NOT IN ('none','library','generated') THEN RAISE EXCEPTION 'music_selection_required'; END IF;
IF _mode='library' AND NOT EXISTS(SELECT 1 FROM public.music_runtime_state WHERE id AND mp4_enabled AND library_enabled) THEN RAISE EXCEPTION 'music_library_not_activated'; END IF;
IF _mode='generated' AND NOT EXISTS(SELECT 1 FROM public.music_runtime_state WHERE id AND mp4_enabled AND customer_enabled) THEN RAISE EXCEPTION 'music_delivery_not_activated'; END IF;
IF EXISTS(SELECT 1 FROM public.create_card_mp4_jobs WHERE order_id=_order_id AND status NOT IN ('failed')) THEN RAISE EXCEPTION 'final_delivery_locked'; END IF;
IF _mode='library' AND NOT EXISTS(SELECT 1 FROM public.music_tracks WHERE id=_track_id AND is_active) THEN RAISE EXCEPTION 'music_track_unavailable'; END IF;
IF _mode='generated' AND NOT EXISTS(SELECT 1 FROM public.music_generation_operations WHERE id=_generation_id AND owner_user_id=_user_id AND order_id=_order_id AND origin='customer' AND status='succeeded' AND storage_path IS NOT NULL AND refund_txn_id IS NULL) THEN RAISE EXCEPTION 'music_generation_unavailable'; END IF;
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
 IF j.retry_count>=2+j.extra_retries THEN RAISE EXCEPTION 'card_mp4_retry_limit'; END IF;
 retry:=true;
END IF;
SELECT * INTO c FROM public.user_greeting_cards WHERE id=_card_id AND user_id=_user_id AND attempt_session_key=s.session_key AND deleted_at IS NULL AND permanently_deleted_at IS NULL;
IF NOT FOUND OR c.delivered_at IS NOT NULL OR c.final_storage_path IS NULL THEN RAISE EXCEPTION 'final_card_image_required'; END IF;
IF NOT has_sel OR sel.mode='none' THEN RAISE EXCEPTION 'music_selection_required'; END IF;
snapshot:=jsonb_build_object('imageBucket',c.final_storage_bucket,'imagePath',c.final_storage_path,'generationId',sel.generation_id,'libraryTrackId',sel.library_track_id);
IF sel.mode='generated' THEN
 SELECT * INTO m FROM public.music_generation_operations WHERE id=sel.generation_id AND order_id=_order_id AND owner_user_id=_user_id AND origin='customer' AND status='succeeded' AND refund_txn_id IS NULL;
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

-- Recovery actions. Nothing here submits work: "recheck" lets the existing processor re-read the
-- provider outcome of a job whose provider identity is known; "confirm_failed" records the
-- administrator's confirmation only once the upload address given to the provider has expired
-- (2 hours), so an earlier run can no longer write the file; "prepare_again" goes through the
-- existing prepare_create_card_mp4 with all of its checks and is possible only after a definite failure.
CREATE OR REPLACE FUNCTION public.admin_recover_create_card_mp4(_actor uuid,_job_id uuid,_action text,_reason text) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE j public.create_card_mp4_jobs%ROWTYPE; before_row public.create_card_mp4_jobs%ROWTYPE; oid uuid; why text:=btrim(COALESCE(_reason,''));
BEGIN
IF _actor IS NULL OR NOT public.has_role(_actor,'super_admin') THEN RAISE EXCEPTION 'forbidden'; END IF;
IF _action IS NULL OR _action NOT IN ('recheck','confirm_failed','prepare_again') THEN RAISE EXCEPTION 'invalid_recovery_action'; END IF;
IF length(why)<10 OR length(why)>500 THEN RAISE EXCEPTION 'recovery_reason_required'; END IF;
SELECT order_id INTO oid FROM public.create_card_mp4_jobs WHERE id=_job_id;
IF NOT FOUND THEN RAISE EXCEPTION 'card_mp4_job_unavailable'; END IF;
-- Same lock order as the customer path: order first, then its video file.
PERFORM 1 FROM public.user_card_attempt_sessions WHERE id=oid FOR UPDATE;
SELECT * INTO j FROM public.create_card_mp4_jobs WHERE id=_job_id FOR UPDATE;
before_row:=j;
IF j.lease_until IS NOT NULL AND j.lease_until>now() THEN RAISE EXCEPTION 'card_mp4_busy'; END IF;
IF j.files_deleted_at IS NOT NULL THEN RAISE EXCEPTION 'card_mp4_job_unavailable'; END IF;
IF _action='recheck' THEN
 IF j.status<>'needs_review' OR j.provider_job_id IS NULL THEN RAISE EXCEPTION 'card_mp4_recheck_unavailable'; END IF;
 UPDATE public.create_card_mp4_jobs SET status=CASE WHEN output_receipt IS NOT NULL THEN 'verifying' ELSE 'processing' END,error_code=NULL,recheck_at=now(),next_attempt_at=now(),updated_at=now() WHERE id=j.id RETURNING * INTO j;
ELSIF _action='confirm_failed' THEN
 IF j.status<>'needs_review' THEN RAISE EXCEPTION 'card_mp4_outcome_not_final'; END IF;
 IF j.provider_job_id IS NOT NULL AND j.recheck_at IS NULL THEN RAISE EXCEPTION 'card_mp4_recheck_first'; END IF;
 IF COALESCE(j.submitted_at,j.updated_at)>now()-interval '2 hours' OR j.updated_at>now()-interval '10 minutes' THEN RAISE EXCEPTION 'card_mp4_wait_before_confirming'; END IF;
 UPDATE public.create_card_mp4_jobs SET status='failed',completed_at=COALESCE(completed_at,now()),updated_at=now() WHERE id=j.id RETURNING * INTO j;
ELSE
 IF j.status<>'failed' THEN RAISE EXCEPTION 'card_mp4_outcome_not_final'; END IF;
 IF j.retry_count>=2+j.extra_retries THEN UPDATE public.create_card_mp4_jobs SET extra_retries=extra_retries+1 WHERE id=j.id; END IF;
 PERFORM public.prepare_create_card_mp4(j.owner_user_id,j.order_id,j.card_id);
 SELECT * INTO j FROM public.create_card_mp4_jobs WHERE id=_job_id;
 IF j.status<>'queued' THEN RAISE EXCEPTION 'card_mp4_prepare_failed'; END IF;
END IF;
INSERT INTO public.admin_audit_log(actor_user_id,action,entity_type,entity_id,previous_data,new_data)
VALUES(_actor,'music.card_mp4_recovery','create_card_mp4_job',j.id::text,
 jsonb_build_object('status',before_row.status,'error_code',before_row.error_code,'retry_count',before_row.retry_count,'provider_job_id',before_row.provider_job_id),
 jsonb_build_object('recovery_action',_action,'reason',why,'status',j.status,'retry_count',j.retry_count,'order_id',j.order_id,'customer_id',j.owner_user_id));
RETURN j.status;
END $$;
REVOKE ALL ON FUNCTION public.admin_recover_create_card_mp4(uuid,uuid,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.admin_recover_create_card_mp4(uuid,uuid,text,text) TO service_role;

-- Refund of the composition recorded in a video file that definitely failed. The amount is never
-- passed in: the shared credit_wallet_refund_charge returns exactly the recorded charge to the
-- balance categories it was taken from and refuses a second refund of the same charge.
CREATE OR REPLACE FUNCTION public.admin_refund_create_card_music(_actor uuid,_job_id uuid,_reason text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE j public.create_card_mp4_jobs%ROWTYPE; s public.user_card_attempt_sessions%ROWTYPE; op public.music_generation_operations%ROWTYPE; c public.credit_transactions%ROWTYPE; oid uuid; gid uuid; r uuid; credits integer; why text:=btrim(COALESCE(_reason,''));
BEGIN
IF _actor IS NULL OR NOT public.has_role(_actor,'super_admin') THEN RAISE EXCEPTION 'forbidden'; END IF;
IF length(why)<10 OR length(why)>500 THEN RAISE EXCEPTION 'recovery_reason_required'; END IF;
SELECT order_id INTO oid FROM public.create_card_mp4_jobs WHERE id=_job_id;
IF NOT FOUND THEN RAISE EXCEPTION 'card_mp4_job_unavailable'; END IF;
SELECT * INTO s FROM public.user_card_attempt_sessions WHERE id=oid FOR UPDATE;
SELECT * INTO j FROM public.create_card_mp4_jobs WHERE id=_job_id FOR UPDATE;
IF j.status IN ('ready','delivered') OR j.delivered_at IS NOT NULL THEN RAISE EXCEPTION 'music_result_delivered'; END IF;
IF j.status<>'failed' THEN RAISE EXCEPTION 'card_mp4_outcome_not_final'; END IF;
IF j.lease_until IS NOT NULL AND j.lease_until>now() THEN RAISE EXCEPTION 'card_mp4_busy'; END IF;
IF COALESCE(j.input_snapshot->>'generationId','') !~ '^[0-9a-fA-F-]{36}$' THEN RAISE EXCEPTION 'music_refund_not_applicable'; END IF;
gid:=(j.input_snapshot->>'generationId')::uuid;
SELECT * INTO op FROM public.music_generation_operations WHERE id=gid AND order_id=j.order_id AND owner_user_id=j.owner_user_id AND origin='customer' AND product='create_card' FOR UPDATE;
IF NOT FOUND OR op.charge_txn_id IS NULL THEN RAISE EXCEPTION 'music_refund_not_applicable'; END IF;
IF op.refund_txn_id IS NOT NULL THEN RAISE EXCEPTION 'already_refunded'; END IF;
SELECT * INTO c FROM public.credit_transactions WHERE id=op.charge_txn_id FOR UPDATE;
IF NOT FOUND OR c.user_id<>op.owner_user_id OR c.source NOT IN ('create_card_music_charge','product_music_charge') OR c.amount>=0 THEN RAISE EXCEPTION 'invalid_music_debit'; END IF;
IF EXISTS(SELECT 1 FROM public.credit_transactions WHERE source='create_card_music_refund' AND reference_id=c.id::text) THEN RAISE EXCEPTION 'already_refunded'; END IF;
r:=public.credit_wallet_refund_charge(c.id,'Music refund',jsonb_build_object('charge_id',c.id,'operation_id',op.id,'product',op.product,'mp4_job_id',j.id,'admin_refund',true,'actor',_actor,'reason',why),'create_card_music_refund',NULL);
SELECT COALESCE(sum(amount),0)::integer INTO credits FROM public.credit_transactions WHERE user_id=c.user_id AND txn_type='refund' AND metadata->>'refund_of'=c.id::text;
UPDATE public.music_generation_operations SET refund_txn_id=r,refund_error=NULL,updated_at=now() WHERE id=op.id;
-- The static card stays available: an open order that still points at the refunded composition returns to "no music".
IF s.closed_at IS NULL THEN
 UPDATE public.create_card_music_selections SET mode='none',generation_id=NULL,library_track_id=NULL,updated_at=now() WHERE order_id=j.order_id AND mode='generated' AND generation_id=op.id;
END IF;
INSERT INTO public.admin_audit_log(actor_user_id,action,entity_type,entity_id,previous_data,new_data)
VALUES(_actor,'music.card_refund','create_card_mp4_job',j.id::text,
 jsonb_build_object('status',j.status,'error_code',j.error_code,'retry_count',j.retry_count),
 jsonb_build_object('reason',why,'order_id',j.order_id,'customer_id',j.owner_user_id,'operation_id',op.id,'charge_txn_id',c.id,'refund_txn_id',r,'credits',credits));
RETURN jsonb_build_object('refund_txn_id',r,'credits',credits);
END $$;
REVOKE ALL ON FUNCTION public.admin_refund_create_card_music(uuid,uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.admin_refund_create_card_music(uuid,uuid,text) TO service_role;
