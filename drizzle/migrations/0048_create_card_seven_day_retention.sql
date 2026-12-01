ALTER TABLE public.user_greeting_cards
  ADD COLUMN IF NOT EXISTS retention_started_at timestamptz,
  ADD COLUMN IF NOT EXISTS recovered_at timestamptz,
  ADD COLUMN IF NOT EXISTS recovered_by uuid;

COMMENT ON COLUMN public.user_greeting_cards.retention_started_at IS 'Create Card 7-day retention anchor (download or deletion). Never reset by recovery; NULL = pre-existing card under its earlier rules.';

INSERT INTO public.app_settings (key, value)
VALUES ('create_card_retention_days', jsonb_build_object('days', 7))
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.guard_greeting_card_storage_write()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT public.is_client_write() THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.storage_routing IS NOT NULL OR NEW.storage_bucket = 'r2' OR NEW.final_storage_bucket = 'r2'
       OR NEW.retention_started_at IS NOT NULL OR NEW.recovered_at IS NOT NULL OR NEW.recovered_by IS NOT NULL
       OR NEW.purge_after IS NOT NULL OR NEW.deleted_at IS NOT NULL THEN
      RAISE EXCEPTION 'protected_field' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.storage_routing, NEW.storage_bucket, NEW.storage_path, NEW.final_storage_bucket, NEW.final_storage_path,
      NEW.retention_started_at, NEW.recovered_at, NEW.recovered_by, NEW.purge_after, NEW.deleted_at)
     IS DISTINCT FROM (OLD.storage_routing, OLD.storage_bucket, OLD.storage_path, OLD.final_storage_bucket, OLD.final_storage_path,
      OLD.retention_started_at, OLD.recovered_at, OLD.recovered_by, OLD.purge_after, OLD.deleted_at) THEN
    RAISE EXCEPTION 'protected_field' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $function$;