ALTER TABLE public.music_runtime_state ADD COLUMN IF NOT EXISTS processing_lease_token uuid, ADD COLUMN IF NOT EXISTS processing_lease_until timestamptz, ADD COLUMN IF NOT EXISTS pause_reason text;
CREATE OR REPLACE FUNCTION public.claim_music_queue(_token uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$ BEGIN
UPDATE public.music_runtime_state SET processing_lease_token=_token,processing_lease_until=now()+interval '10 minutes' WHERE id AND (processing_lease_until IS NULL OR processing_lease_until<now());RETURN FOUND;END $$;
REVOKE ALL ON FUNCTION public.claim_music_queue(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.claim_music_queue(uuid) TO service_role;
CREATE OR REPLACE FUNCTION public.publish_music_operation_draft(_actor uuid,_draft_id uuid,_title text,_category text,_rights boolean) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$ DECLARE d public.admin_music_drafts%ROWTYPE;m public.music_generation_operations%ROWTYPE;t uuid;n integer;BEGIN
IF NOT public.is_editor_or_above(_actor) THEN RAISE EXCEPTION 'forbidden';END IF;
SELECT * INTO d FROM public.admin_music_drafts WHERE id=_draft_id FOR UPDATE;
IF NOT FOUND OR d.discarded_at IS NOT NULL THEN RAISE EXCEPTION 'music_draft_unavailable';END IF;
IF d.published_track_id IS NOT NULL THEN RETURN d.published_track_id;END IF;
IF d.music_operation_id IS NOT NULL THEN
 SELECT * INTO m FROM public.music_generation_operations WHERE id=d.music_operation_id;
 IF NOT FOUND OR m.origin<>'admin' OR m.order_id IS NOT NULL OR m.status<>'succeeded' OR NOT coalesce(_rights,false) OR m.storage_bucket IS DISTINCT FROM d.bucket OR m.storage_path IS DISTINCT FROM d.path OR d.bucket<>'r2' OR d.path NOT LIKE 'system/music/%' THEN RAISE EXCEPTION 'music_publication_not_permitted';END IF;
END IF;
PERFORM pg_advisory_xact_lock(hashtext('music-library-publication'));
SELECT coalesce(max(sort_order),0)+1 INTO n FROM public.music_tracks;
INSERT INTO public.music_tracks(title,category,storage_bucket,storage_path,duration_seconds,sort_order) VALUES(coalesce(nullif(_title,''),d.title),coalesce(nullif(_category,''),d.category),d.bucket,d.path,d.duration_seconds,n) RETURNING id INTO t;
UPDATE public.admin_music_drafts SET published_track_id=t,distribution_rights_confirmed_at=CASE WHEN d.music_operation_id IS NOT NULL THEN now() ELSE distribution_rights_confirmed_at END WHERE id=d.id;
INSERT INTO public.admin_audit_log(actor_user_id,action,entity_type,entity_id,new_data) VALUES(_actor,'music.draft_published','music_track',t::text,jsonb_build_object('draft_id',d.id,'operation_id',d.music_operation_id,'distribution_rights_confirmed',_rights));RETURN t;END $$;
REVOKE ALL ON FUNCTION public.publish_music_operation_draft(uuid,uuid,text,text,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.publish_music_operation_draft(uuid,uuid,text,text,boolean) TO service_role;
CREATE OR REPLACE FUNCTION public.freeze_create_card_order_backup(_key text) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$ DECLARE s public.user_card_attempt_sessions%ROWTYPE;n integer;BEGIN
SELECT * INTO s FROM public.user_card_attempt_sessions WHERE _key LIKE 'users/'||user_id::text||'/standard-card/'||id::text||'/%' FOR UPDATE;
IF NOT FOUND OR _key LIKE '%..%' OR s.completed_at IS NULL OR s.closed_at IS NULL OR s.purge_after IS NULL OR s.purge_after>now() THEN RETURN false;END IF;
IF EXISTS(SELECT 1 FROM public.music_generation_operations WHERE order_id=s.id AND status NOT IN ('succeeded','failed')) OR EXISTS(SELECT 1 FROM public.create_card_mp4_jobs WHERE order_id=s.id AND status NOT IN ('ready','failed','delivered')) THEN RETURN false;END IF;
IF public.cleanup_object_reference_count('r2',_key,'card_order_media',s.id)>0 THEN RETURN false;END IF;
PERFORM id FROM public.storage_placements WHERE object_key=_key ORDER BY id FOR UPDATE;
IF EXISTS(SELECT 1 FROM public.storage_placements WHERE object_key=_key AND (status='copying' OR backup_lease_until>now())) THEN RETURN false;END IF;
INSERT INTO public.storage_placements(object_key,provider,role,status) VALUES(_key,'r2','primary','deleting') ON CONFLICT(object_key,provider) DO NOTHING;
INSERT INTO public.storage_placements(object_key,provider,role,status) VALUES(_key,'b2','backup','deleting') ON CONFLICT(object_key,provider) DO NOTHING;
UPDATE public.storage_placements SET status='deleting',updated_at=now() WHERE object_key=_key;GET DIAGNOSTICS n=ROW_COUNT;RETURN n>0;END $$;
CREATE OR REPLACE FUNCTION public.list_due_card_order_media() RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
SELECT s.id FROM public.user_card_attempt_sessions s WHERE s.closed_at IS NOT NULL AND s.completed_at IS NOT NULL AND s.purge_after<=now() AND s.music_files_deleted_at IS NULL AND (EXISTS(SELECT 1 FROM public.music_generation_operations m WHERE m.order_id=s.id) OR EXISTS(SELECT 1 FROM public.create_card_mp4_jobs j WHERE j.order_id=s.id)) ORDER BY s.purge_after LIMIT 100
$$;
REVOKE ALL ON FUNCTION public.list_due_card_order_media() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.list_due_card_order_media() TO service_role;