CREATE TABLE public.catalog_template_cleanup_config (
 id boolean PRIMARY KEY DEFAULT true CHECK (id),
 cleanup_enabled boolean NOT NULL DEFAULT false
);
GRANT ALL ON public.catalog_template_cleanup_config TO service_role;
ALTER TABLE public.catalog_template_cleanup_config ENABLE ROW LEVEL SECURITY;
INSERT INTO public.catalog_template_cleanup_config(id, cleanup_enabled) VALUES (true, false);
CREATE INDEX catalog_template_retired_files_due_idx ON public.catalog_template_retired_files(purge_after,id) WHERE permanently_deleted_at IS NULL;
CREATE INDEX catalog_editable_templates_image_ref_idx ON public.catalog_editable_templates(image_path) WHERE deleted_at IS NULL;
CREATE INDEX catalog_editable_templates_thumb_ref_idx ON public.catalog_editable_templates(thumb_path) WHERE deleted_at IS NULL;
ALTER TABLE public.cleanup_operations DROP CONSTRAINT cleanup_operations_entity_type_check;
ALTER TABLE public.cleanup_operations ADD CONSTRAINT cleanup_operations_entity_type_check CHECK (entity_type = ANY (ARRAY['card','card_draft','card_order_media','live_order_music','live_order','live_card','live_animation','pvg_project','showcase_file','template_file']));
COMMENT ON TABLE public.catalog_template_cleanup_config IS 'Unused editable-template file cleanup remains off until separate owner authorization. No application setter or separate scheduler.';