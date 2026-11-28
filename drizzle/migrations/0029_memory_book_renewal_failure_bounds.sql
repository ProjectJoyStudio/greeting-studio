CREATE FUNCTION public.record_memory_book_renewal_failure(_book uuid,_cycle timestamptz,_version uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE r public.memory_book_auto_renewals%ROWTYPE;
BEGIN
PERFORM 1 FROM public.memory_book_projects WHERE id=_book FOR UPDATE;
SELECT * INTO r FROM public.memory_book_auto_renewals WHERE book_id=_book FOR UPDATE;
IF r.book_id IS NULL OR NOT r.enabled OR r.cycle_end IS DISTINCT FROM _cycle OR r.consent_version IS DISTINCT FROM _version OR r.attempts>=3 OR r.next_attempt_at IS NULL OR r.next_attempt_at>now() OR EXISTS(SELECT 1 FROM public.memory_book_renewal_cycles WHERE book_id=_book AND cycle_end=_cycle) THEN RETURN; END IF;
UPDATE public.memory_book_auto_renewals SET attempts=attempts+1,last_attempt_at=now(),last_error='failed',next_attempt_at=CASE WHEN attempts+1<3 THEN now()+interval '1 hour' ELSE NULL END,updated_at=now() WHERE book_id=_book;
INSERT INTO public.memory_book_renewal_events(book_id,user_id,kind,details) VALUES(_book,r.user_id,'failed',jsonb_build_object('cycle_end',_cycle));
PERFORM public.memory_book_renewal_notice(r.user_id,_book,'failed',_book::text||':'||_cycle::text||':failed');
END $$;
REVOKE ALL ON FUNCTION public.record_memory_book_renewal_failure(uuid,timestamptz,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.record_memory_book_renewal_failure(uuid,timestamptz,uuid) TO service_role;
CREATE OR REPLACE FUNCTION public.memory_book_storage_reminders() RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE b record;n integer;total integer:=0;
BEGIN
FOR b IN SELECT p.id,p.user_id,p.retention_expires_at,COALESCE(r.enabled,false) enabled,COALESCE(o.credits,manual.credits) credits,r.last_error,r.max_price,
GREATEST(0,COALESCE(w.balance,0)+COALESCE(w.purchased_balance,0)-COALESCE(w.reserved,0)) available,
CASE WHEN p.retention_expires_at<=now()+interval '3 days' THEN 3 WHEN p.retention_expires_at<=now()+interval '7 days' THEN 7 ELSE 14 END days
FROM public.memory_book_projects p LEFT JOIN public.memory_book_auto_renewals r ON r.book_id=p.id LEFT JOIN public.memory_book_storage_offers o ON o.code=r.offer_code
LEFT JOIN public.memory_book_storage_offers manual ON manual.code='completed_year' AND manual.enabled LEFT JOIN public.credit_wallets w ON w.user_id=p.user_id
WHERE p.status='completed' AND p.retention_expires_at>now() AND p.retention_expires_at<=now()+interval '14 days'
AND EXISTS(SELECT 1 FROM public.memory_book_storage_purchases s WHERE s.book_id=p.id AND s.user_id=p.user_id AND s.service='completed' AND s.credits>0 AND s.new_expires_at>now())
AND NOT EXISTS(SELECT 1 FROM public.notification_jobs nj WHERE nj.dedupe_key=p.id::text||':'||p.retention_expires_at::text||':reminder:'||(CASE WHEN p.retention_expires_at<=now()+interval '3 days' THEN 3 WHEN p.retention_expires_at<=now()+interval '7 days' THEN 7 ELSE 14 END)::text)
ORDER BY p.retention_expires_at LIMIT 200 LOOP
n:=b.days;
PERFORM public.memory_book_renewal_notice(b.user_id,b.id,'reminder',b.id::text||':'||b.retention_expires_at::text||':reminder:'||n,
jsonb_build_object('days',n,'price',b.credits,'balance',b.available,'action_required',NOT b.enabled OR b.last_error IS NOT NULL OR b.credits IS NULL OR b.credits>b.max_price OR b.available<b.credits));total:=total+1;
END LOOP;RETURN total;
END $$;