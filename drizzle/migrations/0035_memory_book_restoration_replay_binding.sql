DO $$ DECLARE body text; BEGIN
 SELECT pg_get_functiondef('public.finish_memory_book_restoration(uuid,boolean)'::regprocedure) INTO body;
 EXECUTE replace(body,'p._result','p.result');
END $$;