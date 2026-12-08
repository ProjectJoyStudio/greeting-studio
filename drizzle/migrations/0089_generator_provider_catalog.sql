CREATE TABLE public.generator_catalog_models (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider text NOT NULL CHECK (provider IN ('Replicate','Runware','Lovable AI','ElevenLabs')),
  model_id text NOT NULL CHECK (char_length(model_id) BETWEEN 2 AND 200),
  name text NOT NULL DEFAULT '' CHECK (char_length(name) <= 200),
  description text CHECK (description IS NULL OR char_length(description) <= 600),
  capabilities text[] NOT NULL DEFAULT '{}',
  capability_source text CHECK (capability_source IS NULL OR char_length(capability_source) <= 80),
  input_fields jsonb,
  output_kind text CHECK (output_kind IS NULL OR output_kind IN ('uri','uri_list','text','other')),
  limits jsonb,
  pricing jsonb,
  origin text NOT NULL DEFAULT 'listing' CHECK (origin IN ('listing','search')),
  provider_status text NOT NULL DEFAULT 'listed' CHECK (provider_status IN ('listed','not_listed','deprecated','retired')),
  provider_status_note text CHECK (provider_status_note IS NULL OR char_length(provider_status_note) <= 300),
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  details_at timestamptz,
  UNIQUE (provider, model_id)
);
COMMENT ON TABLE public.generator_catalog_models IS 'Snapshot of provider model catalogs (metadata only). Discovery never registers or activates a model; registered models live in generator_custom_models.';
GRANT SELECT ON public.generator_catalog_models TO authenticated;
GRANT ALL ON public.generator_catalog_models TO service_role;
ALTER TABLE public.generator_catalog_models ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Admins read generator catalog" ON public.generator_catalog_models FOR SELECT TO authenticated USING (public.is_admin(auth.uid()));

CREATE TABLE public.generator_catalog_sync (
  provider text PRIMARY KEY CHECK (provider IN ('Replicate','Runware','Lovable AI','ElevenLabs')),
  last_attempt_at timestamptz,
  last_success_at timestamptz,
  baseline_at timestamptz,
  last_error text CHECK (last_error IS NULL OR char_length(last_error) <= 500),
  model_count integer NOT NULL DEFAULT 0,
  updated_by uuid
);
COMMENT ON TABLE public.generator_catalog_sync IS 'Per-provider catalog refresh state. A failed refresh keeps the previous snapshot and records the error.';
GRANT SELECT ON public.generator_catalog_sync TO authenticated;
GRANT ALL ON public.generator_catalog_sync TO service_role;
ALTER TABLE public.generator_catalog_sync ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Admins read generator catalog sync" ON public.generator_catalog_sync FOR SELECT TO authenticated USING (public.is_admin(auth.uid()));

CREATE TABLE public.generator_catalog_config (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  enabled boolean NOT NULL DEFAULT false,
  secret text,
  interval_hours integer NOT NULL DEFAULT 24 CHECK (interval_hours BETWEEN 6 AND 720),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid
);
COMMENT ON TABLE public.generator_catalog_config IS 'Service-only: automatic catalog refresh switch, interval and the scheduler Bearer secret. Off by default; no schedule is created by the app.';
GRANT ALL ON public.generator_catalog_config TO service_role;
ALTER TABLE public.generator_catalog_config ENABLE ROW LEVEL SECURITY;
INSERT INTO public.generator_catalog_config (id) VALUES (true);

ALTER TABLE public.generator_custom_models
  ADD COLUMN source text NOT NULL DEFAULT 'manual' CHECK (source IN ('manual','catalog')),
  ADD COLUMN profile jsonb;
COMMENT ON COLUMN public.generator_custom_models.profile IS 'Versioned adapter profile derived from provider metadata (input field mapping). Required by contracts that cannot run from a model ID alone.';