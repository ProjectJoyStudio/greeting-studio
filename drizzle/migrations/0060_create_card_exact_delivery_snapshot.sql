ALTER TABLE public.user_card_attempt_sessions ADD COLUMN IF NOT EXISTS delivery_snapshot jsonb;
ALTER TABLE public.create_card_mp4_jobs ADD COLUMN IF NOT EXISTS output_receipt jsonb;
ALTER TABLE public.music_runtime_state ADD COLUMN IF NOT EXISTS rate_limit_count integer NOT NULL DEFAULT 0;
CREATE OR REPLACE FUNCTION public.reserve_create_card_png(_user_id uuid,_order_id uuid,_card_id uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$ DECLARE s public.user_card_attempt_sessions%ROWTYPE;c public.user_greeting_cards%ROWTYPE;v jsonb;BEGIN
SELECT * INTO s FROM public.user_card_attempt_sessions WHERE id=_order_id AND user_id=_user_id FOR UPDATE;
IF NOT FOUND OR s.closed_at IS NOT NULL THEN RAISE EXCEPTION 'order_not_open';END IF;
IF s.delivery_snapshot IS NOT NULL THEN IF s.delivery_snapshot->>'cardId' IS DISTINCT FROM _card_id::text THEN RAISE EXCEPTION 'final_delivery_locked';END IF;RETURN s.delivery_snapshot;END IF;
IF EXISTS(SELECT 1 FROM public.create_card_music_selections WHERE order_id=s.id AND mode<>'none') OR EXISTS(SELECT 1 FROM public.create_card_mp4_jobs WHERE order_id=s.id AND status<>'failed') THEN RAISE EXCEPTION 'card_mp4_delivery_required';END IF;
SELECT * INTO c FROM public.user_greeting_cards WHERE id=_card_id AND user_id=_user_id AND attempt_session_key=s.session_key AND deleted_at IS NULL AND permanently_deleted_at IS NULL FOR UPDATE;
IF NOT FOUND OR c.final_storage_path IS NULL THEN RAISE EXCEPTION 'final_card_image_required';END IF;
v:=jsonb_build_object('cardId',c.id,'bucket',c.final_storage_bucket,'path',c.final_storage_path,'format','image/png');
UPDATE public.user_card_attempt_sessions SET delivery_snapshot=v,updated_at=now() WHERE id=s.id;RETURN v;END $$;
REVOKE ALL ON FUNCTION public.reserve_create_card_png(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_create_card_png(uuid,uuid,uuid) TO service_role;
DO $$ DECLARE d text;BEGIN
SELECT pg_get_functiondef('public.complete_create_card_delivery(uuid,uuid,uuid,text,text,uuid,numeric)'::regprocedure) INTO d;
d:=replace(d,'OR EXISTS(SELECT 1 FROM public.create_card_mp4_jobs WHERE order_id=s.id) THEN','OR EXISTS(SELECT 1 FROM public.create_card_mp4_jobs WHERE order_id=s.id AND status<>''failed'') THEN');
d:=replace(d,' b:=c.final_storage_bucket;p:=c.final_storage_path;', E' IF s.delivery_snapshot IS NOT NULL AND s.delivery_snapshot->>''cardId'' IS DISTINCT FROM c.id::text THEN RAISE EXCEPTION ''final_delivery_locked'';END IF;\n b:=coalesce(s.delivery_snapshot->>''bucket'',c.final_storage_bucket);p:=coalesce(s.delivery_snapshot->>''path'',c.final_storage_path);');
EXECUTE d;END $$;