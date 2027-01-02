ALTER TABLE public.create_card_photos ADD COLUMN verified_detector_version integer CHECK (verified_detector_version = 2);
COMMENT ON COLUMN public.create_card_photos.verified_detector_version IS 'Server-only counting algorithm version. NULL retains historical verification; v2 recounts only active photographs of open Create Card packages.';
CREATE FUNCTION public.verify_create_card_photo_v2(_user uuid,_id uuid,_faces integer,_sha text,_max_photos integer,_max_faces integer) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE p public.create_card_photos%ROWTYPE; s public.user_card_attempt_sessions%ROWTYPE;
BEGIN
SELECT * INTO p FROM public.create_card_photos WHERE id=_id AND user_id=_user;
IF NOT FOUND THEN RAISE EXCEPTION 'photo_not_found'; END IF;
SELECT * INTO s FROM public.user_card_attempt_sessions WHERE id=p.order_id AND user_id=_user FOR UPDATE;
IF NOT FOUND OR s.closed_at IS NOT NULL OR s.delivery_snapshot IS NOT NULL THEN RAISE EXCEPTION 'order_not_open'; END IF;
SELECT * INTO p FROM public.create_card_photos WHERE id=_id AND user_id=_user FOR UPDATE;
IF NOT p.active OR p.files_deleted_at IS NOT NULL THEN RAISE EXCEPTION 'photo_not_active'; END IF;
IF p.verified_sha256 IS NOT NULL AND p.verified_sha256 IS DISTINCT FROM _sha THEN RAISE EXCEPTION 'photo_count_unverified'; END IF;
IF p.verified_detector_version=2 AND p.verified_face_count IS DISTINCT FROM _faces THEN RAISE EXCEPTION 'photo_count_unverified'; END IF;
PERFORM public.verify_create_card_photo(_user,_id,_faces,_sha,_max_photos,_max_faces);
UPDATE public.create_card_photos SET verified_detector_version=2 WHERE id=_id AND user_id=_user;
END $$;
REVOKE ALL ON FUNCTION public.verify_create_card_photo_v2(uuid,uuid,integer,text,integer,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.verify_create_card_photo_v2(uuid,uuid,integer,text,integer,integer) TO service_role;