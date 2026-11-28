CREATE FUNCTION public.memory_book_recovery_dependencies(_book uuid,_key text) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE tab text;n integer;total integer:=0;
BEGIN
 FOR tab IN SELECT unnest(ARRAY['memory_book_pages','memory_book_materials','memory_book_designs','memory_book_music_variants','memory_book_page_backgrounds','memory_book_video_jobs','memory_book_storage_operations','media_assets','pvg_projects','pvg_scenes','pvg_videos','pvg_voiceovers','user_greeting_cards','live_card_animations','live_greeting_cards','catalog_backgrounds','catalog_card_variants','memory_book_decorations','music_tracks']) LOOP
 EXECUTE format('SELECT count(*) FROM public.%I t WHERE position($1 in to_jsonb(t)::text)>0 AND COALESCE(to_jsonb(t)->>''book_id'',to_jsonb(t)->>''id'','''')<>$2',tab) INTO n USING _key,_book::text;
 total:=total+n;
 END LOOP;
 SELECT count(*) INTO n FROM public.storage_placements WHERE object_key=_key AND (project_id IS NOT NULL AND project_id<>_book OR user_id IS NOT NULL AND user_id<>(SELECT user_id FROM public.memory_book_projects WHERE id=_book));
 RETURN total+n;
END $$;
REVOKE ALL ON FUNCTION public.memory_book_recovery_dependencies(uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.memory_book_recovery_dependencies(uuid,text) TO service_role;
CREATE FUNCTION public.claim_memory_book_expiration_delete(_book uuid,_token uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE b public.memory_book_projects%ROWTYPE;r public.memory_book_recovery%ROWTYPE;s public.memory_book_recovery_settings%ROWTYPE;deadline timestamptz;
BEGIN
 SELECT * INTO s FROM public.memory_book_recovery_settings WHERE id FOR SHARE;
 SELECT * INTO b FROM public.memory_book_projects WHERE id=_book FOR UPDATE;
 SELECT * INTO r FROM public.memory_book_recovery WHERE book_id=_book FOR UPDATE;
 IF r.book_id IS NULL OR r.state NOT IN('reserve','deleting') OR r.user_id IS DISTINCT FROM b.user_id OR b.status<>'completed' THEN RETURN jsonb_build_object('ok',false,'error','wrong_state'); END IF;
 IF EXISTS(SELECT 1 FROM public.memory_book_recovery_protections WHERE book_id=_book) OR r.protected THEN RETURN jsonb_build_object('ok',false,'error','protected'); END IF;
 IF b.storage_version<>2 OR NOT r.deletion_approved OR NOT EXISTS(SELECT 1 FROM public.memory_book_storage_operations WHERE book_id=_book AND user_id=b.user_id AND stage='cleanup_completed' AND activated_at IS NOT NULL AND (lease_until IS NULL OR lease_until<now())) THEN RETURN jsonb_build_object('ok',false,'error','legacy_protected'); END IF;
 deadline:=public.memory_book_effective_expiration(_book);
 IF deadline IS NULL OR deadline IS DISTINCT FROM r.effective_expires_at OR deadline>now() OR r.reserve_until IS NULL OR r.reserve_until>now() OR r.reserve_until<>deadline+interval '720 hours' THEN RETURN jsonb_build_object('ok',false,'error','valid_storage'); END IF;
 IF EXISTS(SELECT 1 FROM public.memory_book_restorations WHERE book_id=_book AND state='checking' AND lease_until>now()) OR EXISTS(SELECT 1 FROM public.memory_book_auto_renewals WHERE book_id=_book AND enabled AND attempts<3 AND next_attempt_at IS NOT NULL AND cycle_end>=deadline) THEN RETURN jsonb_build_object('ok',false,'error','payment_pending'); END IF;
 IF EXISTS(SELECT 1 FROM public.storage_placements WHERE project_id=_book AND backup_lease_until>now()) THEN RETURN jsonb_build_object('ok',false,'error','storage_busy'); END IF;
 IF EXISTS(SELECT 1 FROM public.storage_platform_state WHERE scope='global' AND mode<>'normal') THEN RETURN jsonb_build_object('ok',false,'error','emergency'); END IF;
 IF NOT r.disposable AND (NOT s.deletion_enabled OR s.deletion_paused) THEN RETURN jsonb_build_object('ok',true,'dry_run',true); END IF;
 IF r.attempts>=6 OR r.next_attempt_at>now() OR (r.lease_until>now() AND r.lease_token IS DISTINCT FROM _token) THEN RETURN jsonb_build_object('ok',false,'error','busy'); END IF;
 UPDATE public.memory_book_recovery SET state='deleting',lease_token=_token,lease_until=now()+interval '10 minutes',updated_at=now() WHERE book_id=_book;
 RETURN jsonb_build_object('ok',true,'user_id',b.user_id,'token',_token);
END $$;
REVOKE ALL ON FUNCTION public.claim_memory_book_expiration_delete(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.claim_memory_book_expiration_delete(uuid,uuid) TO service_role;
CREATE FUNCTION public.finish_memory_book_expiration_delete(_book uuid,_token uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 PERFORM 1 FROM public.memory_book_projects WHERE id=_book FOR UPDATE;
 PERFORM 1 FROM public.memory_book_recovery WHERE book_id=_book AND state='deleting' AND lease_token=_token AND lease_until>now() AND inventory_ready FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 IF EXISTS(SELECT 1 FROM public.memory_book_deletion_objects WHERE book_id=_book AND state NOT IN('verified_absent','protected')) THEN RETURN false; END IF;
 UPDATE public.memory_book_recovery SET state='deleted',deleted_at=now(),lease_token=NULL,lease_until=NULL,last_error=NULL,updated_at=now() WHERE book_id=_book;
 INSERT INTO public.memory_book_recovery_events(book_id,user_id,kind,details) SELECT book_id,user_id,'deleted',jsonb_build_object('objects',inventory) FROM public.memory_book_recovery WHERE book_id=_book;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.finish_memory_book_expiration_delete(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.finish_memory_book_expiration_delete(uuid,uuid) TO service_role;
CREATE FUNCTION public.guard_memory_book_deleting_references() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
DECLARE r record;value text:=to_jsonb(NEW)::text;
BEGIN
 FOR r IN SELECT book_id,user_id,state FROM public.memory_book_recovery WHERE state IN('deleting','deleted','review') FOR SHARE LOOP
 IF position('users/'||r.user_id::text||'/memory-book/'||r.book_id::text||'/' in value)>0 THEN RAISE EXCEPTION 'book_deletion_in_progress'; END IF;
 END LOOP; RETURN NEW;
END $$;
CREATE TRIGGER recovery_page_reference BEFORE INSERT OR UPDATE ON public.memory_book_pages FOR EACH ROW EXECUTE FUNCTION public.guard_memory_book_deleting_references();
CREATE TRIGGER recovery_material_reference BEFORE INSERT OR UPDATE ON public.memory_book_materials FOR EACH ROW EXECUTE FUNCTION public.guard_memory_book_deleting_references();
CREATE TRIGGER recovery_design_reference BEFORE INSERT OR UPDATE ON public.memory_book_designs FOR EACH ROW EXECUTE FUNCTION public.guard_memory_book_deleting_references();
CREATE TRIGGER recovery_media_reference BEFORE INSERT OR UPDATE ON public.media_assets FOR EACH ROW EXECUTE FUNCTION public.guard_memory_book_deleting_references();