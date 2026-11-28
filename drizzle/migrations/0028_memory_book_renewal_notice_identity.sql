CREATE OR REPLACE FUNCTION public.memory_book_renewal_notice(_user uuid,_book uuid,_kind text,_key text,_extra jsonb DEFAULT '{}') RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
INSERT INTO public.notification_jobs(user_id,notification_type,channel,payload,status,scheduled_for,sent_at,dedupe_key)
SELECT _user,'memory_book_'||_kind,'in_app',jsonb_build_object('book_id',_book,'title',b.id::text,'expires_at',b.retention_expires_at,'enabled',COALESCE(r.enabled,false),'language',COALESCE(p.preferred_language,'en'))||_extra,'delivered',now(),now(),_key
FROM public.memory_book_projects b LEFT JOIN public.memory_book_auto_renewals r ON r.book_id=b.id LEFT JOIN public.profiles p ON p.id=_user WHERE b.id=_book AND b.user_id=_user
ON CONFLICT(dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING;
END $$;