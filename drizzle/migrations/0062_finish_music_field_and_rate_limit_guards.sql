CREATE OR REPLACE FUNCTION public.guard_create_card_music_fields() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$ DECLARE cols text[];BEGIN
IF NOT public.is_client_write() THEN RETURN NEW;END IF;
cols:=CASE WHEN TG_TABLE_NAME='user_card_attempt_sessions' THEN ARRAY['music_briefs','music_files_deleted_at','delivery_snapshot'] ELSE ARRAY['delivered_media_type'] END;
IF TG_OP='UPDATE' AND (SELECT jsonb_object_agg(k,to_jsonb(NEW)->k) FROM unnest(cols) k) IS DISTINCT FROM (SELECT jsonb_object_agg(k,to_jsonb(OLD)->k) FROM unnest(cols) k) THEN RAISE EXCEPTION 'protected_field' USING ERRCODE='42501';END IF;
IF TG_OP='INSERT' THEN
 IF TG_TABLE_NAME='user_card_attempt_sessions' THEN
  IF NEW.delivery_snapshot IS NOT NULL OR NEW.music_files_deleted_at IS NOT NULL OR NEW.music_briefs<>'{}'::jsonb THEN RAISE EXCEPTION 'protected_field' USING ERRCODE='42501';END IF;
 ELSE
  IF NEW.delivered_media_type<>'image/png' THEN RAISE EXCEPTION 'protected_field' USING ERRCODE='42501';END IF;
 END IF;
END IF;RETURN NEW;END $$;
CREATE OR REPLACE FUNCTION public.record_music_rate_limit() RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$ BEGIN
UPDATE public.music_runtime_state SET rate_limit_count=rate_limit_count+1,generation_enabled=CASE WHEN rate_limit_count+1>=3 THEN false ELSE generation_enabled END,pause_reason=CASE WHEN rate_limit_count+1>=3 THEN 'music_provider_rate_limited' ELSE pause_reason END,updated_at=now() WHERE id;END $$;
REVOKE ALL ON FUNCTION public.record_music_rate_limit() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.record_music_rate_limit() TO service_role;