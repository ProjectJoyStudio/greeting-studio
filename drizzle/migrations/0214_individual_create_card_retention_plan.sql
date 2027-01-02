-- Read-only, stable batch planner. Saving settings, not this migration, applies deadlines.
CREATE FUNCTION public.admin_create_card_retention_plan(_completed_hours integer,_deleted_hours integer,_offset integer DEFAULT 0) RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public AS $$
WITH cards AS (
 SELECT c.*,s.id context_id,s.generation_package_id context_package_id,s.completed_at context_completed_at,
 CASE WHEN c.retention_started_at IS NOT NULL AND (c.deleted_at IS NULL OR c.retention_started_at<c.deleted_at) THEN least(c.delivered_at,c.retention_started_at) ELSE c.delivered_at END own_completion
 FROM public.user_greeting_cards c LEFT JOIN public.user_card_attempt_sessions s ON s.user_id=c.user_id AND s.session_key=c.attempt_session_key
 WHERE c.permanently_deleted_at IS NULL
), legacy AS (
 SELECT user_id,attempt_session_key,min(own_completion) completion FROM cards WHERE generation_package_id IS NULL AND context_package_id IS NULL GROUP BY user_id,attempt_session_key
), resolved AS (
 SELECT c.*,CASE WHEN c.generation_package_id IS NOT NULL OR c.context_package_id IS NOT NULL THEN c.own_completion ELSE coalesce(c.context_completed_at,l.completion,c.own_completion) END completion
 FROM cards c LEFT JOIN legacy l ON l.user_id=c.user_id AND l.attempt_session_key=c.attempt_session_key
), deadlines AS (
 SELECT r.*,least(r.completion+make_interval(hours=>_completed_hours),r.deleted_at+make_interval(hours=>_deleted_hours)) deadline FROM resolved r
), plan AS (
 SELECT 'card' kind,c.id,to_jsonb(c) row,
 jsonb_build_object('purge_after',c.deadline,'retention_started_at',coalesce(c.retention_started_at,c.completion,c.deleted_at)) patch
 FROM deadlines c WHERE c.deadline IS NOT NULL
 UNION ALL
 SELECT 'session',s.id,to_jsonb(s),jsonb_build_object('retention_started_at',min(c.completion),'purge_after',min(c.completion)+make_interval(hours=>_completed_hours))
 FROM public.user_card_attempt_sessions s JOIN deadlines c ON c.context_id=s.id
 WHERE c.completion IS NOT NULL AND (s.generation_package_id IS NOT NULL OR NOT EXISTS(SELECT 1 FROM public.user_card_attempt_sessions child WHERE child.generation_package_id=s.id))
 GROUP BY s.id
 UNION ALL
 SELECT 'draft',d.id,to_jsonb(d),jsonb_build_object('order_retention_started_at',c.completion,'order_purge_after',c.completion+make_interval(hours=>_completed_hours))
 FROM public.user_card_drafts d JOIN deadlines c ON c.user_id=d.user_id AND c.id=d.source_card_id
 WHERE d.permanently_deleted_at IS NULL AND c.completion IS NOT NULL
), page AS(SELECT * FROM plan ORDER BY kind,id LIMIT 500 OFFSET greatest(0,_offset))
SELECT coalesce(jsonb_agg(to_jsonb(page)),'[]'::jsonb) FROM page; $$;
REVOKE ALL ON FUNCTION public.admin_create_card_retention_plan(integer,integer,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.admin_create_card_retention_plan(integer,integer,integer) TO service_role;

-- Count historical completion after expiry without presenting expiry as active.
CREATE OR REPLACE FUNCTION public.admin_search_create_card_orders(_query text DEFAULT '',_direction text DEFAULT 'desc',_offset integer DEFAULT 0) RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public AS $$
WITH filtered AS(SELECT s.* FROM public.admin_create_card_summaries s WHERE _query='' OR s.id ILIKE '%'||_query||'%' OR s.package_id::text ILIKE '%'||_query||'%' OR s.user_id::text ILIKE '%'||_query||'%' OR s.session_key ILIKE '%'||_query||'%' OR EXISTS(SELECT 1 FROM public.admin_create_card_members m WHERE m.order_key=s.key AND (m.id::text ILIKE '%'||_query||'%' OR m.identity_id::text ILIKE '%'||_query||'%'))),
page AS(SELECT * FROM filtered ORDER BY CASE WHEN _direction='asc' THEN created_at END ASC,CASE WHEN _direction<>'asc' THEN created_at END DESC,key LIMIT 25 OFFSET greatest(0,_offset))
SELECT jsonb_build_object('rows',coalesce((SELECT jsonb_agg(to_jsonb(page)) FROM page),'[]'::jsonb),'total',(SELECT count(*) FROM filtered),'stats',(SELECT jsonb_build_object('purchased',count(*) FILTER(WHERE paid_credits>0),'generated',coalesce(sum(total_images),0),'completedCards',coalesce(sum(completed_count),0),'completedPackages',count(*) FILTER(WHERE status='completed' OR (status='expired' AND completed_at IS NOT NULL)),'pending',coalesce(sum(pending_count),0),'remaining',coalesce(sum(remaining_generations),0)) FROM filtered)); $$;
