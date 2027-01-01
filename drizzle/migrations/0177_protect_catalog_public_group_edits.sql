CREATE FUNCTION public.guard_catalog_public_group() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE protected boolean := false;
BEGIN
IF TG_TABLE_NAME='catalog_categories' THEN
IF TG_OP <> 'INSERT' THEN protected:=OLD.is_public_group; END IF;
IF TG_OP <> 'DELETE' THEN protected:=protected OR NEW.is_public_group; END IF;
ELSIF TG_TABLE_NAME='catalog_category_translations' THEN
IF TG_OP <> 'INSERT' THEN protected:=EXISTS(SELECT 1 FROM catalog_categories WHERE id=OLD.category_id AND is_public_group); END IF;
IF TG_OP <> 'DELETE' THEN protected:=protected OR EXISTS(SELECT 1 FROM catalog_categories WHERE id=NEW.category_id AND is_public_group); END IF;
ELSIF TG_TABLE_NAME='catalog_occasions' THEN
IF TG_OP='UPDATE' THEN protected:=NEW.public_visible IS DISTINCT FROM OLD.public_visible;
ELSIF TG_OP='INSERT' THEN protected:=NOT NEW.public_visible;
END IF;
END IF;
IF protected AND auth.role()='authenticated' AND NOT COALESCE(public.has_role(auth.uid(),'super_admin'),false) THEN RAISE EXCEPTION 'forbidden'; END IF;
IF TG_OP='DELETE' THEN RETURN OLD; END IF;
RETURN NEW;
END $$;
CREATE TRIGGER catalog_public_groups_guard BEFORE INSERT OR UPDATE OR DELETE ON public.catalog_categories FOR EACH ROW EXECUTE FUNCTION public.guard_catalog_public_group();
CREATE TRIGGER catalog_public_group_names_guard BEFORE INSERT OR UPDATE OR DELETE ON public.catalog_category_translations FOR EACH ROW EXECUTE FUNCTION public.guard_catalog_public_group();
CREATE TRIGGER catalog_public_occasion_visibility_guard BEFORE INSERT OR UPDATE ON public.catalog_occasions FOR EACH ROW EXECUTE FUNCTION public.guard_catalog_public_group();