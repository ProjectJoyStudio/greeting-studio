ALTER TABLE public.user_greeting_cards ADD COLUMN IF NOT EXISTS storage_routing text CHECK (storage_routing IN ('legacy','r2'));
COMMENT ON COLUMN public.user_greeting_cards.storage_routing IS 'Server-pinned storage provider for every new file of this card (NULL = created before pinning; provider comes from each file bucket column).';

CREATE TABLE public.storage_routing_overrides (
  product text NOT NULL CHECK (product IN ('create_card','live_card','pvg')),
  user_id uuid NOT NULL,
  mode text NOT NULL CHECK (mode IN ('legacy','r2')),
  reason text NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (product, user_id)
);
GRANT ALL ON public.storage_routing_overrides TO service_role;
ALTER TABLE public.storage_routing_overrides ENABLE ROW LEVEL SECURITY;
COMMENT ON TABLE public.storage_routing_overrides IS 'Service-only, expiring per-user test override of new-project storage routing. Never affects other users.';

CREATE OR REPLACE FUNCTION public.guard_greeting_card_storage_write()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF NOT public.is_client_write() THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.storage_routing IS NOT NULL OR NEW.storage_bucket = 'r2' OR NEW.final_storage_bucket = 'r2' THEN
      RAISE EXCEPTION 'protected_field' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.storage_routing, NEW.storage_bucket, NEW.storage_path, NEW.final_storage_bucket, NEW.final_storage_path)
     IS DISTINCT FROM (OLD.storage_routing, OLD.storage_bucket, OLD.storage_path, OLD.final_storage_bucket, OLD.final_storage_path) THEN
    RAISE EXCEPTION 'protected_field' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER guard_greeting_card_storage_write BEFORE INSERT OR UPDATE ON public.user_greeting_cards
  FOR EACH ROW EXECUTE FUNCTION public.guard_greeting_card_storage_write();

CREATE OR REPLACE FUNCTION public.claim_memory_book_backup(_key text,_provider text,_token uuid,_manual boolean DEFAULT false) RETURNS SETOF public.storage_placements LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 IF _key !~ '^users/[^/]+/memory-book/[^/]+/(working|completed)/'
    AND _key !~ '^users/[0-9a-fA-F-]{36}/standard-card/[0-9a-fA-F-]{36}/(source|working|completed)/' THEN RETURN; END IF;
 INSERT INTO public.storage_placements(object_key,provider,role,status,backup_auto_retry) VALUES(_key,_provider,'backup','pending',true) ON CONFLICT(object_key,provider) DO NOTHING;
 RETURN QUERY UPDATE public.storage_placements SET status='copying',backup_auto_retry=true,backup_lease_token=_token,backup_lease_until=now()+interval '15 minutes',attempts=attempts+1,backup_retry_count=CASE WHEN _manual THEN 1 ELSE backup_retry_count+1 END,backup_stage='claimed',retry_after=NULL
 WHERE object_key=_key AND provider=_provider AND role='backup' AND status NOT IN ('deleted','deleting') AND (backup_lease_until IS NULL OR backup_lease_until<=now()) AND (_manual OR (backup_retry_count<5 AND status<>'present' AND (retry_after IS NULL OR retry_after<=now()))) RETURNING *;
END $$;
REVOKE ALL ON FUNCTION public.claim_memory_book_backup(text,text,uuid,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.claim_memory_book_backup(text,text,uuid,boolean) TO service_role;