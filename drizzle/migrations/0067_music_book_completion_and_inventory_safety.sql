DO $$ DECLARE d text;BEGIN
SELECT pg_get_functiondef('public.music_order_state(uuid,text,uuid)'::regprocedure) INTO d;
d:=replace(d,'RAISE EXCEPTION ''order_not_found''','RETURN jsonb_build_object(''closed'',true,''deadline'',NULL,''missing'',true)');EXECUTE d;END $$;
CREATE OR REPLACE FUNCTION public.guard_book_pending_music_completion() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$ BEGIN
IF NEW.status='completed' AND OLD.status IS DISTINCT FROM NEW.status AND EXISTS(SELECT 1 FROM public.music_generation_operations WHERE product='memory_book' AND product_order_id=NEW.id AND origin='customer' AND status NOT IN ('succeeded','failed')) THEN RAISE EXCEPTION 'music_jobs_pending';END IF;RETURN NEW;END $$;
CREATE TRIGGER guard_book_pending_music_completion BEFORE UPDATE OF status ON public.memory_book_projects FOR EACH ROW EXECUTE FUNCTION public.guard_book_pending_music_completion();