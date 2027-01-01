ALTER TABLE public.showcase_works
  ADD COLUMN cover_storage_path text,
  ADD COLUMN cover_content_type text,
  ADD COLUMN cover_file_name text,
  ADD COLUMN cover_file_size bigint;

CREATE OR REPLACE FUNCTION public.showcase_work_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
BEGIN
 NEW.updated_at := now();
 IF NEW.cover_storage_path IS NOT NULL AND (NOT starts_with(NEW.cover_storage_path, 'system/other/site/showcase/' || NEW.id::text || '/') OR NEW.cover_content_type IS NULL OR NOT starts_with(NEW.cover_content_type, 'image/')) THEN
 RAISE EXCEPTION 'showcase_bad_cover';
 END IF;
 IF NEW.published AND (NEW.deleted_at IS NOT NULL OR NEW.storage_path IS NULL OR NEW.content_type IS NULL OR NEW.storage_path NOT LIKE 'system/other/site/showcase/' || NEW.id::text || '/%' OR (NEW.source_kind='customer' AND (nullif(btrim(NEW.permission_note),'') IS NULL OR NEW.permission_recorded_at IS NULL OR NEW.permission_recorded_by IS NULL))) THEN
 RAISE EXCEPTION 'showcase_not_publishable';
 END IF;
 RETURN NEW;
END $$;

-- Files a Showcase work no longer uses. purge_after stays NULL until the owner
-- authorizes removal, so the verified cleanup never lists them before that.
CREATE TABLE public.showcase_retired_files (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 work_id uuid NOT NULL REFERENCES public.showcase_works(id),
 role text NOT NULL CHECK (role IN ('media','cover')),
 storage_path text NOT NULL UNIQUE,
 content_type text,
 reason text NOT NULL CHECK (reason IN ('replaced','removed','work_deleted')),
 retired_at timestamptz NOT NULL DEFAULT now(),
 purge_after timestamptz,
 permanently_deleted_at timestamptz,
 CHECK (starts_with(storage_path, 'system/other/site/showcase/' || work_id::text || '/'))
);
CREATE INDEX showcase_retired_files_work_idx ON public.showcase_retired_files(work_id);
CREATE INDEX showcase_retired_files_due_idx ON public.showcase_retired_files(purge_after) WHERE permanently_deleted_at IS NULL;
GRANT ALL ON public.showcase_retired_files TO service_role;
ALTER TABLE public.showcase_retired_files ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.showcase_cleanup_config (
 id boolean PRIMARY KEY DEFAULT true CHECK (id),
 cleanup_enabled boolean NOT NULL DEFAULT false,
 updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.showcase_cleanup_config TO service_role;
ALTER TABLE public.showcase_cleanup_config ENABLE ROW LEVEL SECURITY;
INSERT INTO public.showcase_cleanup_config (id) VALUES (true);

-- Records the previous file in the same transaction that stops using it, so a
-- failed replacement (no row change) never retires anything.
CREATE FUNCTION public.showcase_retire_files() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
DECLARE prefix text := 'system/other/site/showcase/' || OLD.id::text || '/';
BEGIN
 IF OLD.storage_path IS NOT NULL AND starts_with(OLD.storage_path, prefix)
    AND (NEW.deleted_at IS NOT NULL OR NEW.storage_path IS DISTINCT FROM OLD.storage_path)
    AND OLD.storage_path IS DISTINCT FROM NEW.cover_storage_path THEN
  INSERT INTO public.showcase_retired_files (work_id, role, storage_path, content_type, reason)
  VALUES (OLD.id, 'media', OLD.storage_path, OLD.content_type,
    CASE WHEN NEW.deleted_at IS NOT NULL THEN 'work_deleted' WHEN NEW.storage_path IS NULL THEN 'removed' ELSE 'replaced' END)
  ON CONFLICT (storage_path) DO NOTHING;
 END IF;
 IF OLD.cover_storage_path IS NOT NULL AND starts_with(OLD.cover_storage_path, prefix)
    AND (NEW.deleted_at IS NOT NULL OR NEW.cover_storage_path IS DISTINCT FROM OLD.cover_storage_path)
    AND OLD.cover_storage_path IS DISTINCT FROM NEW.storage_path THEN
  INSERT INTO public.showcase_retired_files (work_id, role, storage_path, content_type, reason)
  VALUES (OLD.id, 'cover', OLD.cover_storage_path, OLD.cover_content_type,
    CASE WHEN NEW.deleted_at IS NOT NULL THEN 'work_deleted' WHEN NEW.cover_storage_path IS NULL THEN 'removed' ELSE 'replaced' END)
  ON CONFLICT (storage_path) DO NOTHING;
 END IF;
 RETURN NULL;
END $$;
CREATE TRIGGER showcase_retire_files AFTER UPDATE ON public.showcase_works FOR EACH ROW EXECUTE FUNCTION public.showcase_retire_files();

ALTER TABLE public.cleanup_operations DROP CONSTRAINT cleanup_operations_entity_type_check;
ALTER TABLE public.cleanup_operations ADD CONSTRAINT cleanup_operations_entity_type_check
  CHECK (entity_type = ANY (ARRAY['card','card_draft','card_order_media','live_order_music','live_order','live_card','live_animation','pvg_project','showcase_file']));