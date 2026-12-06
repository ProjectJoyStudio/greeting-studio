CREATE FUNCTION public.live_order_file_date(_user uuid,_session text,_field text,_legacy timestamptz) RETURNS timestamptz LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public AS $$ DECLARE s public.live_card_attempt_sessions%ROWTYPE;BEGIN SELECT * INTO s FROM public.live_card_attempt_sessions WHERE user_id=_user AND session_key=_session;IF NOT FOUND OR s.lifecycle_version=0 THEN RETURN _legacy;END IF;RETURN CASE _field WHEN 'delivery' THEN s.first_delivered_at WHEN 'deletion' THEN s.deleted_at ELSE public.live_order_deadline(s.id) END;END $$;
REVOKE ALL ON FUNCTION public.live_order_file_date(uuid,text,text,timestamptz) FROM PUBLIC,anon,authenticated;GRANT EXECUTE ON FUNCTION public.live_order_file_date(uuid,text,text,timestamptz) TO service_role;
DO $$ DECLARE d text;p text;out_sql text:='';alias text;BEGIN
SELECT pg_get_viewdef('public.storage_file_refs'::regclass,true) INTO d;
FOREACH p IN ARRAY regexp_split_to_array(d,'UNION ALL') LOOP
alias:=CASE WHEN p LIKE '%FROM live_greeting_cards g%' THEN 'g' WHEN p LIKE '%FROM live_card_animations a%' THEN 'a' ELSE NULL END;
IF alias IS NOT NULL THEN
p:=replace(p,alias||'.purge_after AS recycle_deadline','public.live_order_file_date('||alias||'.user_id,'||alias||'.session_id::text,''deadline'','||alias||'.purge_after) AS recycle_deadline');
p:=replace(p,alias||'.deleted_at,','public.live_order_file_date('||alias||'.user_id,'||alias||'.session_id::text,''deletion'','||alias||'.deleted_at) AS deleted_at,');
p:=replace(p,'false AS permanently_deleted',alias||'.permanently_deleted_at IS NOT NULL AS permanently_deleted');
IF alias='g' THEN p:=replace(p,'NULL::timestamp with time zone AS delivered_at','public.live_order_file_date(g.user_id,g.session_id::text,''delivery'',NULL) AS delivered_at');ELSE p:=replace(p,'a.delivered_at,','public.live_order_file_date(a.user_id,a.session_id::text,''delivery'',a.delivered_at) AS delivered_at,');END IF;
END IF;
IF out_sql<>'' THEN out_sql:=out_sql||' UNION ALL ';END IF;out_sql:=out_sql||p;
END LOOP;
IF out_sql NOT LIKE '%public.live_order_file_date%' THEN RAISE EXCEPTION 'file_view_shape_changed';END IF;
EXECUTE 'CREATE OR REPLACE VIEW public.storage_file_refs AS '||out_sql;
END $$;