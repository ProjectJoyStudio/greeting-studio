CREATE OR REPLACE FUNCTION public.music_queue_dispatch_plan() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public AS $$ DECLARE rt public.music_runtime_state%ROWTYPE;lim public.music_processing_limits%ROWTYPE;next_at timestamptz;queued_at timestamptz;pending integer;cost_blocked boolean;BEGIN
SELECT * INTO rt FROM public.music_runtime_state WHERE id;SELECT * INTO lim FROM public.music_processing_limits WHERE id;
SELECT min(t) INTO next_at FROM (
SELECT greatest(next_attempt_at,coalesce(lease_until,next_attempt_at)) t FROM public.music_generation_operations WHERE status IN ('submitting','processing','saving')
UNION ALL SELECT greatest(next_attempt_at,coalesce(lease_until,next_attempt_at)) FROM public.create_card_mp4_jobs WHERE status IN ('submitting','processing','verifying') OR (status='queued' AND rt.mp4_enabled)
UNION ALL SELECT refund_next_attempt_at FROM public.music_generation_operations WHERE status='failed' AND charge_txn_id IS NOT NULL AND refund_txn_id IS NULL AND refund_attempts<10) work;
cost_blocked:=lim.provider_cost_cap_usd IS NOT NULL AND (EXISTS(SELECT 1 FROM public.music_provider_attempts WHERE created_at>=date_trunc('day',now()) AND cost_usd IS NULL AND status IN ('succeeded','failed')) OR (SELECT coalesce(sum(cost_usd),0) FROM public.music_provider_attempts WHERE created_at>=date_trunc('day',now()))>=lim.provider_cost_cap_usd);
IF rt.generation_enabled AND rt.dispatch_enabled AND NOT cost_blocked THEN
SELECT min(CASE WHEN lim.submission_day=CURRENT_DATE AND lim.submissions_reserved>=lim.submissions_per_day THEN date_trunc('day',now())+interval '1 day' ELSE greatest(m.next_attempt_at,coalesce(p.paused_until,m.next_attempt_at)) END) INTO queued_at
FROM public.music_generation_operations m LEFT JOIN public.music_provider_capacity p ON p.provider=CASE WHEN (m.provider_order->>((SELECT count(*) FROM public.music_provider_attempts a WHERE a.operation_id=m.id)::integer)) LIKE 'music_rp_%' THEN 'Replicate' ELSE 'Runware' END
WHERE m.status='queued' AND (p.pause_reason IS NULL OR p.paused_until IS NOT NULL);
next_at:=least(next_at,queued_at);END IF;
SELECT (SELECT count(*) FROM public.music_generation_operations WHERE status='queued')+(SELECT count(*) FROM public.create_card_mp4_jobs WHERE status='queued') INTO pending;
RETURN jsonb_build_object('pending',next_at IS NOT NULL,'nextAttemptAt',next_at,'desiredState',CASE WHEN NOT rt.dispatch_enabled THEN 'paused' WHEN next_at IS NOT NULL THEN 'running' WHEN pending>0 THEN CASE WHEN rt.generation_enabled THEN 'blocked' ELSE 'paused' END ELSE 'idle' END);
END $$;
REVOKE ALL ON FUNCTION public.music_queue_dispatch_plan() FROM PUBLIC,anon,authenticated;GRANT EXECUTE ON FUNCTION public.music_queue_dispatch_plan() TO service_role;