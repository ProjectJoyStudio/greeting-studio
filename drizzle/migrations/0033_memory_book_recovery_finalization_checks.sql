ALTER FUNCTION public.guard_memory_book_deleting_references() SECURITY DEFINER;
ALTER FUNCTION public.guard_memory_book_recovery_deadline() SECURITY DEFINER;
CREATE OR REPLACE FUNCTION public.finish_memory_book_expiration_delete(_book uuid,_token uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE r public.memory_book_recovery%ROWTYPE;authorized jsonb;
BEGIN
 authorized:=public.claim_memory_book_expiration_delete(_book,_token);
 IF (authorized->>'ok')::boolean IS DISTINCT FROM true OR COALESCE((authorized->>'dry_run')::boolean,false) THEN RETURN false; END IF;
 SELECT * INTO r FROM public.memory_book_recovery WHERE book_id=_book AND state='deleting' AND lease_token=_token AND lease_until>now() AND inventory_ready FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements_text(r.inventory) k CROSS JOIN (VALUES('r2'),('b2')) p(provider) WHERE NOT EXISTS(SELECT 1 FROM public.memory_book_deletion_objects o WHERE o.book_id=_book AND o.object_key=k.value AND o.provider=p.provider AND o.state='verified_absent' AND o.verified_at IS NOT NULL)) THEN RETURN false; END IF;
 IF EXISTS(SELECT 1 FROM public.memory_book_deletion_objects WHERE book_id=_book AND state NOT IN('verified_absent','protected')) THEN RETURN false; END IF;
 UPDATE public.memory_book_recovery SET state='deleted',deleted_at=now(),lease_token=NULL,lease_until=NULL,last_error=NULL,updated_at=now() WHERE book_id=_book;
 INSERT INTO public.memory_book_recovery_events(book_id,user_id,kind,details) VALUES(_book,r.user_id,'deleted',jsonb_build_object('objects',r.inventory));
 RETURN true;
END $$;
DO $$
DECLARE body text;
BEGIN
 SELECT pg_get_functiondef('public.purchase_memory_book_storage(uuid,uuid,text,integer,text,boolean)'::regprocedure) INTO body;
 body:=replace(body,'_previous := _book.retention_expires_at;','_previous := public.memory_book_effective_expiration(_book.id);');
 body:=replace(body,'COALESCE(_book.retention_expires_at, now())','COALESCE(public.memory_book_effective_expiration(_book.id), now())');
 EXECUTE body;
 SELECT pg_get_functiondef('public.claim_memory_book_expiration_delete(uuid,uuid)'::regprocedure) INTO body;
 body:=replace(body,'deadline:=public.memory_book_effective_expiration(_book);',E'IF EXISTS(SELECT 1 FROM public.memory_book_video_jobs WHERE book_id=_book AND status IN(''pending'',''queued'',''running'',''processing'',''retrying'')) OR EXISTS(SELECT 1 FROM public.memory_book_storage_operations WHERE book_id=_book AND (lease_until>now() OR stage NOT IN(''cleanup_completed''))) THEN RETURN jsonb_build_object(''ok'',false,''error'',''storage_busy''); END IF;\n deadline:=public.memory_book_effective_expiration(_book);');
 EXECUTE body;
END $$;