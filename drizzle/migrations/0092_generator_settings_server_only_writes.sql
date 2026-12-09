CREATE POLICY "Generator settings are written by the server only (insert)"
  ON public.app_settings AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (key <> 'generator_control');

CREATE POLICY "Generator settings are written by the server only (update)"
  ON public.app_settings AS RESTRICTIVE FOR UPDATE TO authenticated
  USING (key <> 'generator_control')
  WITH CHECK (key <> 'generator_control');

CREATE POLICY "Generator settings are written by the server only (delete)"
  ON public.app_settings AS RESTRICTIVE FOR DELETE TO authenticated
  USING (key <> 'generator_control');