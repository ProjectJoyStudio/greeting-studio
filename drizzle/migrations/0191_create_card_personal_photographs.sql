CREATE TABLE public.create_card_photos (id uuid PRIMARY KEY, order_id uuid NOT NULL REFERENCES public.user_card_attempt_sessions(id), user_id uuid NOT NULL, storage_bucket text NOT NULL DEFAULT 'r2' CHECK(storage_bucket='r2'), storage_path text NOT NULL UNIQUE, face_count integer NOT NULL CHECK(face_count BETWEEN 1 AND 50), detection_method text NOT NULL DEFAULT 'browser_face_detector' CHECK(detection_method='browser_face_detector'), status text NOT NULL DEFAULT 'uploading' CHECK(status IN ('uploading','ready')), active boolean NOT NULL DEFAULT true, created_at timestamptz NOT NULL DEFAULT now(), files_deleted_at timestamptz);
CREATE INDEX create_card_photos_order_idx ON public.create_card_photos(order_id,user_id);
GRANT SELECT ON public.create_card_photos TO authenticated; GRANT ALL ON public.create_card_photos TO service_role;
ALTER TABLE public.create_card_photos ENABLE ROW LEVEL SECURITY;
CREATE POLICY owner_read ON public.create_card_photos FOR SELECT TO authenticated USING(user_id=auth.uid());
CREATE FUNCTION public.reserve_create_card_photo(_user uuid,_session text,_id uuid,_faces integer,_max_photos integer,_max_faces integer) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$ DECLARE s public.user_card_attempt_sessions%ROWTYPE; k text; BEGIN
SELECT * INTO s FROM public.user_card_attempt_sessions WHERE user_id=_user AND session_key=_session FOR UPDATE;
IF NOT FOUND OR s.closed_at IS NOT NULL OR s.delivery_snapshot IS NOT NULL THEN RAISE EXCEPTION 'order_not_open'; END IF;
IF _faces<1 OR _max_photos NOT BETWEEN 1 AND 8 OR _max_faces NOT BETWEEN 1 AND 50 THEN RAISE EXCEPTION 'photo_count_unverified';END IF;
IF EXISTS(SELECT 1 FROM public.create_card_photos WHERE id=_id) THEN RAISE EXCEPTION 'photo_id_used'; END IF;
IF (SELECT count(*) FROM public.create_card_photos WHERE order_id=s.id AND active AND files_deleted_at IS NULL)>=_max_photos OR coalesce((SELECT sum(face_count) FROM public.create_card_photos WHERE order_id=s.id AND active AND files_deleted_at IS NULL),0)+_faces>_max_faces THEN RAISE EXCEPTION 'photo_limits';END IF;
k:='users/'||_user||'/standard-card/'||s.id||'/source/reference-'||_id||'.jpg';
INSERT INTO public.create_card_photos(id,order_id,user_id,storage_path,face_count) VALUES(_id,s.id,_user,k);RETURN k; END $$;
REVOKE ALL ON FUNCTION public.reserve_create_card_photo(uuid,text,uuid,integer,integer,integer) FROM PUBLIC,anon,authenticated;GRANT EXECUTE ON FUNCTION public.reserve_create_card_photo(uuid,text,uuid,integer,integer,integer) TO service_role;
CREATE FUNCTION public.finish_create_card_photo(_user uuid,_id uuid,_ready boolean) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$ DECLARE s public.user_card_attempt_sessions%ROWTYPE;p public.create_card_photos%ROWTYPE; BEGIN
SELECT * INTO p FROM public.create_card_photos WHERE id=_id AND user_id=_user;IF NOT FOUND THEN RAISE EXCEPTION 'photo_not_found';END IF;
SELECT * INTO s FROM public.user_card_attempt_sessions WHERE id=p.order_id AND user_id=_user FOR UPDATE;IF s.closed_at IS NOT NULL OR s.delivery_snapshot IS NOT NULL THEN RAISE EXCEPTION 'order_not_open';END IF;
IF _ready THEN UPDATE public.create_card_photos SET status='ready' WHERE id=_id AND active AND files_deleted_at IS NULL;ELSE UPDATE public.create_card_photos SET active=false WHERE id=_id;END IF; END $$;
REVOKE ALL ON FUNCTION public.finish_create_card_photo(uuid,uuid,boolean) FROM PUBLIC,anon,authenticated;GRANT EXECUTE ON FUNCTION public.finish_create_card_photo(uuid,uuid,boolean) TO service_role;
CREATE FUNCTION public.guard_free_card_paid_music() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$ DECLARE s public.user_card_attempt_sessions%ROWTYPE; BEGIN
IF TG_TABLE_NAME='music_generation_operations' THEN
IF NEW.origin<>'customer' OR NEW.product<>'create_card' THEN RETURN NEW;END IF;
SELECT * INTO s FROM public.user_card_attempt_sessions WHERE id=NEW.order_id FOR UPDATE;
IF s.free_grant THEN RAISE EXCEPTION 'free_card_library_only';END IF;
ELSE
IF NEW.mode<>'generated' THEN RETURN NEW;END IF;
SELECT * INTO s FROM public.user_card_attempt_sessions WHERE id=NEW.order_id FOR UPDATE;
IF s.free_grant THEN RAISE EXCEPTION 'free_card_library_only';END IF;
END IF;RETURN NEW;END $$;
CREATE TRIGGER guard_free_card_paid_music BEFORE INSERT ON public.music_generation_operations FOR EACH ROW EXECUTE FUNCTION public.guard_free_card_paid_music();
CREATE TRIGGER guard_free_card_generated_selection BEFORE INSERT OR UPDATE ON public.create_card_music_selections FOR EACH ROW EXECUTE FUNCTION public.guard_free_card_paid_music();
CREATE OR REPLACE FUNCTION public.list_due_card_order_media() RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$ SELECT s.id FROM public.user_card_attempt_sessions s WHERE s.closed_at IS NOT NULL AND s.completed_at IS NOT NULL AND s.purge_after<=now() AND s.music_files_deleted_at IS NULL AND (EXISTS(SELECT 1 FROM public.music_generation_operations m WHERE m.order_id=s.id) OR EXISTS(SELECT 1 FROM public.create_card_mp4_jobs j WHERE j.order_id=s.id) OR EXISTS(SELECT 1 FROM public.create_card_photos p WHERE p.order_id=s.id AND p.files_deleted_at IS NULL)) ORDER BY s.purge_after LIMIT 100 $$;
DO $$ DECLARE d text; BEGIN SELECT pg_get_viewdef('public.storage_file_refs'::regclass,true) INTO d;d:=regexp_replace(d,';\s*$','');EXECUTE 'CREATE OR REPLACE VIEW public.storage_file_refs WITH(security_invoker=true) AS '||d||' UNION ALL SELECT ''create_card''::text,p.order_id,p.user_id,p.id,''create_card_photos''::text,''reference_photo''::text,''source''::text,p.storage_bucket,p.storage_path,p.created_at,s.completed_at,p.status,s.purge_after,NULL::timestamptz,false FROM public.create_card_photos p JOIN public.user_card_attempt_sessions s ON s.id=p.order_id WHERE p.files_deleted_at IS NULL';
SELECT pg_get_functiondef('public.cleanup_object_reference_count(text,text,text,uuid)'::regprocedure) INTO d;
d:=replace(d,')::integer;', '+ (SELECT count(*) FROM public.create_card_photos p WHERE p.files_deleted_at IS NULL AND NOT (_entity_type=''card_order_media'' AND p.order_id=_entity_id) AND p.storage_bucket=_bucket AND p.storage_path=_key))::integer;');EXECUTE d; END $$;