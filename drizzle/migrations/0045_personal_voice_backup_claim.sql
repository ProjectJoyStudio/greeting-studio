CREATE OR REPLACE FUNCTION public.claim_memory_book_backup(_key text, _provider text, _token uuid, _manual boolean DEFAULT false)
 RETURNS SETOF storage_placements
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
 IF _key !~ '^users/[^/]+/memory-book/[^/]+/(working|completed)/'
    AND _key !~ '^users/[0-9a-fA-F-]{36}/standard-card/[0-9a-fA-F-]{36}/(source|working|completed)/'
    AND _key !~ '^users/[0-9a-fA-F-]{36}/live-card/[0-9a-fA-F-]{36}/(source|working|completed)/'
    AND _key !~ '^users/[0-9a-fA-F-]{36}/personal-video-greeting/[0-9a-fA-F-]{36}/(source|working|completed)/'
    AND _key !~ '^users/[0-9a-fA-F-]{36}/voices/[0-9a-fA-F-]{36}/[^/]+$' THEN RETURN; END IF;
 INSERT INTO public.storage_placements(object_key,provider,role,status,backup_auto_retry) VALUES(_key,_provider,'backup','pending',true) ON CONFLICT(object_key,provider) DO NOTHING;
 RETURN QUERY UPDATE public.storage_placements SET status='copying',backup_auto_retry=true,backup_lease_token=_token,backup_lease_until=now()+interval '15 minutes',attempts=attempts+1,backup_retry_count=CASE WHEN _manual THEN 1 ELSE backup_retry_count+1 END,backup_stage='claimed',retry_after=NULL
 WHERE object_key=_key AND provider=_provider AND role='backup' AND status NOT IN ('deleted','deleting') AND (backup_lease_until IS NULL OR backup_lease_until<=now()) AND (_manual OR (backup_retry_count<5 AND status<>'present' AND (retry_after IS NULL OR retry_after<=now()))) RETURNING *;
END $function$;