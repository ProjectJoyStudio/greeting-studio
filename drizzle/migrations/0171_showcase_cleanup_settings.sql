ALTER TABLE public.showcase_cleanup_config
  ADD COLUMN retention_days integer CHECK (retention_days BETWEEN 1 AND 3650),
  ADD COLUMN updated_by uuid;
ALTER TABLE public.showcase_cleanup_config
  ADD CONSTRAINT showcase_cleanup_needs_retention CHECK (NOT cleanup_enabled OR retention_days IS NOT NULL);

-- A newly retired file gets its scheduled date from the configured period; no period, no date.
CREATE FUNCTION public.showcase_retired_file_deadline() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
DECLARE days integer;
BEGIN
 SELECT retention_days INTO days FROM public.showcase_cleanup_config WHERE id;
 NEW.purge_after := CASE WHEN days IS NULL THEN NULL ELSE NEW.retired_at + make_interval(days => days) END;
 RETURN NEW;
END $$;
CREATE TRIGGER showcase_retired_file_deadline BEFORE INSERT ON public.showcase_retired_files FOR EACH ROW EXECUTE FUNCTION public.showcase_retired_file_deadline();

CREATE FUNCTION public.admin_save_showcase_cleanup(_actor uuid, _enabled boolean, _retention_days integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE before public.showcase_cleanup_config%ROWTYPE; after public.showcase_cleanup_config%ROWTYPE;
BEGIN
 IF _actor IS NULL OR NOT public.is_super_admin(_actor) THEN RAISE EXCEPTION 'forbidden'; END IF;
 IF _enabled IS NULL THEN RAISE EXCEPTION 'bad_request'; END IF;
 IF _retention_days IS NOT NULL AND (_retention_days < 1 OR _retention_days > 3650) THEN RAISE EXCEPTION 'bad_retention'; END IF;
 IF _enabled AND _retention_days IS NULL THEN RAISE EXCEPTION 'retention_required'; END IF;
 SELECT * INTO before FROM public.showcase_cleanup_config WHERE id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'config_missing'; END IF;
 UPDATE public.showcase_cleanup_config
   SET cleanup_enabled = _enabled, retention_days = _retention_days, updated_at = now(), updated_by = _actor
   WHERE id RETURNING * INTO after;
 -- The scheduled date always follows the original retirement date, never the day of the change.
 UPDATE public.showcase_retired_files
   SET purge_after = CASE WHEN _retention_days IS NULL THEN NULL ELSE retired_at + make_interval(days => _retention_days) END
   WHERE permanently_deleted_at IS NULL;
 INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
 VALUES (_actor, 'showcase_cleanup.settings_saved', 'showcase_cleanup_config', 'global',
   jsonb_build_object('cleanup_enabled', before.cleanup_enabled, 'retention_days', before.retention_days),
   jsonb_build_object('cleanup_enabled', after.cleanup_enabled, 'retention_days', after.retention_days));
 RETURN jsonb_build_object('cleanup_enabled', after.cleanup_enabled, 'retention_days', after.retention_days, 'updated_at', after.updated_at);
END $$;
REVOKE ALL ON FUNCTION public.admin_save_showcase_cleanup(uuid, boolean, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_save_showcase_cleanup(uuid, boolean, integer) TO service_role;