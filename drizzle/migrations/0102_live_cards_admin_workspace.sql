-- 1. Permission names of the Live Cards family.
ALTER TABLE public.admin_permissions DROP CONSTRAINT admin_permissions_permission_check;
ALTER TABLE public.admin_permissions ADD CONSTRAINT admin_permissions_permission_check
  CHECK (permission = 'card_recovery' OR permission ~ '^(generator|incident|live)_[a-z_]{2,40}$');

-- 2. One rights rule: Super Admin holds everything; Admin/Editor only what was granted.
CREATE OR REPLACE FUNCTION public.live_staff_may(_user uuid, _permission text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT _user IS NOT NULL AND (
    public.is_super_admin(_user)
    OR ((public.has_role(_user, 'admin') OR public.has_role(_user, 'editor'))
        AND EXISTS (SELECT 1 FROM public.admin_permissions WHERE user_id = _user AND permission = _permission))
  );
$$;
REVOKE ALL ON FUNCTION public.live_staff_may(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.live_staff_may(uuid, text) TO authenticated, service_role;

-- 3. Direct reads/writes by staff follow the same permissions.
DROP POLICY IF EXISTS "Admins can view all animations" ON public.live_card_animations;
DROP POLICY IF EXISTS "Admins can view all live card animations" ON public.live_card_animations;
DROP POLICY IF EXISTS "Admins can manage live card animations" ON public.live_card_animations;
DROP POLICY IF EXISTS "Admins can view live greeting cards" ON public.live_greeting_cards;
CREATE POLICY "Staff with Live Cards view permission read animations" ON public.live_card_animations
  FOR SELECT TO authenticated USING (public.live_staff_may(auth.uid(), 'live_view'));
CREATE POLICY "Staff with Live Cards delete permission manage animations" ON public.live_card_animations
  FOR UPDATE TO authenticated USING (public.live_staff_may(auth.uid(), 'live_delete'));
CREATE POLICY "Staff with Live Cards view permission read images" ON public.live_greeting_cards
  FOR SELECT TO authenticated USING (public.live_staff_may(auth.uid(), 'live_view'));

-- 4. Existing trash/restore functions: same logic, permission-based staff check,
--    and staff can never trash an order with a running or unresolved generation.
DO $do$
DECLARE d text; old1 text; old2 text;
BEGIN
  d := pg_get_functiondef('public.change_live_order_trash(uuid,text,uuid,boolean)'::regprocedure);
  old1 := $s$IF _actor<>_user AND NOT (public.has_role(_actor,'admin') OR public.has_role(_actor,'super_admin')) THEN RAISE EXCEPTION 'forbidden';END IF;$s$;
  old2 := $s$IF NOT (public.has_role(_actor,'admin') OR public.has_role(_actor,'super_admin')) THEN RAISE EXCEPTION 'forbidden';END IF;$s$;
  IF position(old1 in d) = 0 THEN RAISE EXCEPTION 'change_live_order_trash: staff check not found'; END IF;
  d := replace(d, old1, $s$IF _actor<>_user AND NOT public.live_staff_may(_actor,CASE WHEN _restore THEN 'live_recover' ELSE 'live_delete' END) THEN RAISE EXCEPTION 'forbidden';END IF;
IF NOT _restore AND _actor<>_user AND (EXISTS(SELECT 1 FROM public.live_card_animations a WHERE a.user_id=_user AND a.session_id::text=_session AND (a.status NOT IN ('ready','failed','discarded') OR a.review_required OR coalesce(a.submission_state,'') IN ('submitting','uncertain'))) OR EXISTS(SELECT 1 FROM public.image_attempt_reservations i WHERE i.user_id=_user AND i.session_key=_session AND i.product='live_card' AND i.state NOT IN ('consumed','released'))) THEN RAISE EXCEPTION 'generation_active';END IF;$s$);
  IF position(old2 in d) = 0 THEN RAISE EXCEPTION 'change_live_order_trash: restore check not found'; END IF;
  d := replace(d, old2, $s$IF NOT public.live_staff_may(_actor,'live_recover') THEN RAISE EXCEPTION 'forbidden';END IF;$s$);
  EXECUTE d;

  d := pg_get_functiondef('public.restore_legacy_live_media(uuid,text,uuid)'::regprocedure);
  IF position(old2 in d) = 0 THEN RAISE EXCEPTION 'restore_legacy_live_media: staff check not found'; END IF;
  d := replace(d, old2, $s$IF NOT public.live_staff_may(_actor,'live_recover') THEN RAISE EXCEPTION 'forbidden';END IF;$s$);
  EXECUTE d;
END
$do$;

-- 5. Read-only search over Live Card orders (one order = one creation session).
CREATE OR REPLACE FUNCTION public.admin_live_orders(_user uuid, _email text, _id uuid, _stage text, _limit integer, _offset integer)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
WITH owners AS (
  SELECT id FROM auth.users WHERE _email IS NOT NULL AND lower(email) = lower(_email)
), card_agg AS (
  SELECT c.user_id, coalesce(c.session_id, c.id) AS okey,
         count(*) AS images, min(c.created_at) AS created_at, max(c.updated_at) AS updated_at,
         count(*) FILTER (WHERE c.deleted_at IS NOT NULL) AS deleted_items,
         count(*) FILTER (WHERE c.permanently_deleted_at IS NOT NULL) AS removed_items,
         count(*) FILTER (WHERE c.deleted_at IS NOT NULL AND c.permanently_deleted_at IS NULL AND c.purge_after > now()) AS restorable_items,
         max(c.deleted_at) AS deleted_at, min(c.purge_after) FILTER (WHERE c.deleted_at IS NOT NULL) AS purge_after,
         array_agg(c.id) AS ids,
         array_agg(DISTINCT CASE WHEN c.storage_bucket = 'r2' THEN 'r2' ELSE 'legacy' END) FILTER (WHERE c.storage_path IS NOT NULL) AS providers,
         array_agg(c.storage_path) FILTER (WHERE c.storage_bucket = 'r2' AND c.storage_path IS NOT NULL) AS r2_keys
  FROM public.live_greeting_cards c GROUP BY 1, 2
), anim_agg AS (
  SELECT a.user_id, a.session_id AS okey,
         count(*) AS animations, min(a.created_at) AS created_at, max(a.updated_at) AS updated_at,
         count(*) FILTER (WHERE a.status IN ('preparing','queued') ) AS pending,
         count(*) FILTER (WHERE a.status NOT IN ('ready','failed','discarded','preparing','queued')) AS running,
         count(*) FILTER (WHERE a.status = 'ready') AS ready,
         count(*) FILTER (WHERE a.status = 'failed') AS failed,
         count(*) FILTER (WHERE a.review_required OR coalesce(a.submission_state,'') = 'uncertain') AS review,
         count(*) FILTER (WHERE a.finalized_at IS NOT NULL) AS finalized,
         max(a.delivered_at) AS delivered_at,
         (array_agg(a.duration_seconds ORDER BY (a.finalized_at IS NOT NULL) DESC, (a.status = 'ready') DESC, a.created_at DESC))[1] AS duration_seconds,
         count(*) FILTER (WHERE a.deleted_at IS NOT NULL) AS deleted_items,
         count(*) FILTER (WHERE a.permanently_deleted_at IS NOT NULL) AS removed_items,
         count(*) FILTER (WHERE a.deleted_at IS NOT NULL AND a.permanently_deleted_at IS NULL AND a.purge_after > now()) AS restorable_items,
         max(a.deleted_at) AS deleted_at, min(a.purge_after) FILTER (WHERE a.deleted_at IS NOT NULL) AS purge_after,
         array_agg(a.id) AS ids,
         array_remove(array_agg(DISTINCT CASE WHEN coalesce(a.final_path, a.storage_path) IS NULL THEN NULL WHEN coalesce(a.final_bucket, a.storage_bucket) = 'r2' THEN 'r2' ELSE 'legacy' END), NULL) AS providers,
         array_remove(array_cat(
           array_cat(array_agg(CASE WHEN a.source_bucket = 'r2' THEN a.source_path END), array_agg(CASE WHEN a.storage_bucket = 'r2' THEN a.storage_path END)),
           array_cat(array_agg(CASE WHEN a.final_bucket = 'r2' THEN a.final_path END), array_agg(CASE WHEN a.music_storage_bucket = 'r2' THEN a.music_storage_path END))), NULL) AS r2_keys
  FROM public.live_card_animations a WHERE a.session_id IS NOT NULL GROUP BY 1, 2
), orders AS (
  SELECT coalesce(c.user_id, a.user_id) AS user_id, coalesce(c.okey, a.okey) AS okey,
         coalesce(c.images, 0) AS images, coalesce(a.animations, 0) AS animations,
         least(c.created_at, a.created_at) AS created_at, greatest(c.updated_at, a.updated_at) AS updated_at,
         coalesce(a.pending, 0) AS pending, coalesce(a.running, 0) AS running, coalesce(a.ready, 0) AS ready,
         coalesce(a.failed, 0) AS failed, coalesce(a.review, 0) AS review, coalesce(a.finalized, 0) AS finalized,
         a.delivered_at AS legacy_delivered_at, a.duration_seconds,
         coalesce(c.images, 0) + coalesce(a.animations, 0) AS items,
         coalesce(c.deleted_items, 0) + coalesce(a.deleted_items, 0) AS deleted_items,
         coalesce(c.removed_items, 0) + coalesce(a.removed_items, 0) AS removed_items,
         coalesce(c.restorable_items, 0) + coalesce(a.restorable_items, 0) AS restorable_items,
         greatest(c.deleted_at, a.deleted_at) AS legacy_deleted_at, least(c.purge_after, a.purge_after) AS legacy_purge_after,
         coalesce(c.ids, '{}') AS card_ids, coalesce(a.ids, '{}') AS animation_ids,
         ARRAY(SELECT DISTINCT p FROM unnest(coalesce(c.providers, '{}') || coalesce(a.providers, '{}')) p) AS providers,
         ARRAY(SELECT DISTINCT k FROM unnest(coalesce(c.r2_keys, '{}') || coalesce(a.r2_keys, '{}')) k) AS r2_keys
  FROM card_agg c FULL JOIN anim_agg a ON a.user_id = c.user_id AND a.okey = c.okey
), staged AS (
  SELECT o.*, s.id AS order_id, s.lifecycle_version, s.first_delivered_at, s.delivery_channel, s.retention_deadline,
         s.deleted_at AS order_deleted_at, s.recovery_deadline, s.recovery_hold_until, s.purge_started_at,
         s.permanently_deleted_at AS order_removed_at,
         CASE
           WHEN s.permanently_deleted_at IS NOT NULL OR (o.items > 0 AND o.removed_items = o.items) THEN 'removed'
           WHEN s.purge_started_at IS NOT NULL THEN 'purging'
           WHEN s.deleted_at IS NOT NULL OR (o.items > 0 AND o.deleted_items = o.items) THEN 'deleted'
           WHEN o.pending + o.running > 0 THEN 'generating'
           WHEN s.first_delivered_at IS NOT NULL OR o.legacy_delivered_at IS NOT NULL THEN 'delivered'
           WHEN o.finalized > 0 THEN 'completed'
           WHEN o.ready > 0 THEN 'generated'
           ELSE 'draft'
         END AS stage
  FROM orders o
  LEFT JOIN public.live_card_attempt_sessions s ON s.user_id = o.user_id AND s.session_key = o.okey::text
), filtered AS (
  SELECT * FROM staged t
  WHERE (_user IS NULL OR t.user_id = _user)
    AND (_email IS NULL OR t.user_id IN (SELECT id FROM owners))
    AND (_id IS NULL OR t.okey = _id OR t.order_id = _id OR _id = ANY (t.card_ids) OR _id = ANY (t.animation_ids))
    AND (_stage IS NULL OR t.stage = _stage OR (_stage = 'deleted_any' AND t.deleted_items > 0))
), page AS (
  SELECT * FROM filtered ORDER BY updated_at DESC NULLS LAST, okey
  LIMIT least(greatest(coalesce(_limit, 25), 1), 100) OFFSET greatest(coalesce(_offset, 0), 0)
)
SELECT jsonb_build_object(
  'total', (SELECT count(*) FROM filtered),
  'rows', coalesce((
    SELECT jsonb_agg(jsonb_build_object(
      'user_id', p.user_id, 'email', u.email, 'key', p.okey, 'order_id', p.order_id,
      'lifecycle_version', p.lifecycle_version, 'stage', p.stage,
      'images', p.images, 'animations', p.animations, 'created_at', p.created_at, 'updated_at', p.updated_at,
      'pending', p.pending, 'running', p.running, 'ready', p.ready, 'failed', p.failed, 'review', p.review, 'finalized', p.finalized,
      'duration_seconds', p.duration_seconds,
      'first_delivered_at', coalesce(p.first_delivered_at, p.legacy_delivered_at), 'delivery_channel', p.delivery_channel,
      'retention_deadline', p.retention_deadline,
      'deleted_at', coalesce(p.order_deleted_at, CASE WHEN p.deleted_items > 0 THEN p.legacy_deleted_at END),
      'deleted_items', p.deleted_items, 'items', p.items,
      'recovery_deadline', CASE WHEN p.lifecycle_version = 1 THEN p.recovery_deadline ELSE p.legacy_purge_after END,
      'recovery_hold_until', p.recovery_hold_until,
      'recoverable', CASE
         WHEN p.order_removed_at IS NOT NULL OR p.purge_started_at IS NOT NULL THEN false
         WHEN p.lifecycle_version = 1 THEN p.order_deleted_at IS NOT NULL AND p.recovery_deadline > now()
         ELSE p.restorable_items > 0 END,
      'providers', to_jsonb(p.providers),
      'r2_files', coalesce(array_length(p.r2_keys, 1), 0),
      'r2_recorded', (SELECT count(DISTINCT sp.object_key) FROM public.storage_placements sp WHERE sp.object_key = ANY (p.r2_keys) AND sp.provider = 'r2' AND sp.status = 'present'),
      'b2_verified', (SELECT count(DISTINCT sp.object_key) FROM public.storage_placements sp WHERE sp.object_key = ANY (p.r2_keys) AND sp.provider = 'b2' AND sp.status = 'present' AND sp.verified_at IS NOT NULL),
      'b2_failed', (SELECT count(DISTINCT sp.object_key) FROM public.storage_placements sp WHERE sp.object_key = ANY (p.r2_keys) AND sp.provider = 'b2' AND sp.status = 'failed')
    ) ORDER BY p.updated_at DESC NULLS LAST, p.okey)
    FROM page p LEFT JOIN auth.users u ON u.id = p.user_id), '[]'::jsonb));
$$;
REVOKE ALL ON FUNCTION public.admin_live_orders(uuid, text, uuid, text, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_live_orders(uuid, text, uuid, text, integer, integer) TO service_role;

-- 6. Read-only details of one order: records and recorded storage state, no files touched.
CREATE OR REPLACE FUNCTION public.admin_live_order_details(_user uuid, _key uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
WITH cards AS (
  SELECT * FROM public.live_greeting_cards c WHERE c.user_id = _user AND coalesce(c.session_id, c.id) = _key
), anims AS (
  SELECT * FROM public.live_card_animations a WHERE a.user_id = _user AND a.session_id = _key
), sess AS (
  SELECT * FROM public.live_card_attempt_sessions s WHERE s.user_id = _user AND s.session_key = _key::text
), files AS (
  SELECT 'image'::text AS role, c.id AS item_id, c.storage_bucket AS bucket, c.storage_path AS key, c.permanently_deleted_at IS NOT NULL AS removed FROM cards c
  UNION ALL SELECT 'animation', a.id, a.storage_bucket, a.storage_path, a.permanently_deleted_at IS NOT NULL FROM anims a
  UNION ALL SELECT 'final', a.id, a.final_bucket, a.final_path, a.permanently_deleted_at IS NOT NULL FROM anims a
  UNION ALL SELECT 'music', a.id, a.music_storage_bucket, a.music_storage_path, a.permanently_deleted_at IS NOT NULL FROM anims a
)
SELECT jsonb_build_object(
  'email', (SELECT email FROM auth.users WHERE id = _user),
  'order', (SELECT jsonb_build_object('id', s.id, 'lifecycle_version', s.lifecycle_version, 'first_delivered_at', s.first_delivered_at,
      'delivery_channel', s.delivery_channel, 'retention_deadline', s.retention_deadline, 'deleted_at', s.deleted_at,
      'recovery_deadline', s.recovery_deadline, 'recovery_hold_until', s.recovery_hold_until, 'purge_started_at', s.purge_started_at,
      'permanently_deleted_at', s.permanently_deleted_at, 'created_at', s.created_at,
      'cleanup_status', (SELECT o.status FROM public.cleanup_operations o WHERE o.entity_type = 'live_order' AND o.entity_id::text = s.id::text LIMIT 1),
      'cleanup_error', (SELECT o.last_error FROM public.cleanup_operations o WHERE o.entity_type = 'live_order' AND o.entity_id::text = s.id::text LIMIT 1)) FROM sess s),
  'cards', coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'status', c.status, 'prompt', c.prompt, 'generator_key', c.generator_key,
      'aspect_ratio', c.aspect_ratio, 'created_at', c.created_at, 'updated_at', c.updated_at, 'deleted_at', c.deleted_at,
      'purge_after', c.purge_after, 'permanently_deleted_at', c.permanently_deleted_at,
      'bucket', c.storage_bucket, 'key', c.storage_path) ORDER BY c.created_at) FROM cards c), '[]'::jsonb),
  'animations', coalesce((SELECT jsonb_agg(jsonb_build_object('id', a.id, 'status', a.status, 'title', a.title, 'source_card_id', a.source_card_id,
      'prompt', a.prompt, 'duration_seconds', a.duration_seconds, 'aspect_ratio', a.aspect_ratio,
      'generator_key', a.generator_key, 'generator_model', a.generator_model,
      'error_code', a.error_code, 'error_message', a.error_message, 'submission_state', a.submission_state,
      'review_required', a.review_required, 'review_reason', a.review_reason,
      'waiting_since', a.capacity_queued_at, 'waiting_until', a.capacity_wait_deadline,
      'greeting_text', a.greeting_text, 'sound_enabled', a.sound_enabled,
      'created_at', a.created_at, 'updated_at', a.updated_at, 'completed_at', a.completed_at,
      'finalized_at', a.finalized_at, 'delivered_at', a.delivered_at, 'deleted_at', a.deleted_at,
      'purge_after', a.purge_after, 'permanently_deleted_at', a.permanently_deleted_at,
      'bucket', a.storage_bucket, 'key', a.storage_path, 'final_bucket', a.final_bucket, 'final_key', a.final_path,
      'final_mime', a.final_mime, 'music_bucket', a.music_storage_bucket, 'music_key', a.music_storage_path) ORDER BY a.created_at) FROM anims a), '[]'::jsonb),
  'files', coalesce((SELECT jsonb_agg(jsonb_build_object('role', f.role, 'item_id', f.item_id, 'bucket', f.bucket, 'key', f.key, 'removed', f.removed,
      'legacy_recorded', CASE WHEN f.bucket = 'r2' THEN NULL ELSE EXISTS (SELECT 1 FROM storage.objects o WHERE o.bucket_id = f.bucket AND o.name = f.key) END,
      'legacy_size', CASE WHEN f.bucket = 'r2' THEN NULL ELSE (SELECT (o.metadata->>'size')::bigint FROM storage.objects o WHERE o.bucket_id = f.bucket AND o.name = f.key LIMIT 1) END,
      'r2', (SELECT jsonb_build_object('status', sp.status, 'size', sp.size_bytes, 'checksum', sp.checksum, 'verified_at', sp.verified_at)
             FROM public.storage_placements sp WHERE f.bucket = 'r2' AND sp.object_key = f.key AND sp.provider = 'r2' LIMIT 1),
      'b2', (SELECT jsonb_build_object('status', sp.status, 'size', sp.size_bytes, 'checksum', sp.checksum, 'verified_at', sp.verified_at, 'error', sp.last_error)
             FROM public.storage_placements sp WHERE f.bucket = 'r2' AND sp.object_key = f.key AND sp.provider = 'b2' LIMIT 1)))
      FROM files f WHERE f.bucket IS NOT NULL AND f.key IS NOT NULL), '[]'::jsonb));
$$;
REVOKE ALL ON FUNCTION public.admin_live_order_details(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_live_order_details(uuid, uuid) TO service_role;