CREATE OR REPLACE FUNCTION public.freeze_card_draft_backup(_key text) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE d public.user_card_drafts; n integer;
BEGIN
 SELECT * INTO d FROM public.user_card_drafts
 WHERE storage_bucket='r2' AND (deleted_at IS NOT NULL OR (order_retention_started_at IS NOT NULL AND order_purge_after IS NOT NULL))
   AND user_id IS NOT NULL AND source_card_id IS NOT NULL AND source_session_key IS NOT NULL
   AND _key LIKE 'users/'||user_id::text||'/standard-card/'||source_card_id::text||'/%'
 LIMIT 1;
 IF NOT FOUND OR _key LIKE '%..%' THEN RETURN false; END IF;
 IF (SELECT count(*) FROM public.user_card_drafts AS other WHERE other.user_id=d.user_id AND other.source_card_id=d.source_card_id AND other.restored_to_card_id IS NULL) <> 1 THEN RETURN false; END IF;
 PERFORM id FROM public.storage_placements WHERE object_key=_key ORDER BY id FOR UPDATE;
 IF NOT EXISTS(SELECT 1 FROM public.storage_placements WHERE object_key=_key AND provider='r2') OR EXISTS(SELECT 1 FROM public.storage_placements WHERE object_key=_key AND (status='copying' OR backup_lease_until>now())) THEN RETURN false; END IF;
 UPDATE public.storage_placements SET status='deleting', updated_at=now() WHERE object_key=_key;
 GET DIAGNOSTICS n = ROW_COUNT;
 RETURN n>0;
END $$;