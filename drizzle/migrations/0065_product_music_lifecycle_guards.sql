ALTER TABLE public.live_card_attempt_sessions ADD COLUMN music_files_deleted_at timestamptz;
ALTER TABLE public.cleanup_operations DROP CONSTRAINT cleanup_operations_entity_type_check;
ALTER TABLE public.cleanup_operations ADD CONSTRAINT cleanup_operations_entity_type_check CHECK(entity_type IN ('card','card_draft','card_order_media','live_order_music','live_card','live_animation','pvg_project'));
CREATE OR REPLACE FUNCTION public.live_music_retention_state(_user uuid,_order uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$ DECLARE s public.live_card_attempt_sessions%ROWTYPE; at timestamptz;deadline timestamptz;BEGIN
SELECT * INTO s FROM public.live_card_attempt_sessions WHERE id=_order AND user_id=_user;IF NOT FOUND THEN RAISE EXCEPTION 'order_not_found';END IF;
IF NOT EXISTS(SELECT 1 FROM public.live_card_animations WHERE user_id=_user AND session_id=s.session_key) OR EXISTS(SELECT 1 FROM public.live_card_animations WHERE user_id=_user AND session_id=s.session_key AND (purge_after IS NULL OR (delivered_at IS NULL AND deleted_at IS NULL))) THEN RETURN jsonb_build_object('deadline',NULL,'startedAt',NULL,'blocked',true);END IF;
SELECT min(coalesce(delivered_at,deleted_at)),max(purge_after) INTO at,deadline FROM public.live_card_animations WHERE user_id=_user AND session_id=s.session_key;
RETURN jsonb_build_object('deadline',deadline,'startedAt',at,'blocked',EXISTS(SELECT 1 FROM public.live_card_animations WHERE user_id=_user AND session_id=s.session_key AND (is_shared OR (scheduled_send_at>now() AND delivery_status<>'sent'))));END $$;
REVOKE ALL ON FUNCTION public.live_music_retention_state(uuid,uuid) FROM PUBLIC,anon,authenticated;GRANT EXECUTE ON FUNCTION public.live_music_retention_state(uuid,uuid) TO service_role;
CREATE OR REPLACE FUNCTION public.list_due_live_order_music() RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
SELECT s.id FROM public.live_card_attempt_sessions s WHERE s.music_files_deleted_at IS NULL AND EXISTS(SELECT 1 FROM public.music_generation_operations m WHERE m.product='live_cards' AND m.product_order_id=s.id AND m.origin='customer') AND (public.live_music_retention_state(s.user_id,s.id)->>'deadline')::timestamptz<=now() AND NOT coalesce((public.live_music_retention_state(s.user_id,s.id)->>'blocked')::boolean,true) LIMIT 100 $$;
REVOKE ALL ON FUNCTION public.list_due_live_order_music() FROM PUBLIC,anon,authenticated;GRANT EXECUTE ON FUNCTION public.list_due_live_order_music() TO service_role;
CREATE OR REPLACE FUNCTION public.select_product_music_generation(_user uuid,_product text,_order uuid,_operation uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$ DECLARE m public.music_generation_operations%ROWTYPE;BEGIN
IF _product NOT IN ('live_cards','memory_book') OR (public.music_order_state(_user,_product,_order)->>'closed')::boolean THEN RAISE EXCEPTION 'order_not_open';END IF;
SELECT * INTO m FROM public.music_generation_operations WHERE id=_operation AND owner_user_id=_user AND product=_product AND product_order_id=_order AND origin='customer' AND status='succeeded' AND files_deleted_at IS NULL;
IF NOT FOUND OR m.storage_bucket<>'r2' OR m.storage_path IS NULL THEN RAISE EXCEPTION 'music_generation_unavailable';END IF;
IF _product='memory_book' THEN
 PERFORM id FROM public.memory_book_projects WHERE id=_order AND user_id=_user AND status<>'completed' FOR UPDATE;IF NOT FOUND THEN RAISE EXCEPTION 'order_not_open';END IF;
 IF NOT EXISTS(SELECT 1 FROM public.memory_book_music_variants WHERE id=m.id AND book_id=_order AND user_id=_user AND music_operation_id=m.id) THEN RAISE EXCEPTION 'music_variant_unavailable';END IF;
 UPDATE public.memory_book_projects SET music_source='created',music_variant_id=m.id,music_track_id=NULL,updated_at=now() WHERE id=_order AND user_id=_user;
END IF;
INSERT INTO public.product_music_preferences(product,order_id,owner_user_id,selected_generation_id) VALUES(_product,_order,_user,m.id) ON CONFLICT(product,order_id) DO UPDATE SET selected_generation_id=m.id,updated_at=now();END $$;
DO $$ DECLARE d text;BEGIN
SELECT pg_get_functiondef('public.music_order_state(uuid,text,uuid)'::regprocedure) INTO d;
d:=replace(d,'(SELECT min(purge_after) FROM public.live_card_animations WHERE user_id=_user AND session_id=r.session_key)','(public.live_music_retention_state(_user,_order)->>''deadline'')::timestamptz');
d:=replace(d,'r.status<>''working'' AND r.status<>''draft'' AND r.status<>''active'' AND r.status<>''in_progress''','r.status=''completed''');EXECUTE d;
SELECT pg_get_functiondef('public.cleanup_object_reference_count(text,text,text,uuid)'::regprocedure) INTO d;
d:=replace(d,'NOT (_entity_type=''card_order_media'' AND m.order_id=_entity_id AND m.origin=''customer'')','NOT ((_entity_type=''card_order_media'' AND m.order_id=_entity_id AND m.origin=''customer'') OR (_entity_type=''live_order_music'' AND m.product=''live_cards'' AND m.product_order_id=_entity_id AND m.origin=''customer''))');
IF d NOT LIKE '%live_order_music%' THEN RAISE EXCEPTION 'reference_function_shape_changed';END IF;EXECUTE d;END $$;
CREATE OR REPLACE FUNCTION public.freeze_live_order_music_backup(_key text) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$ DECLARE s public.live_card_attempt_sessions%ROWTYPE;state jsonb;BEGIN
SELECT * INTO s FROM public.live_card_attempt_sessions WHERE _key LIKE 'users/'||user_id::text||'/live-card/'||id::text||'/source/music-%' FOR UPDATE;
IF NOT FOUND OR _key LIKE '%..%' THEN RETURN false;END IF;state:=public.live_music_retention_state(s.user_id,s.id);
IF (state->>'deadline') IS NULL OR (state->>'deadline')::timestamptz>now() OR coalesce((state->>'blocked')::boolean,true) THEN RETURN false;END IF;
IF EXISTS(SELECT 1 FROM public.music_generation_operations WHERE product='live_cards' AND product_order_id=s.id AND status NOT IN ('succeeded','failed')) OR public.cleanup_object_reference_count('r2',_key,'live_order_music',s.id)>0 THEN RETURN false;END IF;
PERFORM id FROM public.storage_placements WHERE object_key=_key ORDER BY id FOR UPDATE;IF EXISTS(SELECT 1 FROM public.storage_placements WHERE object_key=_key AND (status='copying' OR backup_lease_until>now())) THEN RETURN false;END IF;
INSERT INTO public.storage_placements(object_key,provider,role,status) VALUES(_key,'r2','primary','deleting'),(_key,'b2','backup','deleting') ON CONFLICT(object_key,provider) DO NOTHING;
UPDATE public.storage_placements SET status='deleting',updated_at=now() WHERE object_key=_key;RETURN true;END $$;
REVOKE ALL ON FUNCTION public.freeze_live_order_music_backup(text) FROM PUBLIC,anon,authenticated;GRANT EXECUTE ON FUNCTION public.freeze_live_order_music_backup(text) TO service_role;