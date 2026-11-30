ALTER TABLE public.live_greeting_cards ADD COLUMN IF NOT EXISTS storage_routing text CHECK (storage_routing IN ('legacy','r2'));
COMMENT ON COLUMN public.live_greeting_cards.storage_routing IS 'Server-pinned storage provider of the Live Card project (session); NULL = created before pinning, provider comes from each file bucket column.';

CREATE OR REPLACE FUNCTION public.guard_live_card_storage_write()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF NOT public.is_client_write() THEN RETURN NEW; END IF;
  IF TG_TABLE_NAME = 'live_greeting_cards' THEN
    IF TG_OP = 'INSERT' THEN
      IF NEW.storage_routing IS NOT NULL OR NEW.storage_bucket = 'r2' OR NEW.video_storage_bucket = 'r2' THEN
        RAISE EXCEPTION 'protected_field' USING ERRCODE = '42501';
      END IF;
      RETURN NEW;
    END IF;
    IF (NEW.storage_routing, NEW.storage_bucket, NEW.storage_path, NEW.video_storage_bucket, NEW.video_storage_path)
       IS DISTINCT FROM (OLD.storage_routing, OLD.storage_bucket, OLD.storage_path, OLD.video_storage_bucket, OLD.video_storage_path)
       AND (NEW.storage_routing IS DISTINCT FROM OLD.storage_routing
            OR 'r2' IN (COALESCE(NEW.storage_bucket,''), COALESCE(OLD.storage_bucket,''), COALESCE(NEW.video_storage_bucket,''), COALESCE(OLD.video_storage_bucket,''))) THEN
      RAISE EXCEPTION 'protected_field' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  -- live_card_animations
  IF TG_OP = 'INSERT' THEN
    IF 'r2' IN (COALESCE(NEW.source_bucket,''), COALESCE(NEW.storage_bucket,''), COALESCE(NEW.final_bucket,'')) THEN
      RAISE EXCEPTION 'protected_field' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.source_bucket, NEW.source_path, NEW.storage_bucket, NEW.storage_path, NEW.final_bucket, NEW.final_path)
     IS DISTINCT FROM (OLD.source_bucket, OLD.source_path, OLD.storage_bucket, OLD.storage_path, OLD.final_bucket, OLD.final_path)
     AND 'r2' IN (COALESCE(NEW.source_bucket,''), COALESCE(OLD.source_bucket,''), COALESCE(NEW.storage_bucket,''), COALESCE(OLD.storage_bucket,''), COALESCE(NEW.final_bucket,''), COALESCE(OLD.final_bucket,'')) THEN
    RAISE EXCEPTION 'protected_field' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS guard_live_card_storage_write ON public.live_greeting_cards;
CREATE TRIGGER guard_live_card_storage_write BEFORE INSERT OR UPDATE ON public.live_greeting_cards
  FOR EACH ROW EXECUTE FUNCTION public.guard_live_card_storage_write();
DROP TRIGGER IF EXISTS guard_live_card_storage_write ON public.live_card_animations;
CREATE TRIGGER guard_live_card_storage_write BEFORE INSERT OR UPDATE ON public.live_card_animations
  FOR EACH ROW EXECUTE FUNCTION public.guard_live_card_storage_write();

CREATE OR REPLACE FUNCTION public.claim_memory_book_backup(_key text,_provider text,_token uuid,_manual boolean DEFAULT false) RETURNS SETOF public.storage_placements LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 IF _key !~ '^users/[^/]+/memory-book/[^/]+/(working|completed)/'
    AND _key !~ '^users/[0-9a-fA-F-]{36}/standard-card/[0-9a-fA-F-]{36}/(source|working|completed)/'
    AND _key !~ '^users/[0-9a-fA-F-]{36}/live-card/[0-9a-fA-F-]{36}/(source|working|completed)/' THEN RETURN; END IF;
 INSERT INTO public.storage_placements(object_key,provider,role,status,backup_auto_retry) VALUES(_key,_provider,'backup','pending',true) ON CONFLICT(object_key,provider) DO NOTHING;
 RETURN QUERY UPDATE public.storage_placements SET status='copying',backup_auto_retry=true,backup_lease_token=_token,backup_lease_until=now()+interval '15 minutes',attempts=attempts+1,backup_retry_count=CASE WHEN _manual THEN 1 ELSE backup_retry_count+1 END,backup_stage='claimed',retry_after=NULL
 WHERE object_key=_key AND provider=_provider AND role='backup' AND status NOT IN ('deleted','deleting') AND (backup_lease_until IS NULL OR backup_lease_until<=now()) AND (_manual OR (backup_retry_count<5 AND status<>'present' AND (retry_after IS NULL OR retry_after<=now()))) RETURNING *;
END $$;
REVOKE ALL ON FUNCTION public.claim_memory_book_backup(text,text,uuid,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.claim_memory_book_backup(text,text,uuid,boolean) TO service_role;