-- Read-only derived administrative orders. No customer or financial rows are rewritten.
CREATE INDEX IF NOT EXISTS cc_purchase_source_idx ON public.credit_transactions(user_id,source,created_at);
CREATE VIEW public.admin_create_card_units AS
WITH roots AS (SELECT * FROM public.user_card_attempt_sessions WHERE generation_package_id IS NULL),
charges AS (
 SELECT s.id root_id,t.id purchase_id,t.created_at purchase_at,
 (t.metadata->>'attempts')::integer purchased,
 (-t.amount-coalesce((SELECT sum(x.amount) FROM public.credit_transactions x WHERE x.user_id=t.user_id AND x.metadata->>'split_of'=t.id::text),0))::integer charged
 FROM roots s JOIN public.credit_transactions t ON t.user_id=s.user_id AND t.metadata->>'session_key'=s.session_key
 WHERE t.txn_type::text='order_charge' AND t.metadata->>'split_of' IS NULL AND (t.source='card_attempt_pack' OR (t.description ILIKE 'Greeting card%' AND t.metadata ? 'attempts'))
 AND t.metadata->>'attempts' ~ '^[1-9][0-9]*$'
), totals AS (SELECT root_id,count(*) n,sum(purchased) purchased,sum(charged) charged,min(purchase_at) first_at FROM charges GROUP BY root_id),
units AS (
 SELECT 'package|'||s.id||'|'||c.purchase_id AS key,c.purchase_id::text id,s.id package_id,s.user_id,s.session_key,c.purchase_at created_at,c.purchase_at,c.purchased,c.charged,
 lead(c.purchase_at) OVER(PARTITION BY s.id ORDER BY c.purchase_at,c.purchase_id) next_purchase_at,
 s.closed_at,s.completed_at,s.purge_after,s.delivered_card_id,s.delivery_channel,s.free_grant,
 s.paid_attempts+s.free_grant::integer total_allowance,s.attempts_used,false historical_unknown
 FROM roots s JOIN charges c ON c.root_id=s.id
 UNION ALL
 SELECT 'package|'||s.id||'|legacy',s.id::text,s.id,s.user_id,s.session_key,s.created_at,NULL::timestamptz,
 CASE WHEN s.paid_attempts>=coalesce(t.purchased,0) THEN (s.paid_attempts-coalesce(t.purchased,0)+s.free_grant::integer)::integer END,
 CASE WHEN s.paid_credits>=coalesce(t.charged,0) THEN (s.paid_credits-coalesce(t.charged,0))::integer END,
 t.first_at,s.closed_at,s.completed_at,s.purge_after,s.delivered_card_id,s.delivery_channel,s.free_grant,s.paid_attempts+s.free_grant::integer,s.attempts_used,s.extra_packs>1 OR coalesce(t.n,0)>0
 FROM roots s LEFT JOIN totals t ON t.root_id=s.id
 WHERE t.root_id IS NULL OR s.extra_packs>t.n OR s.paid_attempts>t.purchased OR EXISTS(SELECT 1 FROM public.user_greeting_cards c WHERE c.user_id=s.user_id AND (c.generation_package_id=s.id OR c.attempt_session_key=s.session_key) AND c.created_at<t.first_at)
)
SELECT * FROM units u WHERE u.total_allowance>0 OR u.attempts_used>0 OR u.closed_at IS NOT NULL OR EXISTS(SELECT 1 FROM public.user_greeting_cards c LEFT JOIN public.user_card_attempt_sessions x ON x.user_id=c.user_id AND x.session_key=c.attempt_session_key WHERE c.user_id=u.user_id AND coalesce(c.generation_package_id,x.generation_package_id,x.id)=u.package_id) OR EXISTS(SELECT 1 FROM public.create_card_photos p WHERE p.order_id=u.package_id) OR EXISTS(SELECT 1 FROM public.image_attempt_reservations r WHERE r.product='create_card' AND r.user_id=u.user_id AND r.session_key=u.session_key);

CREATE VIEW public.admin_create_card_members AS
WITH cards AS (
 SELECT c.id,c.user_id,c.created_at,c.source_card_id,c.generation_package_id,c.delivered_at,c.deleted_at,c.permanently_deleted_at,c.purge_after,
 coalesce(c.generation_package_id,s.generation_package_id,s.id) root_id,coalesce(r.created_at,c.created_at) generation_at
 FROM public.user_greeting_cards c LEFT JOIN public.user_card_attempt_sessions s ON s.user_id=c.user_id AND s.session_key=c.attempt_session_key
 LEFT JOIN public.image_attempt_reservations r ON r.id=c.id AND r.user_id=c.user_id AND r.product='create_card'
), mapped AS (
 SELECT coalesce(u.key,'card|'||c.id) order_key,c.id,c.user_id,'card'::text kind,c.created_at,
 CASE WHEN c.generation_package_id IS NOT NULL THEN c.id ELSE coalesce(c.source_card_id,c.id) END identity_id,
 c.delivered_at,c.deleted_at,c.permanently_deleted_at,c.purge_after,c.root_id
 FROM cards c LEFT JOIN LATERAL(SELECT key FROM public.admin_create_card_units u WHERE u.package_id=c.root_id AND u.user_id=c.user_id AND (u.purchase_at IS NULL OR u.purchase_at<=c.generation_at) ORDER BY u.purchase_at DESC NULLS LAST,u.key DESC LIMIT 1) u ON true
)
SELECT * FROM mapped
UNION ALL
SELECT coalesce(m.order_key,u.key,'draft|'||d.id),d.id,d.user_id,'draft',d.created_at,d.source_card_id,NULL::timestamptz,d.deleted_at,d.permanently_deleted_at,least(d.purge_after,d.order_purge_after),coalesce(m.root_id,s.generation_package_id,s.id)
FROM public.user_card_drafts d LEFT JOIN mapped m ON m.id=d.source_card_id AND m.user_id=d.user_id
LEFT JOIN public.user_card_attempt_sessions s ON s.user_id=d.user_id AND s.session_key=d.source_session_key
LEFT JOIN LATERAL(SELECT key FROM public.admin_create_card_units u WHERE u.package_id=coalesce(s.generation_package_id,s.id) AND u.user_id=d.user_id AND (u.purchase_at IS NULL OR u.purchase_at<=d.created_at) ORDER BY u.purchase_at DESC NULLS LAST,u.key DESC LIMIT 1) u ON true
WHERE d.restored_to_card_id IS NULL;

CREATE VIEW public.admin_create_card_pending AS
SELECT u.key order_key,r.id,r.user_id,r.state FROM public.image_attempt_reservations r
JOIN LATERAL(SELECT key FROM public.admin_create_card_units u WHERE u.user_id=r.user_id AND u.session_key=r.session_key AND (u.purchase_at IS NULL OR u.purchase_at<=r.created_at) ORDER BY u.purchase_at DESC NULLS LAST,u.key DESC LIMIT 1) u ON true
WHERE r.product='create_card' AND r.duplicate_of IS NULL AND r.state IN ('reserved','submitting','uncertain');

CREATE VIEW public.admin_create_card_summaries AS
WITH counts AS (
 SELECT order_key,count(DISTINCT identity_id)::integer generated,
 count(*) FILTER(WHERE kind='card' AND delivered_at IS NOT NULL)::integer completed_count,
 count(*) FILTER(WHERE permanently_deleted_at IS NULL AND deleted_at IS NULL AND delivered_at IS NULL)::integer unfinished,
 count(*) FILTER(WHERE deleted_at IS NOT NULL OR permanently_deleted_at IS NOT NULL)::integer removed,
 max(delivered_at) completed_at FROM public.admin_create_card_members GROUP BY order_key
), pending AS (SELECT order_key,count(*)::integer n FROM public.admin_create_card_pending GROUP BY order_key),
base AS (
 SELECT u.key,u.id,u.package_id,u.user_id,u.session_key,u.created_at,u.purchase_at,u.charged paid_credits,u.purchased purchased_generations,u.historical_unknown,
 coalesce(c.generated,0) total_images,coalesce(c.completed_count,0) completed_count,coalesce(c.unfinished,0) unfinished_count,coalesce(p.n,0) pending_count,
 CASE WHEN u.closed_at IS NOT NULL OR u.next_purchase_at IS NOT NULL THEN 0 ELSE greatest(0,u.total_allowance-u.attempts_used) END remaining_generations,
 u.closed_at,u.completed_at legacy_completed_at,u.purge_after,c.completed_at,u.delivered_card_id,u.delivery_channel,coalesce(c.removed,0) removed
 FROM public.admin_create_card_units u LEFT JOIN counts c ON c.order_key=u.key LEFT JOIN pending p ON p.order_key=u.key
 UNION ALL
 SELECT m.order_key,split_part(m.order_key,'|',2),NULL::uuid,coalesce(m.user_id,'00000000-0000-0000-0000-000000000000'::uuid),NULL::text,min(m.created_at),NULL::timestamptz,NULL::integer,NULL::integer,true,c.generated,c.completed_count,c.unfinished,0,0,NULL::timestamptz,NULL::timestamptz,NULL::timestamptz,c.completed_at,NULL::uuid,NULL::text,c.removed
 FROM public.admin_create_card_members m JOIN counts c ON c.order_key=m.order_key WHERE m.order_key NOT LIKE 'package|%' GROUP BY m.order_key,m.user_id,c.generated,c.completed_count,c.unfinished,c.completed_at,c.removed
)
SELECT key,id,package_id,user_id,session_key,created_at,purchase_at,paid_credits,purchased_generations,historical_unknown,total_images,completed_count,unfinished_count,pending_count,remaining_generations,
 CASE WHEN closed_at IS NOT NULL THEN CASE WHEN purge_after<=now() THEN 'expired' WHEN legacy_completed_at IS NOT NULL OR completed_count>0 THEN 'completed' ELSE 'historical_closed' END
 WHEN pending_count>0 OR remaining_generations>0 OR unfinished_count>0 THEN 'in_progress'
 WHEN total_images>0 AND completed_count=0 AND removed>0 THEN 'deleted'
 WHEN total_images>0 THEN 'completed' ELSE 'unknown' END status,
 coalesce(legacy_completed_at,CASE WHEN remaining_generations=0 AND pending_count=0 AND unfinished_count=0 THEN completed_at END) completed_at,
 CASE WHEN closed_at IS NOT NULL THEN purge_after ELSE NULL END purge_after,delivered_card_id,delivery_channel,
 (delivered_card_id IS NOT NULL) delivery_identity_reliable
FROM base;

REVOKE ALL ON public.admin_create_card_units,public.admin_create_card_members,public.admin_create_card_pending,public.admin_create_card_summaries FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.admin_create_card_units,public.admin_create_card_members,public.admin_create_card_pending,public.admin_create_card_summaries TO service_role;

CREATE FUNCTION public.admin_search_create_card_orders(_query text DEFAULT '',_direction text DEFAULT 'desc',_offset integer DEFAULT 0) RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public AS $$
WITH filtered AS(SELECT s.* FROM public.admin_create_card_summaries s WHERE _query='' OR s.id ILIKE '%'||_query||'%' OR s.package_id::text ILIKE '%'||_query||'%' OR s.user_id::text ILIKE '%'||_query||'%' OR s.session_key ILIKE '%'||_query||'%' OR EXISTS(SELECT 1 FROM public.admin_create_card_members m WHERE m.order_key=s.key AND (m.id::text ILIKE '%'||_query||'%' OR m.identity_id::text ILIKE '%'||_query||'%'))),
page AS(SELECT * FROM filtered ORDER BY CASE WHEN _direction='asc' THEN created_at END ASC,CASE WHEN _direction<>'asc' THEN created_at END DESC,key LIMIT 25 OFFSET greatest(0,_offset))
SELECT jsonb_build_object('rows',coalesce((SELECT jsonb_agg(to_jsonb(page)) FROM page),'[]'::jsonb),'total',(SELECT count(*) FROM filtered),'stats',(SELECT jsonb_build_object('purchased',count(*) FILTER(WHERE paid_credits>0),'generated',coalesce(sum(total_images),0),'completedCards',coalesce(sum(completed_count),0),'completedPackages',count(*) FILTER(WHERE status='completed'),'pending',coalesce(sum(pending_count),0),'remaining',coalesce(sum(remaining_generations),0)) FROM filtered)); $$;
REVOKE ALL ON FUNCTION public.admin_search_create_card_orders(text,text,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.admin_search_create_card_orders(text,text,integer) TO service_role;
