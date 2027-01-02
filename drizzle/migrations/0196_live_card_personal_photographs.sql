CREATE TABLE public.live_card_photos (
  id uuid PRIMARY KEY,
  order_id uuid NOT NULL REFERENCES public.live_card_attempt_sessions(id),
  user_id uuid NOT NULL,
  storage_bucket text NOT NULL DEFAULT 'r2' CHECK (storage_bucket='r2'),
  storage_path text NOT NULL UNIQUE,
  face_count integer NOT NULL CHECK (face_count BETWEEN 1 AND 50),
  detection_method text NOT NULL DEFAULT 'browser_face_detector' CHECK (detection_method='browser_face_detector'),
  status text NOT NULL DEFAULT 'uploading' CHECK (status IN ('uploading','ready')),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  files_deleted_at timestamptz,
  verified_face_count integer CHECK (verified_face_count BETWEEN 1 AND 50),
  verified_sha256 text CHECK (verified_sha256 ~ '^[a-f0-9]{64}$'),
  verified_at timestamptz
);
CREATE INDEX live_card_photos_order_idx ON public.live_card_photos(order_id,user_id);
GRANT SELECT ON public.live_card_photos TO authenticated;
GRANT ALL ON public.live_card_photos TO service_role;
ALTER TABLE public.live_card_photos ENABLE ROW LEVEL SECURITY;
CREATE POLICY owner_read ON public.live_card_photos FOR SELECT TO authenticated USING (user_id=auth.uid());
COMMENT ON TABLE public.live_card_photos IS 'Reference photographs of one Live Cards project (live_card_attempt_sessions.id); independent of Create Card orders.';
COMMENT ON COLUMN public.live_card_photos.face_count IS 'Browser estimate during reservation; replaced by independently counted faces on verification. Never server proof by itself.';

CREATE FUNCTION public.reserve_live_card_photo(_user uuid,_session text,_id uuid,_faces integer,_max_photos integer,_max_faces integer) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE s public.live_card_attempt_sessions%ROWTYPE; k text;
BEGIN
  IF _session IS NULL OR _session='' THEN RAISE EXCEPTION 'order_not_open'; END IF;
  IF _faces<1 OR _max_photos NOT BETWEEN 1 AND 8 OR _max_faces NOT BETWEEN 1 AND 50 THEN RAISE EXCEPTION 'photo_count_unverified'; END IF;
  -- The project record is created the same way the attempt purchase creates it; nothing is charged.
  INSERT INTO public.live_card_attempt_sessions(user_id,session_key) VALUES(_user,_session) ON CONFLICT(user_id,session_key) DO NOTHING;
  SELECT * INTO s FROM public.live_card_attempt_sessions WHERE user_id=_user AND session_key=_session FOR UPDATE;
  IF NOT FOUND OR s.deleted_at IS NOT NULL OR s.purge_started_at IS NOT NULL OR s.permanently_deleted_at IS NOT NULL OR s.first_delivered_at IS NOT NULL THEN RAISE EXCEPTION 'order_not_open'; END IF;
  IF EXISTS(SELECT 1 FROM public.live_card_photos WHERE id=_id) THEN RAISE EXCEPTION 'photo_id_used'; END IF;
  IF (SELECT count(*) FROM public.live_card_photos WHERE order_id=s.id AND active AND files_deleted_at IS NULL)>=_max_photos
     OR coalesce((SELECT sum(coalesce(verified_face_count,face_count)) FROM public.live_card_photos WHERE order_id=s.id AND active AND files_deleted_at IS NULL),0)+_faces>_max_faces THEN RAISE EXCEPTION 'photo_limits'; END IF;
  -- Same media-write window as every other Live Cards file, so cleanup never races an upload.
  UPDATE public.live_card_attempt_sessions SET media_write_until=greatest(media_write_until,now()+interval '16 minutes') WHERE id=s.id;
  k:='users/'||_user||'/live-card/'||s.id||'/source/reference-'||_id||'.jpg';
  INSERT INTO public.live_card_photos(id,order_id,user_id,storage_path,face_count) VALUES(_id,s.id,_user,k,_faces);
  RETURN k;
END $$;
REVOKE ALL ON FUNCTION public.reserve_live_card_photo(uuid,text,uuid,integer,integer,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_live_card_photo(uuid,text,uuid,integer,integer,integer) TO service_role;

CREATE FUNCTION public.verify_live_card_photo(_user uuid,_id uuid,_faces integer,_sha text,_max_photos integer,_max_faces integer) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE p public.live_card_photos%ROWTYPE; s public.live_card_attempt_sessions%ROWTYPE;
BEGIN
  SELECT * INTO p FROM public.live_card_photos WHERE id=_id AND user_id=_user; IF NOT FOUND THEN RAISE EXCEPTION 'photo_not_found'; END IF;
  SELECT * INTO s FROM public.live_card_attempt_sessions WHERE id=p.order_id AND user_id=_user FOR UPDATE;
  IF NOT FOUND OR s.deleted_at IS NOT NULL OR s.purge_started_at IS NOT NULL OR s.permanently_deleted_at IS NOT NULL OR s.first_delivered_at IS NOT NULL THEN RAISE EXCEPTION 'order_not_open'; END IF;
  SELECT * INTO p FROM public.live_card_photos WHERE id=_id AND user_id=_user FOR UPDATE;
  IF NOT p.active OR p.files_deleted_at IS NOT NULL THEN RAISE EXCEPTION 'photo_not_active'; END IF;
  IF _faces NOT BETWEEN 1 AND 50 OR _sha IS NULL OR _sha !~ '^[a-f0-9]{64}$' OR _max_photos NOT BETWEEN 1 AND 8 OR _max_faces NOT BETWEEN 1 AND 50 THEN RAISE EXCEPTION 'photo_count_unverified'; END IF;
  IF (SELECT count(*) FROM public.live_card_photos WHERE order_id=p.order_id AND active AND files_deleted_at IS NULL)>_max_photos
     OR coalesce((SELECT sum(coalesce(verified_face_count,face_count)) FROM public.live_card_photos WHERE order_id=p.order_id AND active AND files_deleted_at IS NULL AND id<>_id),0)+_faces>_max_faces THEN RAISE EXCEPTION 'photo_limits'; END IF;
  UPDATE public.live_card_photos SET face_count=_faces,verified_face_count=_faces,verified_sha256=_sha,verified_at=now(),status='ready' WHERE id=_id;
END $$;
REVOKE ALL ON FUNCTION public.verify_live_card_photo(uuid,uuid,integer,text,integer,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.verify_live_card_photo(uuid,uuid,integer,text,integer,integer) TO service_role;

CREATE FUNCTION public.finish_live_card_photo(_user uuid,_id uuid,_ready boolean) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE p public.live_card_photos%ROWTYPE; s public.live_card_attempt_sessions%ROWTYPE;
BEGIN
  SELECT * INTO p FROM public.live_card_photos WHERE id=_id AND user_id=_user; IF NOT FOUND THEN RAISE EXCEPTION 'photo_not_found'; END IF;
  SELECT * INTO s FROM public.live_card_attempt_sessions WHERE id=p.order_id AND user_id=_user FOR UPDATE;
  IF NOT FOUND OR s.deleted_at IS NOT NULL OR s.purge_started_at IS NOT NULL OR s.permanently_deleted_at IS NOT NULL OR s.first_delivered_at IS NOT NULL THEN RAISE EXCEPTION 'order_not_open'; END IF;
  IF _ready THEN
    IF p.verified_at IS NULL OR p.verified_sha256 IS NULL OR p.verified_face_count IS NULL THEN RAISE EXCEPTION 'photo_count_unverified'; END IF;
    UPDATE public.live_card_photos SET status='ready' WHERE id=_id AND active AND files_deleted_at IS NULL;
  ELSE
    UPDATE public.live_card_photos SET active=false WHERE id=_id;
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.finish_live_card_photo(uuid,uuid,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.finish_live_card_photo(uuid,uuid,boolean) TO service_role;

-- The existing verified order purge also marks the order's reference photographs removed.
CREATE OR REPLACE FUNCTION public.finish_live_order_purge(_id uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$ DECLARE s public.live_card_attempt_sessions%ROWTYPE;at timestamptz:=now();BEGIN
SELECT * INTO s FROM public.live_card_attempt_sessions WHERE id=_id FOR UPDATE;IF NOT FOUND OR s.purge_started_at IS NULL THEN RAISE EXCEPTION 'purge_not_started';END IF;
IF EXISTS(SELECT 1 FROM public.cleanup_object_audit o JOIN public.cleanup_operations c ON c.id=o.operation_id WHERE c.entity_type='live_order' AND c.entity_id=_id AND o.status NOT IN ('VERIFIED_DELETED','ALREADY_ABSENT_VERIFIED','PROTECTED_RETAINED')) THEN RAISE EXCEPTION 'deletion_unverified';END IF;
UPDATE public.live_greeting_cards SET permanently_deleted_at=at WHERE user_id=s.user_id AND session_id::text=s.session_key;
UPDATE public.live_card_animations SET permanently_deleted_at=at,is_shared=false WHERE user_id=s.user_id AND session_id::text=s.session_key;
UPDATE public.music_generation_operations SET files_deleted_at=at WHERE product='live_cards' AND product_order_id=_id AND origin='customer';
UPDATE public.live_card_photos SET files_deleted_at=at,active=false WHERE order_id=_id AND files_deleted_at IS NULL;
UPDATE public.live_card_attempt_sessions SET permanently_deleted_at=at,music_files_deleted_at=at WHERE id=_id;END $function$;

DO $$ DECLARE d text; BEGIN
  SELECT pg_get_viewdef('public.storage_file_refs'::regclass,true) INTO d; d:=regexp_replace(d,';\s*$','');
  EXECUTE 'CREATE OR REPLACE VIEW public.storage_file_refs WITH(security_invoker=true) AS '||d||' UNION ALL SELECT ''live_card''::text,p.order_id,p.user_id,p.id,''live_card_photos''::text,''reference_photo''::text,''source''::text,p.storage_bucket,p.storage_path,p.created_at,public.live_order_file_date(p.user_id,s.session_key,''delivery''::text,NULL::timestamptz),p.status,public.live_order_file_date(p.user_id,s.session_key,''deadline''::text,NULL::timestamptz),public.live_order_file_date(p.user_id,s.session_key,''deletion''::text,NULL::timestamptz),false FROM public.live_card_photos p JOIN public.live_card_attempt_sessions s ON s.id=p.order_id WHERE p.files_deleted_at IS NULL';
  SELECT pg_get_functiondef('public.cleanup_object_reference_count(text,text,text,uuid)'::regprocedure) INTO d;
  IF position('live_card_photos' in d)=0 THEN
    d:=replace(d,')::integer;', '+ (SELECT count(*) FROM public.live_card_photos p WHERE p.files_deleted_at IS NULL AND NOT (_entity_type=''live_order'' AND p.order_id=_entity_id) AND p.storage_bucket=_bucket AND p.storage_path=_key))::integer;');
    EXECUTE d;
  END IF;
END $$;