CREATE TABLE public.storage_product_routing (
  product text PRIMARY KEY CHECK (product IN ('create_card','live_card','pvg')),
  mode text NOT NULL DEFAULT 'legacy' CHECK (mode IN ('legacy','r2')),
  updated_by uuid,
  reason text,
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.storage_product_routing TO service_role;
ALTER TABLE public.storage_product_routing ENABLE ROW LEVEL SECURITY;
INSERT INTO public.storage_product_routing(product, mode, reason) VALUES
 ('create_card','legacy','initial: new-file R2 routing not activated'),
 ('live_card','legacy','initial: new-file R2 routing not activated'),
 ('pvg','legacy','initial: new-file R2 routing not activated');
COMMENT ON TABLE public.storage_product_routing IS 'Service-only: storage provider for NEW customer files per product. Each file records its own provider in its bucket column (r2 = R2 primary); switching mode never touches existing files.';