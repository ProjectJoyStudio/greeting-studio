CREATE OR REPLACE FUNCTION public.checkpoint_music_operation(_id uuid,_token uuid,_patch jsonb,_attempt jsonb DEFAULT NULL) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$ DECLARE op public.music_generation_operations%ROWTYPE; BEGIN
SELECT * INTO op FROM public.music_generation_operations WHERE id=_id FOR UPDATE;
IF NOT FOUND OR op.lease_token IS DISTINCT FROM _token OR op.lease_until<=now() THEN RETURN false; END IF;
IF _attempt IS NOT NULL THEN
 INSERT INTO public.music_provider_attempts(operation_id,attempt,generator_key,provider,model,task_uuid,provider_task_id,status,audio_url,cost_usd,error_code,completed_at)
 VALUES(_id,(_attempt->>'attempt')::integer,_attempt->>'generator_key',_attempt->>'provider',_attempt->>'model',(_attempt->>'task_uuid')::uuid,_attempt->>'provider_task_id',_attempt->>'status',_attempt->>'audio_url',(_attempt->>'cost_usd')::numeric,_attempt->>'error_code',(_attempt->>'completed_at')::timestamptz)
 ON CONFLICT(operation_id,attempt) DO UPDATE SET provider_task_id=coalesce(excluded.provider_task_id,music_provider_attempts.provider_task_id),status=excluded.status,audio_url=coalesce(excluded.audio_url,music_provider_attempts.audio_url),cost_usd=coalesce(excluded.cost_usd,music_provider_attempts.cost_usd),error_code=excluded.error_code,completed_at=excluded.completed_at;
END IF;
UPDATE public.music_generation_operations SET status=coalesce(_patch->>'status',status),storage_bucket=coalesce(_patch->>'storage_bucket',storage_bucket),storage_path=coalesce(_patch->>'storage_path',storage_path),size_bytes=coalesce((_patch->>'size_bytes')::bigint,size_bytes),sha256=coalesce(_patch->>'sha256',sha256),duration_seconds=coalesce((_patch->>'duration_seconds')::numeric,duration_seconds),cost_usd=coalesce((_patch->>'cost_usd')::numeric,cost_usd),error_code=_patch->>'error_code',completed_at=coalesce((_patch->>'completed_at')::timestamptz,completed_at),next_attempt_at=coalesce((_patch->>'next_attempt_at')::timestamptz,next_attempt_at),updated_at=now() WHERE id=_id;
RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.checkpoint_music_operation(uuid,uuid,jsonb,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.checkpoint_music_operation(uuid,uuid,jsonb,jsonb) TO service_role;
DO $$ DECLARE current_definition text; BEGIN
SELECT pg_get_viewdef('public.storage_file_refs'::regclass,true) INTO current_definition;
current_definition:=regexp_replace(current_definition,';\s*$','');
EXECUTE 'CREATE OR REPLACE VIEW public.storage_file_refs WITH (security_invoker=true) AS '||current_definition||' UNION ALL SELECT ''create_card''::text,m.order_id,m.owner_user_id,m.id,''music_generation_operations''::text,''customer_''||(m.request->>''kind''),''source''::text,m.storage_bucket,m.storage_path,m.created_at,s.completed_at,m.status,s.purge_after,NULL::timestamptz,false FROM public.music_generation_operations m JOIN public.user_card_attempt_sessions s ON s.id=m.order_id WHERE m.origin=''customer'' AND m.storage_path IS NOT NULL UNION ALL SELECT ''create_card''::text,j.order_id,j.owner_user_id,j.id,''create_card_mp4_jobs''::text,''card_mp4''::text,''final''::text,''r2''::text,j.output_key,j.created_at,j.delivered_at,j.status,s.purge_after,NULL::timestamptz,false FROM public.create_card_mp4_jobs j JOIN public.user_card_attempt_sessions s ON s.id=j.order_id WHERE j.sha256 IS NOT NULL';
END $$;
REVOKE ALL ON public.storage_file_refs FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.storage_file_refs TO service_role;