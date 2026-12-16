-- ===== Order 25.1: joint customer assistance, targeted completion =====

-- 1. The permitted changes, extended. Still only non-destructive, free editor functions;
--    the customer's own open editor validates and clamps every value again before applying it.
CREATE OR REPLACE FUNCTION public.support_assist_valid(_product text, _field text, _value jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path = public AS $$
DECLARE
  f text := _field;
  t text := jsonb_typeof(_value);
  v text := _value #>> '{}';
  mx integer;
  uuid_re constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
BEGIN
  IF _field IS NULL OR _value IS NULL THEN RETURN false; END IF;
  IF _product = 'video_greeting' THEN
    mx := CASE f WHEN 'recipient' THEN 120 WHEN 'occasion' THEN 120 WHEN 'scene' THEN 4000 WHEN 'greeting' THEN 4000 WHEN 'action' THEN 2000 END;
    IF mx IS NOT NULL THEN RETURN t = 'string' AND length(v) <= mx; END IF;
    IF f = 'music' THEN RETURN t = 'string' AND (v = '' OR v ~ uuid_re); END IF;
    IF f IN ('voiceLevel','musicLevel') THEN RETURN t = 'number' AND v::numeric BETWEEN 0 AND 1; END IF;
    RETURN false;
  ELSIF _product = 'memory_book' THEN
    IF f !~ '^p(-1|[0-9]{1,3})\.[A-Za-z]{1,20}$' THEN RETURN false; END IF;
    f := split_part(f, '.', 2);
    mx := 4000;
    IF f = 'layout' THEN RETURN t = 'string' AND v ~ '^[a-z_]{1,40}$'; END IF;
    IF f IN ('slots','frame','decorations') THEN
      IF t <> 'string' OR length(v) > 12000 THEN RETURN false; END IF;
      BEGIN
        RETURN jsonb_typeof(v::jsonb) = CASE WHEN f = 'frame' THEN 'object' ELSE 'array' END;
      EXCEPTION WHEN others THEN RETURN false;
      END;
    END IF;
  ELSIF _product = 'create_card' THEN
    mx := 4000;
    IF f = 'variant' THEN RETURN t = 'string' AND v ~ uuid_re; END IF;
  ELSIF _product = 'live_card' THEN
    mx := 2000;
    IF f = 'music' THEN RETURN t = 'string' AND (v = '' OR v ~ uuid_re); END IF;
    IF f = 'musicVolume' THEN RETURN t = 'string' AND v IN ('quiet','medium','louder'); END IF;
  ELSE
    RETURN false;
  END IF;
  -- The shared text look of cards, Live Cards and Memory Book pages.
  IF f = 'text' THEN RETURN t = 'string' AND length(v) <= mx; END IF;
  IF f IN ('fontSize','x','y','width') THEN RETURN t = 'number' AND v::numeric BETWEEN 0 AND 100; END IF;
  IF f = 'backgroundOpacity' THEN RETURN t = 'number' AND v::numeric BETWEEN 0 AND 1; END IF;
  IF f IN ('color','outlineColor','backgroundColor') THEN RETURN t = 'string' AND v ~ '^#[0-9a-fA-F]{6}$'; END IF;
  IF f = 'align' THEN RETURN t = 'string' AND v IN ('left','center','right'); END IF;
  IF f = 'fontFamily' THEN RETURN t = 'string' AND length(v) BETWEEN 1 AND 120; END IF;
  IF f IN ('shadow','outline','background') THEN RETURN t = 'boolean'; END IF;
  RETURN false;
END $$;

-- 2. The customer's editor may report a little more (page layout, photo placement, decorations).
CREATE OR REPLACE FUNCTION public.support_assist_presence(_session uuid, _state jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid uuid := auth.uid();
  s public.support_assist_sessions%ROWTYPE;
  v_changed boolean;
BEGIN
  IF v_uid IS NULL OR NOT EXISTS (SELECT 1 FROM public.support_assist_sessions WHERE id = _session AND customer_id = v_uid) THEN
    RAISE EXCEPTION 'support_forbidden' USING ERRCODE = '42501';
  END IF;
  IF _state IS NOT NULL AND (jsonb_typeof(_state) <> 'object' OR pg_column_size(_state) > 60000) THEN RAISE EXCEPTION 'support_invalid'; END IF;
  s := public.support_assist_check(_session);
  IF s.status <> 'active' THEN RETURN jsonb_build_object('status', s.status, 'reason', s.end_reason); END IF;
  v_changed := _state IS NOT NULL AND (_state IS DISTINCT FROM s.project_state OR s.editor_seen_at IS NULL OR s.editor_seen_at < now() - interval '60 seconds');
  UPDATE public.support_assist_sessions SET
    customer_seen_at = now(),
    editor_seen_at = CASE WHEN _state IS NULL THEN editor_seen_at ELSE now() END,
    project_state = coalesce(_state, project_state),
    state_at = CASE WHEN v_changed THEN now() ELSE state_at END
  WHERE id = s.id;
  IF v_changed THEN PERFORM public.support_assist_ring(s.id); END IF;
  RETURN jsonb_build_object('status', 'active', 'expires_at', s.expires_at, 'actions', coalesce((
    SELECT jsonb_agg(jsonb_build_object('id', a.id, 'field', a.field, 'value', a.value, 'base', a.base) ORDER BY a.seq)
    FROM public.support_assist_actions a WHERE a.session_id = s.id AND a.status = 'sent'), '[]'::jsonb));
END $$;

-- 3. Signing out ends every running session of the customer at once.
CREATE FUNCTION public.support_assist_logout() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid uuid := auth.uid();
  r record;
  v_count integer := 0;
BEGIN
  IF v_uid IS NULL THEN RETURN jsonb_build_object('ended', 0); END IF;
  FOR r IN SELECT id FROM public.support_assist_sessions WHERE customer_id = v_uid AND status = 'active' FOR UPDATE LOOP
    PERFORM public.support_assist_close(r.id, 'customer_logout', 'customer', v_uid);
    v_count := v_count + 1;
  END LOOP;
  RETURN jsonb_build_object('ended', v_count);
END $$;

-- 4. Is joint assistance switched on: lets a signed-in customer's page listen for a question only then.
CREATE FUNCTION public.support_assist_on() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce((SELECT enabled FROM public.support_assist_settings WHERE id), false)
$$;

-- 5. The operator opened the project preview of their own running session: recorded once per session.
CREATE FUNCTION public.support_assist_viewed(_session uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid uuid := auth.uid();
  s public.support_assist_sessions%ROWTYPE;
BEGIN
  IF v_uid IS NULL OR NOT EXISTS (SELECT 1 FROM public.support_assist_sessions WHERE id = _session AND operator_id = v_uid) THEN
    RAISE EXCEPTION 'support_forbidden' USING ERRCODE = '42501';
  END IF;
  s := public.support_assist_check(_session);
  IF s.status <> 'active' THEN RETURN jsonb_build_object('status', s.status, 'reason', s.end_reason); END IF;
  IF NOT EXISTS (SELECT 1 FROM public.support_assist_events WHERE session_id = s.id AND kind = 'preview_opened') THEN
    INSERT INTO public.support_assist_events (session_id, kind, actor_type, actor_id, detail)
    VALUES (s.id, 'preview_opened', 'operator', v_uid, jsonb_build_object('product', s.product, 'project', s.project_id));
  END IF;
  RETURN jsonb_build_object('status', 'active');
END $$;

REVOKE EXECUTE ON FUNCTION public.support_assist_logout() FROM public, anon;
REVOKE EXECUTE ON FUNCTION public.support_assist_on() FROM public, anon;
REVOKE EXECUTE ON FUNCTION public.support_assist_viewed(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.support_assist_logout() TO authenticated;
GRANT EXECUTE ON FUNCTION public.support_assist_on() TO authenticated;
GRANT EXECUTE ON FUNCTION public.support_assist_viewed(uuid) TO authenticated;