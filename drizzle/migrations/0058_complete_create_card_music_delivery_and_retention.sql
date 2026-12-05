ALTER TABLE public.user_card_attempt_sessions ADD COLUMN IF NOT EXISTS music_briefs jsonb NOT NULL DEFAULT '{}'::jsonb, ADD COLUMN IF NOT EXISTS music_files_deleted_at timestamptz;
ALTER TABLE public.user_greeting_cards ADD COLUMN IF NOT EXISTS delivered_media_type text NOT NULL DEFAULT 'image/png' CHECK(delivered_media_type IN ('image/png','video/mp4'));
ALTER TABLE public.music_generation_operations ADD COLUMN IF NOT EXISTS files_deleted_at timestamptz;
ALTER TABLE public.create_card_mp4_jobs ADD COLUMN IF NOT EXISTS files_deleted_at timestamptz, ADD COLUMN IF NOT EXISTS next_attempt_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.music_runtime_state ADD COLUMN IF NOT EXISTS dispatch_endpoint text, ADD COLUMN IF NOT EXISTS dispatch_secret text NOT NULL DEFAULT (gen_random_uuid()::text||gen_random_uuid()::text), ADD COLUMN IF NOT EXISTS dispatch_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE public.cleanup_operations DROP CONSTRAINT cleanup_operations_entity_type_check;
ALTER TABLE public.cleanup_operations ADD CONSTRAINT cleanup_operations_entity_type_check CHECK(entity_type IN ('card','card_draft','card_order_media','live_card','live_animation','pvg_project'));
CREATE OR REPLACE FUNCTION public.save_create_card_music_brief(_user_id uuid,_order_id uuid,_kind text,_brief jsonb) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$ BEGIN
PERFORM id FROM public.user_card_attempt_sessions WHERE id=_order_id AND user_id=_user_id AND closed_at IS NULL FOR UPDATE;
IF NOT FOUND OR _kind NOT IN ('vocal','instrumental') THEN RAISE EXCEPTION 'order_not_open'; END IF;
UPDATE public.user_card_attempt_sessions SET music_briefs=jsonb_set(music_briefs,ARRAY[_kind],_brief,true),updated_at=now() WHERE id=_order_id;
END $$;
REVOKE ALL ON FUNCTION public.save_create_card_music_brief(uuid,uuid,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.save_create_card_music_brief(uuid,uuid,text,jsonb) TO service_role;
CREATE OR REPLACE FUNCTION public.complete_create_card_delivery(_user_id uuid,_order_id uuid,_card_id uuid,_channel text,_format text,_job_id uuid,_hours numeric) RETURNS timestamptz LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$ DECLARE s public.user_card_attempt_sessions%ROWTYPE;c public.user_greeting_cards%ROWTYPE;j public.create_card_mp4_jobs%ROWTYPE;b text;p text;at timestamptz:=now();BEGIN
SELECT * INTO s FROM public.user_card_attempt_sessions WHERE id=_order_id AND user_id=_user_id FOR UPDATE;
IF NOT FOUND THEN RAISE EXCEPTION 'order_not_found'; END IF;
SELECT * INTO c FROM public.user_greeting_cards WHERE id=_card_id AND user_id=_user_id AND attempt_session_key=s.session_key FOR UPDATE;
IF NOT FOUND OR c.deleted_at IS NOT NULL OR c.permanently_deleted_at IS NOT NULL THEN RAISE EXCEPTION 'card_not_found'; END IF;
IF s.closed_at IS NOT NULL THEN
 IF s.delivered_card_id IS DISTINCT FROM _card_id OR c.delivered_media_type IS DISTINCT FROM _format THEN RAISE EXCEPTION 'order_already_completed'; END IF;
 RETURN coalesce(s.completed_at,c.delivered_at,s.closed_at);
END IF;
IF _format='video/mp4' THEN
 SELECT * INTO j FROM public.create_card_mp4_jobs WHERE id=_job_id AND order_id=s.id AND owner_user_id=_user_id AND card_id=c.id FOR UPDATE;
 IF NOT FOUND OR j.status<>'ready' OR j.sha256 IS NULL OR j.files_deleted_at IS NOT NULL THEN RAISE EXCEPTION 'card_mp4_not_ready'; END IF;
 b:='r2';p:=j.output_key;
 IF NOT EXISTS(SELECT 1 FROM public.storage_placements WHERE object_key=p AND provider='r2' AND status='present' AND checksum=j.sha256 AND size_bytes=j.size_bytes) OR NOT EXISTS(SELECT 1 FROM public.storage_placements WHERE object_key=p AND provider='b2' AND status='present' AND checksum=j.sha256 AND size_bytes=j.size_bytes) THEN RAISE EXCEPTION 'card_mp4_backup_pending'; END IF;
 UPDATE public.create_card_mp4_jobs SET status='delivered',delivered_at=at,updated_at=at WHERE id=j.id;
ELSIF _format='image/png' THEN
 IF EXISTS(SELECT 1 FROM public.create_card_music_selections WHERE order_id=s.id AND mode<>'none') OR EXISTS(SELECT 1 FROM public.create_card_mp4_jobs WHERE order_id=s.id) THEN RAISE EXCEPTION 'card_mp4_delivery_required'; END IF;
 b:=c.final_storage_bucket;p:=c.final_storage_path;
ELSE RAISE EXCEPTION 'invalid_delivery_format';END IF;
IF _hours IS NULL OR _hours<=0 THEN RAISE EXCEPTION 'retention_unavailable';END IF;
UPDATE public.user_card_attempt_sessions SET card_id=c.id,closed_at=at,completed_at=at,delivered_card_id=c.id,delivery_channel=_channel,retention_started_at=at,purge_after=at+_hours*interval '1 hour',updated_at=at WHERE id=s.id;
UPDATE public.user_greeting_cards SET status='delivered',delivered_at=at,delivered_final_storage_bucket=b,delivered_final_storage_path=p,delivered_media_type=_format WHERE id=c.id;
INSERT INTO public.user_card_events(card_id,owner_user_id,event_type,channel) VALUES(c.id,_user_id,'delivered',_channel);
RETURN at;END $$;
REVOKE ALL ON FUNCTION public.complete_create_card_delivery(uuid,uuid,uuid,text,text,uuid,numeric) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.complete_create_card_delivery(uuid,uuid,uuid,text,text,uuid,numeric) TO service_role;
CREATE OR REPLACE FUNCTION public.freeze_create_card_order_backup(_key text) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$ DECLARE s public.user_card_attempt_sessions%ROWTYPE;n integer;BEGIN
SELECT * INTO s FROM public.user_card_attempt_sessions WHERE _key LIKE 'users/'||user_id::text||'/standard-card/'||id::text||'/%' FOR UPDATE;
IF NOT FOUND OR _key LIKE '%..%' OR s.completed_at IS NULL OR s.closed_at IS NULL OR s.purge_after IS NULL OR s.purge_after>now() THEN RETURN false; END IF;
IF EXISTS(SELECT 1 FROM public.music_generation_operations WHERE order_id=s.id AND status NOT IN ('succeeded','failed')) OR EXISTS(SELECT 1 FROM public.create_card_mp4_jobs WHERE order_id=s.id AND status NOT IN ('ready','failed','delivered')) THEN RETURN false;END IF;
IF public.cleanup_object_reference_count('r2',_key,'card_order_media',s.id)>0 THEN RETURN false;END IF;
PERFORM id FROM public.storage_placements WHERE object_key=_key ORDER BY id FOR UPDATE;
IF EXISTS(SELECT 1 FROM public.storage_placements WHERE object_key=_key AND (status='copying' OR backup_lease_until>now())) THEN RETURN false;END IF;
UPDATE public.storage_placements SET status='deleting',updated_at=now() WHERE object_key=_key;
GET DIAGNOSTICS n=ROW_COUNT; RETURN n>0;END $$;
REVOKE ALL ON FUNCTION public.freeze_create_card_order_backup(text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.freeze_create_card_order_backup(text) TO service_role;
DO $$ DECLARE d text; BEGIN
SELECT pg_get_functiondef('public.cleanup_object_reference_count(text,text,text,uuid)'::regprocedure) INTO d;
d:=replace(d,'  )::integer;', $s$
 + (SELECT count(*) FROM public.music_generation_operations m WHERE m.files_deleted_at IS NULL AND NOT (_entity_type='card_order_media' AND m.order_id=_entity_id AND m.origin='customer') AND m.storage_bucket=_bucket AND m.storage_path=_key)
 + (SELECT count(*) FROM public.create_card_mp4_jobs j WHERE j.files_deleted_at IS NULL AND NOT (_entity_type='card_order_media' AND j.order_id=_entity_id) AND ((_bucket='r2' AND j.output_key=_key) OR (j.status IN ('queued','submitting','processing','verifying','needs_review') AND ((j.input_snapshot->>'imageBucket'=_bucket AND j.input_snapshot->>'imagePath'=_key) OR (j.input_snapshot->>'audioBucket'=_bucket AND j.input_snapshot->>'audioPath'=_key)))))
 )::integer;$s$);
IF d NOT LIKE '%m.files_deleted_at%' THEN RAISE EXCEPTION 'reference_function_shape_changed'; END IF;
EXECUTE d; END $$;
COMMENT ON COLUMN public.user_card_attempt_sessions.music_files_deleted_at IS 'Set only after existing cleanup engine verifies every order-owned music object; no new retention clock.';
COMMENT ON COLUMN public.music_runtime_state.dispatch_enabled IS 'Prepared dispatch configuration; remains disabled until separate runtime activation. No MP4 service is deployed by this change.';