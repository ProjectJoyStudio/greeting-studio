UPDATE public.app_settings SET value=value||jsonb_build_object('enabled',false) WHERE key='live_card_completed_retention' AND NOT (value ? 'enabled');
CREATE OR REPLACE FUNCTION public.live_retention_hours(_kind text) RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$ SELECT CASE WHEN _kind='completed' AND coalesce((SELECT (value->>'enabled')::boolean FROM public.app_settings WHERE key='live_card_completed_retention'),false)=false THEN 0 ELSE coalesce((SELECT (value->>'hours')::integer FROM public.app_settings WHERE key='live_card_'||_kind||'_retention'),720) END $$;
DO $$ DECLARE d text;BEGIN
SELECT pg_get_functiondef('public.confirm_live_order_delivery(uuid,uuid,text)'::regprocedure) INTO d;
d:=replace(d,'retention_deadline=at+public.live_retention_hours(''completed'')*interval ''1 hour''','retention_deadline=CASE WHEN public.live_retention_hours(''completed'')>0 THEN at+public.live_retention_hours(''completed'')*interval ''1 hour'' ELSE NULL END');EXECUTE d;
SELECT pg_get_functiondef('public.admin_save_live_retention(uuid,text,integer,boolean)'::regprocedure) INTO d;
d:=replace(d,'IF _hours<old_hours AND NOT _confirm','IF (_hours<old_hours OR (old_hours=0 AND expired>0)) AND NOT _confirm');
d:=replace(d,'value=jsonb_build_object(''hours'',_hours)','value=jsonb_build_object(''hours'',_hours,''enabled'',true)');EXECUTE d;
END $$;