CREATE OR REPLACE FUNCTION public.reserve_create_card_photo(_user uuid,_session text,_id uuid,_faces integer,_max_photos integer,_max_faces integer) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$ DECLARE s public.user_card_attempt_sessions%ROWTYPE; k text; BEGIN
SELECT * INTO s FROM public.user_card_attempt_sessions WHERE user_id=_user AND session_key=_session FOR UPDATE;
IF NOT FOUND OR s.closed_at IS NOT NULL OR s.delivery_snapshot IS NOT NULL THEN RAISE EXCEPTION 'order_not_open'; END IF;
IF _faces<1 OR _max_photos NOT BETWEEN 1 AND 8 OR _max_faces NOT BETWEEN 1 AND 50 THEN RAISE EXCEPTION 'photo_count_unverified';END IF;
IF EXISTS(SELECT 1 FROM public.create_card_photos WHERE id=_id) THEN RAISE EXCEPTION 'photo_id_used'; END IF;
IF (SELECT count(*) FROM public.create_card_photos WHERE order_id=s.id AND active AND files_deleted_at IS NULL)>=_max_photos OR coalesce((SELECT sum(face_count) FROM public.create_card_photos WHERE order_id=s.id AND active AND files_deleted_at IS NULL),0)+_faces>_max_faces THEN RAISE EXCEPTION 'photo_limits';END IF;
k:='users/'||_user||'/standard-card/'||s.id||'/source/reference-'||_id||'.jpg';
INSERT INTO public.create_card_photos(id,order_id,user_id,storage_path,face_count) VALUES(_id,s.id,_user,k,_faces);RETURN k; END $$;
REVOKE ALL ON FUNCTION public.reserve_create_card_photo(uuid,text,uuid,integer,integer,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_create_card_photo(uuid,text,uuid,integer,integer,integer) TO service_role;