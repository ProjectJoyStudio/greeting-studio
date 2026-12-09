ALTER TABLE public.pvg_dispatch_config
  ADD COLUMN IF NOT EXISTS pvg_new_cleanup_enabled boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.pvg_dispatch_config.pvg_new_cleanup_enabled IS
  'Owner safety switch. While false, the newly added automatic PVG file removals (postponed removals, retries and orphan tidy-up of temporary listening recordings, film sound in order cleanup) do not run. Turned on only by explicit owner authorization.';