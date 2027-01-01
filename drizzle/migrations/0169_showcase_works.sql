CREATE TABLE public.showcase_works (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 category text NOT NULL CHECK (category IN ('cards','animated','video','memory-book')),
 title_translations jsonb NOT NULL DEFAULT '{}'::jsonb,
 storage_path text,
 content_type text,
 file_name text,
 file_size bigint,
 published boolean NOT NULL DEFAULT false,
 sort_order integer NOT NULL DEFAULT 0,
 source_kind text NOT NULL DEFAULT 'official' CHECK (source_kind IN ('official','customer')),
 permission_note text,
 permission_recorded_at timestamptz,
 permission_recorded_by uuid,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 deleted_at timestamptz
);
GRANT SELECT ON public.showcase_works TO authenticated;
GRANT ALL ON public.showcase_works TO service_role;
ALTER TABLE public.showcase_works ENABLE ROW LEVEL SECURITY;
CREATE POLICY showcase_super_read ON public.showcase_works FOR SELECT TO authenticated USING ((select public.is_super_admin((select auth.uid()))));
CREATE INDEX showcase_works_category_order_idx ON public.showcase_works(category,sort_order,id);
CREATE INDEX showcase_works_public_order_idx ON public.showcase_works(published,sort_order,id) WHERE deleted_at IS NULL;
CREATE FUNCTION public.showcase_work_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
BEGIN
 NEW.updated_at := now();
 IF NEW.published AND (NEW.deleted_at IS NOT NULL OR NEW.storage_path IS NULL OR NEW.content_type IS NULL OR NEW.storage_path NOT LIKE 'system/other/site/showcase/' || NEW.id::text || '/%' OR (NEW.source_kind='customer' AND (nullif(btrim(NEW.permission_note),'') IS NULL OR NEW.permission_recorded_at IS NULL OR NEW.permission_recorded_by IS NULL))) THEN
 RAISE EXCEPTION 'showcase_not_publishable';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER showcase_work_guard BEFORE INSERT OR UPDATE ON public.showcase_works FOR EACH ROW EXECUTE FUNCTION public.showcase_work_guard();