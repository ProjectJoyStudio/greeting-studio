DO $$ DECLARE body text; BEGIN
 SELECT pg_get_functiondef('public.finish_memory_book_restoration(uuid,boolean)'::regprocedure) INTO body;
 body:=replace(body,'result jsonb;','_result jsonb;');
 body:=replace(body,'result:=','_result:=');
 body:=replace(body,'result->','_result->');
 body:=replace(body,'result||','_result||');
 body:=replace(body,'result=result','result=_result');
 body:=replace(body,'RETURN result;','RETURN _result;');
 EXECUTE body;
END $$;