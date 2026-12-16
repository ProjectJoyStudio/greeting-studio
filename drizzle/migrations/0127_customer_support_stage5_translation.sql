-- ===== Translation settings (one row) =====
CREATE TABLE public.support_translation_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  enabled boolean NOT NULL DEFAULT false,
  customer_enabled boolean NOT NULL DEFAULT true,
  internal_enabled boolean NOT NULL DEFAULT true,
  daily_char_limit integer CHECK (daily_char_limit IS NULL OR daily_char_limit BETWEEN 1000 AND 100000000),
  monthly_char_limit integer CHECK (monthly_char_limit IS NULL OR monthly_char_limit BETWEEN 1000 AND 1000000000),
  price_per_million numeric(10,2) CHECK (price_per_million IS NULL OR price_per_million BETWEEN 0 AND 100000),
  price_currency text CHECK (price_currency IS NULL OR price_currency ~ '^[A-Z]{3}$'),
  paused_until timestamptz,
  pause_reason text,
  last_success_at timestamptz,
  last_error_at timestamptz,
  last_error_code text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid
);
INSERT INTO public.support_translation_settings (id, daily_char_limit, monthly_char_limit) VALUES (true, 50000, 300000);

-- The working language each support employee chose.
CREATE TABLE public.support_staff_languages (
  user_id uuid PRIMARY KEY,
  language text NOT NULL CHECK (language IN ('en','ru','uk','pl','de','fr')),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- One stored translation per original and target language. The original is never changed.
CREATE TABLE public.support_translations (
  source_kind text NOT NULL CHECK (source_kind IN ('message','chat','note')),
  source_id uuid NOT NULL,
  target_lang text NOT NULL CHECK (target_lang IN ('en','ru','uk','pl','de','fr')),
  scope_id uuid NOT NULL,
  area text NOT NULL CHECK (area IN ('customer','internal')),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','done','same')),
  body text,
  detected_lang text,
  chars integer NOT NULL DEFAULT 0,
  attempts integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  lease_until timestamptz,
  lease_token uuid,
  error_code text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (source_kind, source_id, target_lang)
);
CREATE INDEX support_translations_pending_idx ON public.support_translations (scope_id, target_lang, created_at) WHERE status = 'pending';
CREATE INDEX support_translations_lease_idx ON public.support_translations (lease_token) WHERE lease_token IS NOT NULL;
COMMENT ON TABLE public.support_translations IS 'Translations of support messages (message), internal chat messages (chat) and internal notes (note), by original and target language. scope_id = the request or the chat. Kept with the original; nothing deletes them (retention: Order 27).';
COMMENT ON COLUMN public.support_messages.translations IS 'DEPRECATED: replaced by support_translations';

CREATE TABLE public.support_translation_usage (
  day date NOT NULL,
  area text NOT NULL CHECK (area IN ('customer','internal')),
  requests integer NOT NULL DEFAULT 0,
  messages integer NOT NULL DEFAULT 0,
  failures integer NOT NULL DEFAULT 0,
  chars bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (day, area)
);

REVOKE ALL ON public.support_translation_settings, public.support_staff_languages, public.support_translations, public.support_translation_usage FROM anon, authenticated;
GRANT ALL ON public.support_translation_settings, public.support_staff_languages, public.support_translations, public.support_translation_usage TO service_role;
ALTER TABLE public.support_translation_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.support_staff_languages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.support_translations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.support_translation_usage ENABLE ROW LEVEL SECURITY;

-- ===== Working language =====
CREATE FUNCTION public.support_set_language(_language text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL OR NOT public.support_staff(v_uid) THEN RAISE EXCEPTION 'support_forbidden' USING ERRCODE = '42501'; END IF;
  IF _language IS NULL OR _language NOT IN ('en','ru','uk','pl','de','fr') THEN RAISE EXCEPTION 'support_invalid'; END IF;
  INSERT INTO public.support_staff_languages (user_id, language) VALUES (v_uid, _language)
  ON CONFLICT (user_id) DO UPDATE SET language = excluded.language, updated_at = now();
END $$;
REVOKE EXECUTE ON FUNCTION public.support_set_language(text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.support_set_language(text) TO authenticated, service_role;

-- ===== Settings: Admin and Super Admin, recorded in the administrative audit log =====
CREATE FUNCTION public.support_translation_settings_save(
  _enabled boolean, _customer boolean, _internal boolean, _daily integer, _monthly integer, _price numeric, _currency text, _resume boolean DEFAULT false
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_currency text := nullif(upper(btrim(coalesce(_currency, ''))), '');
  v_before jsonb;
  v_after jsonb;
BEGIN
  IF v_uid IS NULL OR NOT public.is_full_admin(v_uid) THEN RAISE EXCEPTION 'support_forbidden' USING ERRCODE = '42501'; END IF;
  IF _enabled IS NULL OR _customer IS NULL OR _internal IS NULL
    OR (_daily IS NOT NULL AND _daily NOT BETWEEN 1000 AND 100000000)
    OR (_monthly IS NOT NULL AND _monthly NOT BETWEEN 1000 AND 1000000000)
    OR (_price IS NOT NULL AND (_price NOT BETWEEN 0 AND 100000 OR v_currency IS NULL))
    OR (v_currency IS NOT NULL AND v_currency !~ '^[A-Z]{3}$') THEN
    RAISE EXCEPTION 'support_invalid';
  END IF;
  SELECT jsonb_build_object('enabled', enabled, 'customer_enabled', customer_enabled, 'internal_enabled', internal_enabled,
    'daily_char_limit', daily_char_limit, 'monthly_char_limit', monthly_char_limit, 'price_per_million', price_per_million,
    'price_currency', price_currency, 'paused_until', paused_until)
  INTO v_before FROM public.support_translation_settings WHERE id FOR UPDATE;
  UPDATE public.support_translation_settings SET
    enabled = _enabled, customer_enabled = _customer, internal_enabled = _internal,
    daily_char_limit = _daily, monthly_char_limit = _monthly,
    price_per_million = _price, price_currency = CASE WHEN _price IS NULL THEN NULL ELSE v_currency END,
    paused_until = CASE WHEN coalesce(_resume, false) THEN NULL ELSE paused_until END,
    pause_reason = CASE WHEN coalesce(_resume, false) THEN NULL ELSE pause_reason END,
    updated_at = now(), updated_by = v_uid
  WHERE id;
  SELECT jsonb_build_object('enabled', enabled, 'customer_enabled', customer_enabled, 'internal_enabled', internal_enabled,
    'daily_char_limit', daily_char_limit, 'monthly_char_limit', monthly_char_limit, 'price_per_million', price_per_million,
    'price_currency', price_currency, 'paused_until', paused_until)
  INTO v_after FROM public.support_translation_settings WHERE id;
  INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
  VALUES (v_uid, 'support.translation_settings_updated', 'support_translation_settings', 'global', v_before, v_after);
END $$;
REVOKE EXECUTE ON FUNCTION public.support_translation_settings_save(boolean, boolean, boolean, integer, integer, numeric, text, boolean) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.support_translation_settings_save(boolean, boolean, boolean, integer, integer, numeric, text, boolean) TO authenticated, service_role;

-- ===== Work queue (server only) =====
-- Takes waiting translations of one conversation and language for one provider request. Claims are
-- serialized on the settings row, so a refresh or a second tab never sends the same text twice and
-- the character limits are never passed. The characters are reserved here and given back on failure.
CREATE FUNCTION public.support_translation_claim(_kind text, _scope uuid, _target text, _limit integer DEFAULT 20, _max_chars integer DEFAULT 30000)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_set public.support_translation_settings%ROWTYPE;
  v_area text := CASE WHEN _kind = 'message' THEN 'customer' ELSE 'internal' END;
  v_today date := (now() AT TIME ZONE 'utc')::date;
  v_token uuid := gen_random_uuid();
  v_day bigint;
  v_month bigint;
  v_budget bigint;
  v_rows jsonb := '[]'::jsonb;
  v_taken integer := 0;
  v_chars bigint := 0;
  v_state text := 'ok';
  v_len integer;
  r record;
BEGIN
  SELECT * INTO v_set FROM public.support_translation_settings WHERE id FOR UPDATE;
  IF NOT FOUND OR NOT v_set.enabled OR (v_area = 'customer' AND NOT v_set.customer_enabled) OR (v_area = 'internal' AND NOT v_set.internal_enabled) THEN
    RETURN jsonb_build_object('state', 'off', 'rows', '[]'::jsonb);
  END IF;
  IF v_set.paused_until IS NOT NULL AND v_set.paused_until > now() THEN
    RETURN jsonb_build_object('state', 'paused', 'rows', '[]'::jsonb);
  END IF;
  SELECT coalesce(sum(chars), 0) INTO v_day FROM public.support_translation_usage WHERE day = v_today;
  SELECT coalesce(sum(chars), 0) INTO v_month FROM public.support_translation_usage WHERE day >= date_trunc('month', v_today)::date;
  v_budget := least(
    coalesce(v_set.daily_char_limit - v_day, 4000000000),
    coalesce(v_set.monthly_char_limit - v_month, 4000000000),
    least(greatest(coalesce(_max_chars, 30000), 1), 100000));
  FOR r IN
    SELECT t.source_id, src.body
    FROM public.support_translations t
    JOIN LATERAL (
      SELECT m.body FROM public.support_messages m WHERE _kind = 'message' AND m.id = t.source_id AND m.request_id = _scope AND NOT m.internal
      UNION ALL
      SELECT c.body FROM public.support_chat_messages c WHERE _kind = 'chat' AND c.id = t.source_id AND c.chat_id = _scope
      UNION ALL
      SELECT n.body FROM public.support_notes n WHERE _kind = 'note' AND n.id = t.source_id AND n.request_id = _scope
    ) src ON true
    WHERE t.source_kind = _kind AND t.scope_id = _scope AND t.target_lang = _target AND t.status = 'pending'
      AND t.next_attempt_at <= now() AND (t.lease_until IS NULL OR t.lease_until < now())
    ORDER BY t.created_at
    LIMIT least(greatest(coalesce(_limit, 20), 1), 40)
  LOOP
    v_len := length(r.body);
    IF v_len = 0 THEN
      UPDATE public.support_translations SET status = 'same', updated_at = now()
      WHERE source_kind = _kind AND source_id = r.source_id AND target_lang = _target;
      CONTINUE;
    END IF;
    IF v_len > v_budget THEN
      IF v_taken = 0 THEN v_state := 'limit'; END IF;
      EXIT;
    END IF;
    UPDATE public.support_translations
    SET lease_until = now() + interval '60 seconds', lease_token = v_token, attempts = attempts + 1, chars = v_len, updated_at = now()
    WHERE source_kind = _kind AND source_id = r.source_id AND target_lang = _target;
    v_budget := v_budget - v_len;
    v_chars := v_chars + v_len;
    v_taken := v_taken + 1;
    v_rows := v_rows || jsonb_build_object('id', r.source_id, 'body', r.body);
  END LOOP;
  IF v_taken > 0 THEN
    INSERT INTO public.support_translation_usage (day, area, chars) VALUES (v_today, v_area, v_chars)
    ON CONFLICT (day, area) DO UPDATE SET chars = public.support_translation_usage.chars + excluded.chars;
  END IF;
  RETURN jsonb_build_object('state', v_state, 'token', v_token, 'rows', v_rows);
END $$;

-- Stores the answer of one provider request. _results: [{id, text, detected, skip}]; rows of the
-- claim that are not in it failed with _error and wait for their next attempt.
CREATE FUNCTION public.support_translation_finish(_token uuid, _results jsonb, _error text, _pause_seconds integer DEFAULT 0)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_today date := (now() AT TIME ZONE 'utc')::date;
  v_area text;
  v_area2 text;
  v_done integer := 0;
  v_failed integer := 0;
  v_failed_chars bigint := 0;
BEGIN
  IF _token IS NULL THEN RETURN; END IF;
  WITH res AS (
    SELECT (x->>'id')::uuid AS id, x->>'text' AS txt, lower(left(coalesce(x->>'detected', ''), 2)) AS det,
      coalesce((x->>'skip')::boolean, false) AS skip
    FROM jsonb_array_elements(coalesce(_results, '[]'::jsonb)) x
  ), upd AS (
    UPDATE public.support_translations t SET
      status = CASE WHEN res.skip OR res.det = t.target_lang OR res.txt IS NULL OR btrim(res.txt) = '' THEN 'same' ELSE 'done' END,
      body = CASE WHEN res.skip OR res.det = t.target_lang OR res.txt IS NULL OR btrim(res.txt) = '' THEN NULL ELSE res.txt END,
      detected_lang = nullif(res.det, ''),
      error_code = CASE WHEN res.skip THEN 'protected' END,
      lease_until = NULL, lease_token = NULL, updated_at = now()
    FROM res
    WHERE t.lease_token = _token AND t.source_id = res.id AND t.status = 'pending'
    RETURNING t.area
  )
  SELECT count(*), max(area) INTO v_done, v_area FROM upd;

  WITH failed AS (
    UPDATE public.support_translations t SET
      lease_until = NULL, lease_token = NULL, error_code = coalesce(_error, 'unknown'),
      next_attempt_at = now() + CASE WHEN t.attempts <= 1 THEN interval '1 minute' WHEN t.attempts = 2 THEN interval '10 minutes'
        WHEN t.attempts = 3 THEN interval '1 hour' ELSE interval '1 day' END,
      updated_at = now()
    WHERE t.lease_token = _token AND t.status = 'pending'
    RETURNING t.area, t.chars
  )
  SELECT count(*), coalesce(sum(chars), 0), max(area) INTO v_failed, v_failed_chars, v_area2 FROM failed;
  v_area := coalesce(v_area, v_area2);

  IF v_area IS NOT NULL THEN
    INSERT INTO public.support_translation_usage (day, area, requests, messages, failures, chars)
    VALUES (v_today, v_area, 1, v_done, v_failed, 0)
    ON CONFLICT (day, area) DO UPDATE SET
      requests = public.support_translation_usage.requests + 1,
      messages = public.support_translation_usage.messages + excluded.messages,
      failures = public.support_translation_usage.failures + excluded.failures,
      chars = greatest(public.support_translation_usage.chars - v_failed_chars, 0);
  END IF;
  UPDATE public.support_translation_settings SET
    last_success_at = CASE WHEN v_done > 0 THEN now() ELSE last_success_at END,
    last_error_at = CASE WHEN _error IS NOT NULL THEN now() ELSE last_error_at END,
    last_error_code = CASE WHEN _error IS NOT NULL THEN _error ELSE last_error_code END,
    paused_until = CASE WHEN coalesce(_pause_seconds, 0) > 0 THEN now() + make_interval(secs => least(_pause_seconds, 86400)) ELSE paused_until END,
    pause_reason = CASE WHEN coalesce(_pause_seconds, 0) > 0 THEN _error ELSE pause_reason END
  WHERE id;
END $$;

CREATE FUNCTION public.support_translation_stats() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH d AS (SELECT (now() AT TIME ZONE 'utc')::date AS today),
  periods AS (
    SELECT 'today' AS period, u.* FROM public.support_translation_usage u, d WHERE u.day = d.today
    UNION ALL
    SELECT 'month', u.* FROM public.support_translation_usage u, d WHERE u.day >= date_trunc('month', d.today)::date
    UNION ALL
    SELECT 'last30', u.* FROM public.support_translation_usage u, d WHERE u.day > d.today - 30
  ), grouped AS (
    SELECT period, area, sum(chars) AS chars, sum(requests) AS requests, sum(messages) AS messages, sum(failures) AS failures
    FROM periods GROUP BY period, area
  )
  SELECT jsonb_build_object(
    'usage', coalesce((SELECT jsonb_agg(to_jsonb(g)) FROM grouped g), '[]'::jsonb),
    'pending', (SELECT count(*) FROM public.support_translations WHERE status = 'pending'),
    'stored', (SELECT count(*) FROM public.support_translations WHERE status = 'done'))
$$;

REVOKE EXECUTE ON FUNCTION public.support_translation_claim(text, uuid, text, integer, integer) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.support_translation_finish(uuid, jsonb, text, integer) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.support_translation_stats() FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.support_translation_claim(text, uuid, text, integer, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.support_translation_finish(uuid, jsonb, text, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.support_translation_stats() TO service_role;

-- ===== Order 23 fix: live signal for internal notes =====
-- Notes are closed to browsers; this row (no text) tells permitted staff that the notes of a request changed.
CREATE TABLE public.support_note_signals (
  request_id uuid PRIMARY KEY REFERENCES public.support_requests(id),
  rev bigint NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON public.support_note_signals FROM anon, authenticated;
GRANT SELECT ON public.support_note_signals TO authenticated;
GRANT ALL ON public.support_note_signals TO service_role;
ALTER TABLE public.support_note_signals ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Staff with the notes permission hear note changes of requests they may open" ON public.support_note_signals
  FOR SELECT TO authenticated
  USING ((select public.support_can((select auth.uid()), 'internal_notes')) AND public.support_can_open((select auth.uid()), request_id));
ALTER PUBLICATION supabase_realtime ADD TABLE public.support_note_signals;

CREATE FUNCTION public.support_note_added() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  INSERT INTO public.support_note_signals (request_id, rev) VALUES (NEW.request_id, 1)
  ON CONFLICT (request_id) DO UPDATE SET rev = public.support_note_signals.rev + 1, updated_at = now();
  RETURN NULL;
END $$;
REVOKE EXECUTE ON FUNCTION public.support_note_added() FROM public, anon, authenticated;
CREATE TRIGGER support_note_added AFTER INSERT ON public.support_notes
  FOR EACH ROW EXECUTE FUNCTION public.support_note_added();

-- ===== Order 23 fix: administrators in the colleague search =====
-- Admin and Super Admin accounts hold every support permission, so they can be written to even
-- without an operator record. Their name is the operator display name when there is one, else the profile name.
CREATE OR REPLACE FUNCTION public.support_chat_directory(_viewer uuid, _q text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(jsonb_agg(to_jsonb(d) ORDER BY d.name NULLS LAST, d.user_id), '[]'::jsonb) FROM (
    SELECT p.user_id, p.name, p.job_title, p.availability, p.connected, true AS reachable, p.admin
    FROM (
      SELECT o.user_id, o.display_name AS name, o.job_title, o.availability,
        (o.last_seen_at IS NOT NULL AND o.last_seen_at > now() - make_interval(secs => s.presence_seconds)) AS connected,
        false AS admin
      FROM public.support_operators o CROSS JOIN public.support_settings s
      WHERE o.active AND o.permissions @> ARRAY['view_requests','internal_chat'] AND NOT public.is_full_admin(o.user_id)
      UNION ALL
      SELECT a.user_id, coalesce(o.display_name, nullif(btrim(pr.display_name), '')) AS name, o.job_title,
        coalesce(o.availability, 'offline') AS availability,
        (o.last_seen_at IS NOT NULL AND o.last_seen_at > now() - make_interval(secs => s.presence_seconds)) AS connected,
        true AS admin
      FROM (SELECT DISTINCT user_id FROM public.user_roles WHERE role IN ('admin','super_admin')) a
      CROSS JOIN public.support_settings s
      LEFT JOIN public.support_operators o ON o.user_id = a.user_id
      LEFT JOIN public.profiles pr ON pr.id = a.user_id
    ) p
    WHERE public.support_can(_viewer, 'internal_chat') AND p.user_id <> _viewer
      AND (nullif(btrim(coalesce(_q, '')), '') IS NULL
        OR position(lower(btrim(_q)) in lower(coalesce(p.name, ''))) > 0
        OR position(lower(btrim(_q)) in lower(coalesce(p.job_title, ''))) > 0)
    ORDER BY p.name NULLS LAST, p.user_id
    LIMIT 50
  ) d
$$;

CREATE OR REPLACE FUNCTION public.support_chat_list(_viewer uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id', c.id, 'kind', c.kind, 'last_at', c.last_message_at,
    'unread', greatest(c.message_count - coalesce(m.seen_count, 0), 0),
    'other', CASE WHEN c.kind = 'direct' THEN (
      SELECT jsonb_build_object(
        'user_id', x.user_id, 'name', coalesce(o.display_name, CASE WHEN public.is_full_admin(x.user_id) THEN nullif(btrim(pr.display_name), '') END),
        'job_title', o.job_title,
        'availability', coalesce(o.availability, 'offline'),
        'connected', o.last_seen_at IS NOT NULL AND o.last_seen_at > now() - make_interval(secs => s.presence_seconds),
        'reachable', public.support_can(x.user_id, 'internal_chat'),
        'admin', public.is_full_admin(x.user_id))
      FROM public.support_chat_members x
      LEFT JOIN public.support_operators o ON o.user_id = x.user_id
      LEFT JOIN public.profiles pr ON pr.id = x.user_id
      CROSS JOIN public.support_settings s
      WHERE x.chat_id = c.id AND x.user_id <> _viewer LIMIT 1) END
  ) ORDER BY (c.kind = 'team') DESC, c.last_message_at DESC NULLS LAST, c.id), '[]'::jsonb)
  FROM public.support_chats c
  LEFT JOIN public.support_chat_members m ON m.chat_id = c.id AND m.user_id = _viewer
  WHERE public.support_can(_viewer, 'internal_chat') AND (c.kind = 'team' OR m.user_id IS NOT NULL)
$$;