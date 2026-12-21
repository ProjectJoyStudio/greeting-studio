-- Order 38.1: administrator-added Replicate music models.
-- 1) Each provider attempt keeps the exact validated adapter configuration it was sent with.
ALTER TABLE public.music_provider_attempts ADD COLUMN IF NOT EXISTS adapter jsonb;
COMMENT ON COLUMN public.music_provider_attempts.adapter IS 'Exact validated adapter configuration (model version and input mapping) this attempt was submitted with; NULL for built-in models. Written once, never updated.';

-- 2) The checkpoint stores that configuration when the attempt is first recorded.
CREATE OR REPLACE FUNCTION public.checkpoint_music_operation(_id uuid, _token uuid, _patch jsonb, _attempt jsonb DEFAULT NULL::jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$ DECLARE op public.music_generation_operations%ROWTYPE; BEGIN
SELECT * INTO op FROM public.music_generation_operations WHERE id=_id FOR UPDATE;
IF NOT FOUND OR op.lease_token IS DISTINCT FROM _token OR op.lease_until<=now() THEN RETURN false; END IF;
IF _attempt IS NOT NULL THEN
 INSERT INTO public.music_provider_attempts(operation_id,attempt,generator_key,provider,model,task_uuid,provider_task_id,status,audio_url,cost_usd,error_code,completed_at,adapter)
 VALUES(_id,(_attempt->>'attempt')::integer,_attempt->>'generator_key',_attempt->>'provider',_attempt->>'model',(_attempt->>'task_uuid')::uuid,_attempt->>'provider_task_id',_attempt->>'status',_attempt->>'audio_url',(_attempt->>'cost_usd')::numeric,_attempt->>'error_code',(_attempt->>'completed_at')::timestamptz,nullif(_attempt->'adapter','null'::jsonb))
 ON CONFLICT(operation_id,attempt) DO UPDATE SET provider_task_id=coalesce(excluded.provider_task_id,music_provider_attempts.provider_task_id),status=excluded.status,audio_url=coalesce(excluded.audio_url,music_provider_attempts.audio_url),cost_usd=coalesce(excluded.cost_usd,music_provider_attempts.cost_usd),error_code=excluded.error_code,completed_at=excluded.completed_at;
END IF;
UPDATE public.music_generation_operations SET status=coalesce(_patch->>'status',status),storage_bucket=coalesce(_patch->>'storage_bucket',storage_bucket),storage_path=coalesce(_patch->>'storage_path',storage_path),size_bytes=coalesce((_patch->>'size_bytes')::bigint,size_bytes),sha256=coalesce(_patch->>'sha256',sha256),duration_seconds=coalesce((_patch->>'duration_seconds')::numeric,duration_seconds),cost_usd=coalesce((_patch->>'cost_usd')::numeric,cost_usd),error_code=_patch->>'error_code',completed_at=coalesce((_patch->>'completed_at')::timestamptz,completed_at),next_attempt_at=coalesce((_patch->>'next_attempt_at')::timestamptz,next_attempt_at),updated_at=now() WHERE id=_id;
RETURN true;
END $function$;

-- 3) The queue plan finds the provider of an added model from its own record.
CREATE OR REPLACE FUNCTION public.music_queue_dispatch_plan()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$ DECLARE rt public.music_runtime_state%ROWTYPE;lim public.music_processing_limits%ROWTYPE;next_at timestamptz;queued_at timestamptz;pending integer;cost_blocked boolean;BEGIN
SELECT * INTO rt FROM public.music_runtime_state WHERE id;SELECT * INTO lim FROM public.music_processing_limits WHERE id;
SELECT min(t) INTO next_at FROM (
SELECT greatest(next_attempt_at,coalesce(lease_until,next_attempt_at)) t FROM public.music_generation_operations WHERE status IN ('submitting','processing','saving')
UNION ALL SELECT greatest(next_attempt_at,coalesce(lease_until,next_attempt_at)) FROM public.create_card_mp4_jobs WHERE status IN ('submitting','processing','verifying') OR (status='queued' AND rt.mp4_enabled)
UNION ALL SELECT refund_next_attempt_at FROM public.music_generation_operations WHERE status='failed' AND charge_txn_id IS NOT NULL AND refund_txn_id IS NULL AND refund_attempts<10) work;
cost_blocked:=lim.provider_cost_cap_usd IS NOT NULL AND (EXISTS(SELECT 1 FROM public.music_provider_attempts WHERE created_at>=date_trunc('day',now()) AND cost_usd IS NULL AND status IN ('succeeded','failed')) OR (SELECT coalesce(sum(cost_usd),0) FROM public.music_provider_attempts WHERE created_at>=date_trunc('day',now()))>=lim.provider_cost_cap_usd);
IF rt.generation_enabled AND rt.dispatch_enabled AND NOT cost_blocked THEN
SELECT min(CASE WHEN lim.submission_day=CURRENT_DATE AND lim.submissions_reserved>=lim.submissions_per_day THEN date_trunc('day',now())+interval '1 day' ELSE greatest(m.next_attempt_at,coalesce(p.paused_until,m.next_attempt_at)) END) INTO queued_at
FROM public.music_generation_operations m LEFT JOIN public.music_provider_capacity p ON p.provider=(SELECT CASE WHEN k.key LIKE 'music_rp_%' THEN 'Replicate' WHEN k.key LIKE 'cx_%' THEN (SELECT c.provider FROM public.generator_custom_models c WHERE c.key=k.key) ELSE 'Runware' END FROM (SELECT m.provider_order->>((SELECT count(*) FROM public.music_provider_attempts a WHERE a.operation_id=m.id)::integer) AS key) k)
WHERE m.status='queued' AND (p.pause_reason IS NULL OR p.paused_until IS NOT NULL);
next_at:=least(next_at,queued_at);END IF;
SELECT (SELECT count(*) FROM public.music_generation_operations WHERE status='queued')+(SELECT count(*) FROM public.create_card_mp4_jobs WHERE status='queued') INTO pending;
RETURN jsonb_build_object('pending',next_at IS NOT NULL,'nextAttemptAt',next_at,'desiredState',CASE WHEN NOT rt.dispatch_enabled THEN 'paused' WHEN next_at IS NOT NULL THEN 'running' WHEN pending>0 THEN CASE WHEN rt.generation_enabled THEN 'blocked' ELSE 'paused' END ELSE 'idle' END);
END $function$;
