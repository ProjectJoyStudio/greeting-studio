ALTER TABLE public.live_card_attempt_sessions ADD COLUMN media_write_until timestamptz;
CREATE FUNCTION public.reserve_live_order_write(_user uuid,_session text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$ DECLARE s public.live_card_attempt_sessions%ROWTYPE;BEGIN
IF _session IS NULL OR _session='' THEN RAISE EXCEPTION 'session_required';END IF;
INSERT INTO public.live_card_attempt_sessions(user_id,session_key) VALUES(_user,_session) ON CONFLICT(user_id,session_key) DO NOTHING;
SELECT * INTO s FROM public.live_card_attempt_sessions WHERE user_id=_user AND session_key=_session FOR UPDATE;
IF s.purge_started_at IS NOT NULL OR s.permanently_deleted_at IS NOT NULL OR s.deleted_at IS NOT NULL THEN RAISE EXCEPTION 'order_unavailable';END IF;
UPDATE public.live_card_attempt_sessions SET media_write_until=greatest(media_write_until,now()+interval '16 minutes') WHERE id=s.id;END $$;
REVOKE ALL ON FUNCTION public.reserve_live_order_write(uuid,text) FROM PUBLIC,anon,authenticated;GRANT EXECUTE ON FUNCTION public.reserve_live_order_write(uuid,text) TO service_role;
DO $$ DECLARE d text;BEGIN
SELECT pg_get_functiondef('public.live_order_blocked(uuid)'::regprocedure) INTO d;
d:=replace(d,'SELECT EXISTS(SELECT 1 FROM public.live_card_animations','SELECT EXISTS(SELECT 1 FROM public.live_card_attempt_sessions WHERE id=_id AND media_write_until>now()) OR EXISTS(SELECT 1 FROM public.live_card_animations');EXECUTE d;END $$;
CREATE FUNCTION public.guard_live_order_write_window() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$ BEGIN
IF coalesce(auth.role(),'')<>'service_role' AND current_user NOT IN ('postgres','supabase_admin') AND ((TG_OP='INSERT' AND NEW.media_write_until IS NOT NULL) OR (TG_OP='UPDATE' AND NEW.media_write_until IS DISTINCT FROM OLD.media_write_until)) THEN RAISE EXCEPTION 'server_only_lifecycle';END IF;RETURN NEW;END $$;
CREATE TRIGGER live_order_write_window BEFORE INSERT OR UPDATE ON public.live_card_attempt_sessions FOR EACH ROW EXECUTE FUNCTION public.guard_live_order_write_window();
CREATE FUNCTION public.restore_legacy_live_media(_actor uuid,_kind text,_id uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$ DECLARE t text;r record;s public.live_card_attempt_sessions%ROWTYPE;BEGIN
IF NOT (public.has_role(_actor,'admin') OR public.has_role(_actor,'super_admin')) THEN RAISE EXCEPTION 'forbidden';END IF;
IF _kind NOT IN ('live_card','live_animation') THEN RAISE EXCEPTION 'invalid_kind';END IF;
t:=CASE WHEN _kind='live_card' THEN 'live_greeting_cards' ELSE 'live_card_animations' END;
EXECUTE format('SELECT user_id,session_id FROM public.%I WHERE id=$1',t) INTO r USING _id;IF r IS NULL THEN RAISE EXCEPTION 'not_found';END IF;
SELECT * INTO s FROM public.live_card_attempt_sessions WHERE user_id=r.user_id AND session_key=r.session_id::text FOR UPDATE;
IF s.lifecycle_version=1 OR s.purge_started_at IS NOT NULL OR s.permanently_deleted_at IS NOT NULL THEN RAISE EXCEPTION 'managed_order_requires_order_recovery';END IF;
EXECUTE format('SELECT user_id,deleted_at,purge_after,permanently_deleted_at FROM public.%I WHERE id=$1 FOR UPDATE',t) INTO r USING _id;
IF r.deleted_at IS NULL THEN RETURN;END IF;
IF r.permanently_deleted_at IS NOT NULL OR r.purge_after IS NULL OR r.purge_after<=now() THEN RAISE EXCEPTION 'recovery_expired';END IF;
IF EXISTS(SELECT 1 FROM public.cleanup_operations o JOIN public.cleanup_object_audit a ON a.operation_id=o.id WHERE o.entity_type=_kind AND o.entity_id=_id AND a.status IN ('IN_PROGRESS','VERIFIED_DELETED','ALREADY_ABSENT_VERIFIED','RETRY_REQUIRED','FAILED','NOT_VERIFIED')) THEN RAISE EXCEPTION 'physical_deletion_started';END IF;
EXECUTE format('UPDATE public.%I SET deleted_at=NULL WHERE id=$1',t) USING _id;
INSERT INTO public.admin_audit_log(actor_user_id,action,entity_type,entity_id,new_data) VALUES(_actor,'live_card.legacy_restored',_kind,_id,jsonb_build_object('original_deadline',r.purge_after,'delivery_dates_unchanged',true));END $$;
REVOKE ALL ON FUNCTION public.restore_legacy_live_media(uuid,text,uuid) FROM PUBLIC,anon,authenticated;GRANT EXECUTE ON FUNCTION public.restore_legacy_live_media(uuid,text,uuid) TO service_role;
CREATE FUNCTION public.guard_live_music_order_write() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$ DECLARE s public.live_card_attempt_sessions%ROWTYPE;BEGIN
IF NEW.product<>'live_cards' OR NEW.origin<>'customer' THEN RETURN NEW;END IF;
SELECT * INTO s FROM public.live_card_attempt_sessions WHERE id=NEW.product_order_id AND user_id=NEW.owner_user_id FOR UPDATE;
IF FOUND AND s.purge_started_at IS NOT NULL AND NEW.files_deleted_at IS NULL THEN RAISE EXCEPTION 'order_purging';END IF;RETURN NEW;END $$;
CREATE TRIGGER live_music_order_write_fence BEFORE INSERT OR UPDATE ON public.music_generation_operations FOR EACH ROW EXECUTE FUNCTION public.guard_live_music_order_write();