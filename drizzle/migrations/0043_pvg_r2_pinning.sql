ALTER TABLE public.pvg_projects ADD COLUMN IF NOT EXISTS storage_routing text CHECK (storage_routing IN ('legacy','r2'));
UPDATE public.pvg_projects SET storage_routing = 'legacy' WHERE storage_routing IS NULL;
COMMENT ON COLUMN public.pvg_projects.storage_routing IS 'Server-pinned storage provider of the PVG project; existing projects were backfilled legacy.';

CREATE OR REPLACE FUNCTION public.guard_pvg_storage_write()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
DECLARE n jsonb; o jsonb; cols text[]; c text; touched boolean := false; r2 boolean := false;
BEGIN
  IF NOT public.is_client_write() THEN RETURN NEW; END IF;
  n := to_jsonb(NEW);
  o := CASE WHEN TG_OP = 'UPDATE' THEN to_jsonb(OLD) ELSE '{}'::jsonb END;
  IF TG_TABLE_NAME = 'pvg_projects' THEN
    IF (TG_OP = 'INSERT' AND NEW.storage_routing IS NOT NULL)
       OR (TG_OP = 'UPDATE' AND NEW.storage_routing IS DISTINCT FROM OLD.storage_routing) THEN
      RAISE EXCEPTION 'protected_field' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  cols := CASE TG_TABLE_NAME
    WHEN 'pvg_people' THEN ARRAY['optimized_bucket','optimized_path','original_bucket','original_path','recording_bucket','recording_path','extra_photos']
    WHEN 'pvg_scenes' THEN ARRAY['storage_bucket','storage_path']
    WHEN 'pvg_videos' THEN ARRAY['storage_bucket','storage_path','mix_storage_path','silent_bucket','silent_path']
    WHEN 'pvg_voiceovers' THEN ARRAY['storage_bucket','storage_path']
    WHEN 'pvg_voice_recordings' THEN ARRAY['original_bucket','original_path','processed_bucket','processed_path','enhanced_bucket','enhanced_path']
  END;
  FOREACH c IN ARRAY cols LOOP
    IF (n->c) IS DISTINCT FROM (o->c) THEN touched := true; END IF;
    IF c LIKE '%bucket' AND ((n->>c) = 'r2' OR (o->>c) = 'r2') THEN r2 := true; END IF;
    IF c = 'extra_photos' AND (coalesce(n->>c,'') LIKE '%"r2"%' OR coalesce(o->>c,'') LIKE '%"r2"%') THEN r2 := true; END IF;
  END LOOP;
  IF touched AND r2 THEN RAISE EXCEPTION 'protected_field' USING ERRCODE = '42501'; END IF;
  RETURN NEW;
END $$;

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['pvg_projects','pvg_people','pvg_scenes','pvg_videos','pvg_voiceovers','pvg_voice_recordings'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS guard_pvg_storage_write ON public.%I', t);
    EXECUTE format('CREATE TRIGGER guard_pvg_storage_write BEFORE INSERT OR UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.guard_pvg_storage_write()', t);
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.claim_memory_book_backup(_key text,_provider text,_token uuid,_manual boolean DEFAULT false) RETURNS SETOF public.storage_placements LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 IF _key !~ '^users/[^/]+/memory-book/[^/]+/(working|completed)/'
    AND _key !~ '^users/[0-9a-fA-F-]{36}/standard-card/[0-9a-fA-F-]{36}/(source|working|completed)/'
    AND _key !~ '^users/[0-9a-fA-F-]{36}/live-card/[0-9a-fA-F-]{36}/(source|working|completed)/'
    AND _key !~ '^users/[0-9a-fA-F-]{36}/personal-video-greeting/[0-9a-fA-F-]{36}/(source|working|completed)/' THEN RETURN; END IF;
 INSERT INTO public.storage_placements(object_key,provider,role,status,backup_auto_retry) VALUES(_key,_provider,'backup','pending',true) ON CONFLICT(object_key,provider) DO NOTHING;
 RETURN QUERY UPDATE public.storage_placements SET status='copying',backup_auto_retry=true,backup_lease_token=_token,backup_lease_until=now()+interval '15 minutes',attempts=attempts+1,backup_retry_count=CASE WHEN _manual THEN 1 ELSE backup_retry_count+1 END,backup_stage='claimed',retry_after=NULL
 WHERE object_key=_key AND provider=_provider AND role='backup' AND status NOT IN ('deleted','deleting') AND (backup_lease_until IS NULL OR backup_lease_until<=now()) AND (_manual OR (backup_retry_count<5 AND status<>'present' AND (retry_after IS NULL OR retry_after<=now()))) RETURNING *;
END $$;
REVOKE ALL ON FUNCTION public.claim_memory_book_backup(text,text,uuid,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.claim_memory_book_backup(text,text,uuid,boolean) TO service_role;