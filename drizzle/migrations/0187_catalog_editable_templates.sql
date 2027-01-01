CREATE TABLE public.catalog_editable_templates (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 names jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(names) = 'object'),
 source_language text NOT NULL DEFAULT 'en' CHECK (source_language IN ('en','ru','uk','pl','de','fr')),
 category_id uuid REFERENCES public.catalog_categories(id),
 display_order integer NOT NULL DEFAULT 0,
 status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published','hidden')),
 allow_downloading boolean NOT NULL DEFAULT true,
 allow_sharing boolean NOT NULL DEFAULT true,
 image_path text,
 image_content_type text,
 image_file_name text,
 image_file_size bigint,
 image_width integer,
 image_height integer,
 thumb_path text,
 thumb_width integer,
 thumb_height integer,
 thumb_file_size bigint,
 created_by uuid,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 deleted_at timestamptz
);
CREATE INDEX catalog_editable_templates_public_idx ON public.catalog_editable_templates(display_order, created_at DESC, id) WHERE status = 'published' AND deleted_at IS NULL;
CREATE INDEX catalog_editable_templates_admin_idx ON public.catalog_editable_templates(display_order, created_at DESC, id) WHERE deleted_at IS NULL;
GRANT ALL ON public.catalog_editable_templates TO service_role;
ALTER TABLE public.catalog_editable_templates ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION public.catalog_editable_template_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
DECLARE prefix text := 'system/other/site/templates/' || NEW.id::text || '/';
BEGIN
 NEW.updated_at := now();
 IF NEW.image_path IS NOT NULL AND (NOT starts_with(NEW.image_path, prefix) OR NEW.image_content_type IS NULL OR NOT starts_with(NEW.image_content_type, 'image/')
    OR coalesce(NEW.image_width,0) < 1 OR coalesce(NEW.image_height,0) < 1) THEN
  RAISE EXCEPTION 'template_bad_image';
 END IF;
 IF NEW.thumb_path IS NOT NULL AND (NEW.image_path IS NULL OR NOT starts_with(NEW.thumb_path, prefix) OR NEW.thumb_path = NEW.image_path
    OR coalesce(NEW.thumb_width,0) < 1 OR coalesce(NEW.thumb_height,0) < 1 OR greatest(NEW.thumb_width, NEW.thumb_height) > 400
    OR coalesce(NEW.thumb_file_size,0) < 1 OR NEW.thumb_file_size > 204800) THEN
  RAISE EXCEPTION 'template_bad_thumbnail';
 END IF;
 IF NEW.deleted_at IS NOT NULL AND NEW.status = 'published' THEN NEW.status := 'hidden'; END IF;
 IF NEW.status = 'published' AND NEW.image_path IS NULL THEN RAISE EXCEPTION 'template_image_required'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER catalog_editable_template_guard BEFORE INSERT OR UPDATE ON public.catalog_editable_templates FOR EACH ROW EXECUTE FUNCTION public.catalog_editable_template_guard();

-- Files a template no longer uses. purge_after stays NULL until the owner
-- authorizes removal; nothing reads this table to delete anything.
CREATE TABLE public.catalog_template_retired_files (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 template_id uuid NOT NULL REFERENCES public.catalog_editable_templates(id),
 role text NOT NULL CHECK (role IN ('image','thumbnail')),
 storage_path text NOT NULL UNIQUE,
 content_type text,
 reason text NOT NULL CHECK (reason IN ('replaced','removed','template_deleted')),
 retired_at timestamptz NOT NULL DEFAULT now(),
 purge_after timestamptz,
 permanently_deleted_at timestamptz,
 CHECK (starts_with(storage_path, 'system/other/site/templates/' || template_id::text || '/'))
);
CREATE INDEX catalog_template_retired_files_template_idx ON public.catalog_template_retired_files(template_id);
GRANT ALL ON public.catalog_template_retired_files TO service_role;
ALTER TABLE public.catalog_template_retired_files ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION public.catalog_template_retire_files() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
DECLARE why text := CASE WHEN NEW.deleted_at IS NOT NULL THEN 'template_deleted' ELSE 'replaced' END;
BEGIN
 IF OLD.image_path IS NOT NULL AND (NEW.deleted_at IS NOT NULL OR NEW.image_path IS DISTINCT FROM OLD.image_path) THEN
  INSERT INTO public.catalog_template_retired_files(template_id, role, storage_path, content_type, reason)
  VALUES (OLD.id, 'image', OLD.image_path, OLD.image_content_type, CASE WHEN NEW.deleted_at IS NULL AND NEW.image_path IS NULL THEN 'removed' ELSE why END)
  ON CONFLICT (storage_path) DO NOTHING;
 END IF;
 IF OLD.thumb_path IS NOT NULL AND (NEW.deleted_at IS NOT NULL OR NEW.thumb_path IS DISTINCT FROM OLD.thumb_path) THEN
  INSERT INTO public.catalog_template_retired_files(template_id, role, storage_path, content_type, reason)
  VALUES (OLD.id, 'thumbnail', OLD.thumb_path, 'image/webp', CASE WHEN NEW.deleted_at IS NULL AND NEW.thumb_path IS NULL THEN 'removed' ELSE why END)
  ON CONFLICT (storage_path) DO NOTHING;
 END IF;
 RETURN NULL;
END $$;
CREATE TRIGGER catalog_template_retire_files AFTER UPDATE ON public.catalog_editable_templates FOR EACH ROW EXECUTE FUNCTION public.catalog_template_retire_files();

CREATE FUNCTION public.catalog_template_save(_actor uuid, _id uuid, _payload jsonb) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE prior public.catalog_editable_templates; next public.catalog_editable_templates; clean jsonb := '{}'::jsonb; k text; cat uuid; st text;
BEGIN
 IF _actor IS NULL OR NOT public.staff_section(_actor, 'catalog') THEN RAISE EXCEPTION 'forbidden'; END IF;
 IF _payload IS NULL OR jsonb_typeof(_payload) <> 'object' OR jsonb_typeof(_payload->'names') IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'invalid_payload'; END IF;
 FOREACH k IN ARRAY ARRAY['en','ru','uk','pl','de','fr'] LOOP
  clean := clean || jsonb_build_object(k, left(btrim(coalesce(_payload->'names'->>k, '')), 200));
 END LOOP;
 IF NOT EXISTS (SELECT 1 FROM jsonb_each_text(clean) e WHERE e.value <> '') THEN RAISE EXCEPTION 'template_name_required'; END IF;
 cat := nullif(_payload->>'category_id', '')::uuid;
 IF cat IS NOT NULL AND NOT EXISTS (SELECT 1 FROM catalog_categories c WHERE c.id = cat AND c.is_public_group) THEN RAISE EXCEPTION 'invalid_category'; END IF;
 st := coalesce(_payload->>'status', 'draft');
 IF st NOT IN ('draft','published','hidden') OR coalesce(_payload->>'source_language','en') NOT IN ('en','ru','uk','pl','de','fr') THEN RAISE EXCEPTION 'invalid_payload'; END IF;
 IF _id IS NULL THEN
  INSERT INTO catalog_editable_templates(names, source_language, category_id, display_order, status, allow_downloading, allow_sharing, created_by)
  VALUES (clean, coalesce(_payload->>'source_language','en'), cat, least(1000000, greatest(-1000000, coalesce((_payload->>'display_order')::integer, 0))), 'draft',
          coalesce((_payload->>'allow_downloading')::boolean, true), coalesce((_payload->>'allow_sharing')::boolean, true), _actor)
  RETURNING * INTO next;
  INSERT INTO admin_audit_log(actor_user_id, action, entity_type, entity_id, previous_data, new_data)
  VALUES (_actor, 'catalog_template_created', 'catalog_template', next.id::text, NULL, jsonb_build_object('names', next.names, 'status', next.status));
  RETURN next.id;
 END IF;
 SELECT * INTO prior FROM catalog_editable_templates WHERE id = _id AND deleted_at IS NULL FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'template_not_found'; END IF;
 UPDATE catalog_editable_templates SET names = clean, source_language = coalesce(_payload->>'source_language','en'), category_id = cat,
  display_order = least(1000000, greatest(-1000000, coalesce((_payload->>'display_order')::integer, 0))), status = st,
  allow_downloading = coalesce((_payload->>'allow_downloading')::boolean, true), allow_sharing = coalesce((_payload->>'allow_sharing')::boolean, true)
 WHERE id = _id RETURNING * INTO next;
 INSERT INTO admin_audit_log(actor_user_id, action, entity_type, entity_id, previous_data, new_data)
 VALUES (_actor, CASE WHEN prior.status <> next.status AND next.status = 'published' THEN 'catalog_template_published' WHEN prior.status <> next.status AND next.status = 'hidden' THEN 'catalog_template_hidden' ELSE 'catalog_template_saved' END,
  'catalog_template', _id::text,
  jsonb_build_object('names', prior.names, 'status', prior.status, 'category_id', prior.category_id, 'display_order', prior.display_order, 'allow_downloading', prior.allow_downloading, 'allow_sharing', prior.allow_sharing),
  jsonb_build_object('names', next.names, 'status', next.status, 'category_id', next.category_id, 'display_order', next.display_order, 'allow_downloading', next.allow_downloading, 'allow_sharing', next.allow_sharing));
 RETURN _id;
END $$;

CREATE FUNCTION public.catalog_template_attach(_actor uuid, _id uuid, _role text, _path text, _type text, _name text, _size bigint, _w integer, _h integer) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE prior public.catalog_editable_templates;
BEGIN
 IF _actor IS NULL OR NOT public.staff_section(_actor, 'catalog') THEN RAISE EXCEPTION 'forbidden'; END IF;
 SELECT * INTO prior FROM catalog_editable_templates WHERE id = _id AND deleted_at IS NULL FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'template_not_found'; END IF;
 IF _role = 'image' THEN
  -- A new immutable object; the previous picture and thumbnail are recorded as unused by the trigger.
  UPDATE catalog_editable_templates SET image_path = _path, image_content_type = _type, image_file_name = left(_name, 200), image_file_size = _size,
   image_width = _w, image_height = _h, thumb_path = NULL, thumb_width = NULL, thumb_height = NULL, thumb_file_size = NULL WHERE id = _id;
  INSERT INTO admin_audit_log(actor_user_id, action, entity_type, entity_id, previous_data, new_data)
  VALUES (_actor, 'catalog_template_file_replaced', 'catalog_template', _id::text, jsonb_build_object('image_path', prior.image_path), jsonb_build_object('image_path', _path, 'width', _w, 'height', _h));
 ELSIF _role = 'thumbnail' THEN
  UPDATE catalog_editable_templates SET thumb_path = _path, thumb_width = _w, thumb_height = _h, thumb_file_size = _size WHERE id = _id;
 ELSE RAISE EXCEPTION 'invalid_role';
 END IF;
END $$;

CREATE FUNCTION public.catalog_template_delete(_actor uuid, _id uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE prior public.catalog_editable_templates;
BEGIN
 IF _actor IS NULL OR NOT public.staff_section(_actor, 'catalog') THEN RAISE EXCEPTION 'forbidden'; END IF;
 SELECT * INTO prior FROM catalog_editable_templates WHERE id = _id AND deleted_at IS NULL FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'template_not_found'; END IF;
 UPDATE catalog_editable_templates SET deleted_at = now(), status = 'hidden' WHERE id = _id;
 INSERT INTO admin_audit_log(actor_user_id, action, entity_type, entity_id, previous_data, new_data)
 VALUES (_actor, 'catalog_template_deleted', 'catalog_template', _id::text, jsonb_build_object('names', prior.names, 'status', prior.status, 'image_path', prior.image_path), NULL);
END $$;

CREATE FUNCTION public.catalog_template_page(_page integer, _search text, _status text) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 WITH matching AS (
  SELECT t.* FROM catalog_editable_templates t
  WHERE t.deleted_at IS NULL
    AND (coalesce(_status,'') = '' OR t.status = _status)
    AND (coalesce(btrim(_search),'') = '' OR EXISTS (SELECT 1 FROM jsonb_each_text(t.names) e WHERE position(lower(btrim(_search)) in lower(e.value)) > 0))
 ), total AS (SELECT count(*)::integer AS n FROM matching),
 bounded AS (SELECT greatest(1, least(coalesce(_page,1), greatest(1, ceil((SELECT n FROM total) / 20.0)::integer))) AS p)
 SELECT jsonb_build_object('total', (SELECT n FROM total), 'page', (SELECT p FROM bounded), 'rows', coalesce((
  SELECT jsonb_agg(to_jsonb(r) ORDER BY r.display_order, r.created_at DESC, r.id) FROM (
   SELECT * FROM matching ORDER BY display_order, created_at DESC, id LIMIT 20 OFFSET ((SELECT p FROM bounded) - 1) * 20
  ) r), '[]'::jsonb));
$$;

CREATE FUNCTION public.catalog_template_public_categories() RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 SELECT coalesce(array_agg(DISTINCT category_id), '{}') FROM catalog_editable_templates
 WHERE status = 'published' AND deleted_at IS NULL AND image_path IS NOT NULL AND category_id IS NOT NULL;
$$;

-- Same global mode as the free ready-made cards (catalog_delivery_settings).
CREATE FUNCTION public.catalog_template_delivery_permission(_template uuid, _action text) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public AS $$
DECLARE t public.catalog_editable_templates; m text;
BEGIN
 IF _action IS NULL OR _action NOT IN ('download','share') THEN RETURN jsonb_build_object('allowed', false, 'reason', 'unavailable'); END IF;
 SELECT * INTO t FROM catalog_editable_templates WHERE id = _template AND status = 'published' AND deleted_at IS NULL AND image_path IS NOT NULL;
 IF NOT FOUND THEN RETURN jsonb_build_object('allowed', false, 'reason', 'unavailable'); END IF;
 IF (_action = 'download' AND NOT t.allow_downloading) OR (_action = 'share' AND NOT t.allow_sharing) THEN RETURN jsonb_build_object('allowed', false, 'reason', 'permission'); END IF;
 SELECT mode INTO m FROM catalog_delivery_settings WHERE scope = 'global';
 IF m IS DISTINCT FROM 'without_advertising' THEN RETURN jsonb_build_object('allowed', false, 'reason', CASE WHEN m = 'with_advertising' THEN 'advertisement' ELSE 'disabled' END); END IF;
 RETURN jsonb_build_object('allowed', true, 'reason', NULL);
END $$;

REVOKE ALL ON FUNCTION public.catalog_template_save(uuid,uuid,jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.catalog_template_attach(uuid,uuid,text,text,text,text,bigint,integer,integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.catalog_template_delete(uuid,uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.catalog_template_page(integer,text,text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.catalog_template_public_categories() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.catalog_template_delivery_permission(uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.catalog_template_save(uuid,uuid,jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.catalog_template_attach(uuid,uuid,text,text,text,text,bigint,integer,integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.catalog_template_delete(uuid,uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.catalog_template_page(integer,text,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.catalog_template_public_categories() TO service_role;
GRANT EXECUTE ON FUNCTION public.catalog_template_delivery_permission(uuid,text) TO service_role;