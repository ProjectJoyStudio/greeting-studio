CREATE TABLE public.generator_custom_models (
  key text PRIMARY KEY CHECK (key ~ '^cx_[a-z0-9]{8,40}$'),
  provider text NOT NULL CHECK (provider IN ('Replicate','Runware','Lovable AI','ElevenLabs')),
  model_id text NOT NULL CHECK (char_length(model_id) BETWEEN 3 AND 200),
  display_name text NOT NULL CHECK (char_length(display_name) BETWEEN 1 AND 120),
  capability text NOT NULL CHECK (char_length(capability) BETWEEN 1 AND 60),
  contract text CHECK (contract IS NULL OR char_length(contract) BETWEEN 1 AND 60),
  functions text[] NOT NULL DEFAULT '{}',
  active boolean NOT NULL DEFAULT false,
  provider_cost_usd numeric(12,6) CHECK (provider_cost_usd IS NULL OR provider_cost_usd >= 0),
  retired_at timestamptz,
  created_by uuid,
  updated_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT generator_custom_models_active_needs_contract CHECK (NOT active OR (contract IS NOT NULL AND retired_at IS NULL)),
  CONSTRAINT generator_custom_models_draft_unassigned CHECK (contract IS NOT NULL OR cardinality(functions) = 0)
);
COMMENT ON TABLE public.generator_custom_models IS 'Administrator-added AI models. Written only by the server after a Super Admin check; merged into the generator registry at runtime.';
GRANT SELECT ON public.generator_custom_models TO authenticated;
GRANT ALL ON public.generator_custom_models TO service_role;
ALTER TABLE public.generator_custom_models ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Admins read custom generator models" ON public.generator_custom_models FOR SELECT TO authenticated USING (public.is_admin(auth.uid()));