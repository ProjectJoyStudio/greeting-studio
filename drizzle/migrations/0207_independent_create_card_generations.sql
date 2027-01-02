ALTER TABLE public.user_card_attempt_sessions ADD COLUMN generation_package_id uuid REFERENCES public.user_card_attempt_sessions(id);
ALTER TABLE public.user_greeting_cards ADD COLUMN generation_package_id uuid REFERENCES public.user_card_attempt_sessions(id), ADD COLUMN reference_photo_ids uuid[], ADD COLUMN reference_session_key text;
CREATE INDEX card_context_package_idx ON public.user_card_attempt_sessions(generation_package_id);
CREATE INDEX greeting_card_package_idx ON public.user_greeting_cards(generation_package_id);
COMMENT ON COLUMN public.user_card_attempt_sessions.generation_package_id IS 'Per-card delivery context points to the allowance package; it never holds purchased generations.';
COMMENT ON COLUMN public.user_greeting_cards.generation_package_id IS 'Persistent owning purchased/free generation package, independent of its current selected card.';
COMMENT ON COLUMN public.user_greeting_cards.reference_photo_ids IS 'Exact reference IDs used by new generations; NULL means historical exact selection is unknown, not an invented selection.';
CREATE FUNCTION public.guard_independent_card_fields() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$ BEGIN
IF current_user IN ('anon','authenticated') AND (CASE WHEN TG_OP='INSERT' THEN NEW.generation_package_id IS NOT NULL ELSE NEW.generation_package_id IS DISTINCT FROM OLD.generation_package_id END) THEN RAISE EXCEPTION 'protected_field' USING ERRCODE='42501'; END IF;
IF TG_TABLE_NAME='user_greeting_cards' AND current_user IN ('anon','authenticated') THEN
 IF TG_OP='INSERT' THEN IF NEW.reference_photo_ids IS NOT NULL OR NEW.reference_session_key IS NOT NULL THEN RAISE EXCEPTION 'protected_field' USING ERRCODE='42501'; END IF;
 ELSIF NEW.reference_photo_ids IS DISTINCT FROM OLD.reference_photo_ids OR NEW.reference_session_key IS DISTINCT FROM OLD.reference_session_key THEN RAISE EXCEPTION 'protected_field' USING ERRCODE='42501'; END IF;
END IF; RETURN NEW; END $$;
CREATE TRIGGER independent_card_fields BEFORE INSERT OR UPDATE ON public.user_greeting_cards FOR EACH ROW EXECUTE FUNCTION public.guard_independent_card_fields();
CREATE TRIGGER independent_context_fields BEFORE INSERT OR UPDATE ON public.user_card_attempt_sessions FOR EACH ROW EXECUTE FUNCTION public.guard_independent_card_fields();
CREATE FUNCTION public.attach_independent_card(_card uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE c public.user_greeting_cards%ROWTYPE; s public.user_card_attempt_sessions%ROWTYPE; child uuid; child_key text; selected boolean;
BEGIN
SELECT * INTO c FROM public.user_greeting_cards WHERE id=_card;
IF NOT FOUND OR c.generation_package_id IS NOT NULL OR c.attempt_session_key IS NULL OR c.delivered_at IS NOT NULL OR c.permanently_deleted_at IS NOT NULL OR (c.purge_after IS NOT NULL AND c.purge_after<=now()) THEN RETURN;END IF;
SELECT * INTO s FROM public.user_card_attempt_sessions WHERE user_id=c.user_id AND session_key=c.attempt_session_key FOR UPDATE;
IF NOT FOUND OR s.closed_at IS NOT NULL OR s.generation_package_id IS NOT NULL THEN RETURN; END IF;
SELECT * INTO c FROM public.user_greeting_cards WHERE id=_card FOR UPDATE;
IF c.generation_package_id IS NOT NULL THEN RETURN; END IF;
child_key:='card:'||c.id::text;
selected:=s.card_id=c.id OR s.delivery_snapshot->>'cardId'=c.id::text OR EXISTS(SELECT 1 FROM public.create_card_mp4_jobs WHERE order_id=s.id AND card_id=c.id);
INSERT INTO public.user_card_attempt_sessions(user_id,session_key,generation_package_id,card_id,free_grant,music_briefs,delivery_snapshot,created_at)
VALUES(c.user_id,child_key,s.id,c.id,s.free_grant,CASE WHEN selected THEN s.music_briefs ELSE '{}'::jsonb END,CASE WHEN s.delivery_snapshot->>'cardId'=c.id::text THEN s.delivery_snapshot ELSE NULL END,c.created_at)
ON CONFLICT(user_id,session_key) DO NOTHING;
SELECT id INTO child FROM public.user_card_attempt_sessions WHERE user_id=c.user_id AND session_key=child_key AND generation_package_id=s.id;
IF child IS NULL THEN RAISE EXCEPTION 'card_context_conflict'; END IF;
UPDATE public.user_greeting_cards SET generation_package_id=s.id,reference_session_key=s.session_key,attempt_session_key=child_key WHERE id=c.id;
UPDATE public.user_card_drafts SET source_session_key=child_key WHERE source_card_id=c.id AND user_id=c.user_id AND source_session_key=s.session_key;
IF selected THEN
 UPDATE public.create_card_music_selections SET order_id=child WHERE order_id=s.id AND owner_user_id=c.user_id;
 UPDATE public.music_generation_operations SET order_id=child,product_order_id=child WHERE order_id=s.id AND owner_user_id=c.user_id AND product='create_card' AND origin='customer';
 UPDATE public.create_card_mp4_jobs SET order_id=child WHERE order_id=s.id AND card_id=c.id AND owner_user_id=c.user_id;
 IF s.delivery_snapshot->>'cardId'=c.id::text THEN UPDATE public.user_card_attempt_sessions SET delivery_snapshot=NULL WHERE id=s.id; END IF;
END IF;
END $$;
REVOKE ALL ON FUNCTION public.attach_independent_card(uuid) FROM PUBLIC,anon,authenticated; GRANT EXECUTE ON FUNCTION public.attach_independent_card(uuid) TO service_role;
CREATE FUNCTION public.attach_new_independent_card() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$ BEGIN PERFORM public.attach_independent_card(NEW.id); RETURN NEW;END $$;
CREATE TRIGGER attach_new_independent_card AFTER INSERT ON public.user_greeting_cards FOR EACH ROW EXECUTE FUNCTION public.attach_new_independent_card();
DO $$ DECLARE r record; BEGIN FOR r IN SELECT c.id FROM public.user_greeting_cards c JOIN public.user_card_attempt_sessions s ON s.user_id=c.user_id AND s.session_key=c.attempt_session_key WHERE s.closed_at IS NULL AND s.generation_package_id IS NULL AND c.delivered_at IS NULL AND c.permanently_deleted_at IS NULL AND (c.purge_after IS NULL OR c.purge_after>now()) ORDER BY (c.id=s.card_id) DESC,c.created_at LOOP PERFORM public.attach_independent_card(r.id);END LOOP;END $$;
DO $$ DECLARE p record; d text; old text; BEGIN
FOR p IN SELECT oid,proname,pronargs FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname IN ('reserve_image_attempt','settle_image_attempt') LOOP
 d:=pg_get_functiondef(p.oid);
 IF p.proname='reserve_image_attempt' THEN
  d:=replace(d,'attempt_session_key=_session_key AND storage_path IS NOT NULL','(attempt_session_key=_session_key OR generation_package_id=_session_id) AND storage_path IS NOT NULL');
  old:='IF _session_id IS NULL THEN RETURN jsonb_build_object(''ok'',false,''error'',''session_required''); END IF;';
  d:=replace(d,old,old||E'\n IF _product=''create_card'' AND EXISTS(SELECT 1 FROM public.user_card_attempt_sessions WHERE id=_session_id AND generation_package_id IS NOT NULL) THEN RETURN jsonb_build_object(''ok'',false,''error'',''attempt_limit''); END IF;');
 ELSE
  d:=replace(d,'attempt_session_key=_op.session_key AND storage_path IS NOT NULL','(attempt_session_key=_op.session_key OR generation_package_id=_session_id) AND storage_path IS NOT NULL');
 END IF;
 IF d=pg_get_functiondef(p.oid) THEN RAISE EXCEPTION 'reservation_definition_not_matched'; END IF;
 EXECUTE d;
END LOOP;
END $$;
DO $$ DECLARE d text; old text; BEGIN
SELECT pg_get_functiondef(oid) INTO d FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname='complete_create_card_delivery';
old:='delivered_media_type=_format WHERE id=c.id;';
IF position(old IN d)=0 THEN RAISE EXCEPTION 'delivery_definition_not_matched'; END IF;
d:=replace(d,old,'delivered_media_type=_format,retention_started_at=coalesce(c.retention_started_at,at),purge_after=CASE WHEN c.deleted_at IS NOT NULL THEN least(at+_hours*interval ''1 hour'',c.purge_after) ELSE at+_hours*interval ''1 hour'' END WHERE id=c.id; UPDATE public.user_card_drafts SET order_retention_started_at=at,order_purge_after=at+_hours*interval ''1 hour'' WHERE source_card_id=c.id AND user_id=_user_id AND source_session_key=s.session_key;');
EXECUTE d; END $$;