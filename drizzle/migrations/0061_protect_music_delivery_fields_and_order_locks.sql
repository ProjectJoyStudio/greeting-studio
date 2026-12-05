CREATE OR REPLACE FUNCTION public.guard_create_card_music_fields() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$ DECLARE cols text[];BEGIN
IF NOT public.is_client_write() THEN RETURN NEW;END IF;
cols:=CASE WHEN TG_TABLE_NAME='user_card_attempt_sessions' THEN ARRAY['music_briefs','music_files_deleted_at','delivery_snapshot'] ELSE ARRAY['delivered_media_type'] END;
IF TG_OP='UPDATE' AND (SELECT jsonb_object_agg(k,to_jsonb(NEW)->k) FROM unnest(cols) k) IS DISTINCT FROM (SELECT jsonb_object_agg(k,to_jsonb(OLD)->k) FROM unnest(cols) k) THEN RAISE EXCEPTION 'protected_field' USING ERRCODE='42501';END IF;
IF TG_OP='INSERT' THEN
 IF TG_TABLE_NAME='user_card_attempt_sessions' AND (NEW.delivery_snapshot IS NOT NULL OR NEW.music_files_deleted_at IS NOT NULL OR NEW.music_briefs<>'{}'::jsonb) THEN RAISE EXCEPTION 'protected_field' USING ERRCODE='42501';END IF;
 IF TG_TABLE_NAME='user_greeting_cards' AND NEW.delivered_media_type<>'image/png' THEN RAISE EXCEPTION 'protected_field' USING ERRCODE='42501';END IF;
END IF;RETURN NEW;END $$;
CREATE TRIGGER card_order_music_fields BEFORE INSERT OR UPDATE ON public.user_card_attempt_sessions FOR EACH ROW EXECUTE FUNCTION public.guard_create_card_music_fields();
CREATE TRIGGER card_delivered_music_fields BEFORE INSERT OR UPDATE ON public.user_greeting_cards FOR EACH ROW EXECUTE FUNCTION public.guard_create_card_music_fields();
DO $$ DECLARE f text;d text;BEGIN
FOREACH f IN ARRAY ARRAY['public.begin_music_generation(uuid,text,uuid,uuid,jsonb,jsonb,integer)','public.select_create_card_music(uuid,uuid,text,uuid,uuid)','public.prepare_create_card_mp4(uuid,uuid,uuid)'] LOOP
SELECT pg_get_functiondef(f::regprocedure) INTO d;
d:=replace(d,'IF NOT FOUND OR s.closed_at IS NOT NULL THEN','IF NOT FOUND OR s.closed_at IS NOT NULL OR s.delivery_snapshot IS NOT NULL THEN');EXECUTE d;
END LOOP;END $$;
DO $$ DECLARE d text;BEGIN
SELECT pg_get_viewdef('public.storage_file_refs'::regclass,true) INTO d;
d:=regexp_replace(d,'WHERE j.sha256 IS NOT NULL','', 'gi');
EXECUTE 'CREATE OR REPLACE VIEW public.storage_file_refs WITH (security_invoker=true) AS '||d;
END $$;
COMMENT ON COLUMN public.music_runtime_state.dispatch_secret IS 'DEPRECATED: managed authenticateCronRequest owns HTTP callback authentication; never use this reserved field to replace it.';
COMMENT ON COLUMN public.music_runtime_state.dispatch_endpoint IS 'DEPRECATED: managed schedule tools own relative callback targets; no hand-authored HTTP cron SQL.';