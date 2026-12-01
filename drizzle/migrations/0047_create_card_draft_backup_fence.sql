CREATE FUNCTION public.freeze_card_draft_backup(_key text) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE d public.user_card_drafts; n integer;
BEGIN
 SELECT * INTO d FROM public.user_card_drafts WHERE storage_bucket='r2' AND storage_path=_key AND deleted_at IS NOT NULL;
 IF NOT FOUND OR d.user_id IS NULL OR d.source_card_id IS NULL OR d.source_session_key IS NULL OR _key NOT LIKE 'users/'||d.user_id::text||'/standard-card/'||d.source_card_id::text||'/%' OR _key LIKE '%..%' THEN RETURN false; END IF;
 IF (SELECT count(*) FROM public.user_card_drafts WHERE storage_bucket='r2' AND storage_path=_key) <> 1 THEN RETURN false; END IF;
 PERFORM id FROM public.storage_placements WHERE object_key=_key ORDER BY id FOR UPDATE;
 IF NOT EXISTS(SELECT 1 FROM public.storage_placements WHERE object_key=_key AND provider='r2') OR EXISTS(SELECT 1 FROM public.storage_placements WHERE object_key=_key AND (status='copying' OR backup_lease_until>now())) THEN RETURN false; END IF;
 UPDATE public.storage_placements SET status='deleting', updated_at=now() WHERE object_key=_key;
 GET DIAGNOSTICS n = ROW_COUNT;
 RETURN n>0;
END $$;
REVOKE ALL ON FUNCTION public.freeze_card_draft_backup(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.freeze_card_draft_backup(text) TO service_role;