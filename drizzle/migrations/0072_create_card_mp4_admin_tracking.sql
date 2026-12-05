ALTER TABLE public.create_card_mp4_jobs ADD COLUMN IF NOT EXISTS submitted_at timestamptz, ADD COLUMN IF NOT EXISTS completed_at timestamptz, ADD COLUMN IF NOT EXISTS provider_execution_ms bigint, ADD COLUMN IF NOT EXISTS provider_delay_ms bigint, ADD COLUMN IF NOT EXISTS cost_usd numeric;
CREATE OR REPLACE FUNCTION public.admin_set_card_mp4_submissions(_enabled boolean) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$ DECLARE before_value boolean; BEGIN
IF NOT (public.has_role(auth.uid(),'admin') OR public.has_role(auth.uid(),'super_admin')) THEN RAISE EXCEPTION 'forbidden'; END IF;
SELECT mp4_enabled INTO before_value FROM public.music_runtime_state WHERE id FOR UPDATE;
UPDATE public.music_runtime_state SET mp4_enabled=_enabled WHERE id;
INSERT INTO public.admin_audit_log(actor_user_id,action,entity_type,entity_id,previous_data,new_data) VALUES(auth.uid(),'music.mp4_submissions_set','music_runtime_state','global',jsonb_build_object('mp4_enabled',before_value),jsonb_build_object('mp4_enabled',_enabled)); END $$;
REVOKE ALL ON FUNCTION public.admin_set_card_mp4_submissions(boolean) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.admin_set_card_mp4_submissions(boolean) TO authenticated,service_role;