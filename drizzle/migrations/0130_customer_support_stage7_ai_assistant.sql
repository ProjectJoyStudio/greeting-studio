-- ===== Order 26, stage 7: AI support assistant. Everything is off until the owner authorizes it. =====

-- 1. Permissions: AI-assisted replies and the knowledge base. Administrators hold them like the other support permissions.
CREATE OR REPLACE FUNCTION public.support_perms() RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT ARRAY['view_requests','answer_requests','view_customer_history','view_customer_projects',
    'transfer_requests','change_priority_status','close_reopen','manage_assignments',
    'view_all_customers','internal_chat','internal_notes','joint_assistance','ai_replies','knowledge_base']
$$;

-- 2. Settings (one row).
CREATE TABLE public.support_ai_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  enabled boolean NOT NULL DEFAULT false,
  customer_enabled boolean NOT NULL DEFAULT false,
  operator_enabled boolean NOT NULL DEFAULT false,
  daily_limit integer NOT NULL DEFAULT 200 CHECK (daily_limit BETWEEN 1 AND 1000000),
  monthly_limit integer NOT NULL DEFAULT 3000 CHECK (monthly_limit BETWEEN 1 AND 10000000),
  max_concurrent integer NOT NULL DEFAULT 3 CHECK (max_concurrent BETWEEN 1 AND 20),
  max_context_chars integer NOT NULL DEFAULT 6000 CHECK (max_context_chars BETWEEN 1000 AND 30000),
  max_reply_chars integer NOT NULL DEFAULT 1200 CHECK (max_reply_chars BETWEEN 200 AND 4000),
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
INSERT INTO public.support_ai_settings (id) VALUES (true);

-- 3. Knowledge base.
CREATE TABLE public.support_kb_articles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('article','faq')),
  product text NOT NULL DEFAULT 'general' CHECK (product ~ '^[a-z_]{1,40}$'),
  topic text,
  language text NOT NULL CHECK (language IN ('en','ru','uk','pl','de','fr')),
  title text NOT NULL,
  body text NOT NULL,
  keywords text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','approved')),
  enabled boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  approved_by uuid,
  approved_at timestamptz
);
CREATE INDEX support_kb_articles_list_idx ON public.support_kb_articles (updated_at DESC, id DESC);
CREATE INDEX support_kb_articles_usable_idx ON public.support_kb_articles (language, kind) WHERE status = 'approved' AND enabled;

CREATE TABLE public.support_kb_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  article_id uuid NOT NULL REFERENCES public.support_kb_articles(id),
  version integer NOT NULL,
  action text NOT NULL,
  snapshot jsonb NOT NULL,
  actor_id uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX support_kb_history_article_idx ON public.support_kb_history (article_id, created_at DESC);
CREATE TRIGGER support_kb_history_locked BEFORE UPDATE OR DELETE ON public.support_kb_history
  FOR EACH ROW EXECUTE FUNCTION public.support_assist_history_guard();
CREATE TRIGGER support_kb_articles_kept BEFORE DELETE ON public.support_kb_articles
  FOR EACH ROW EXECUTE FUNCTION public.support_assist_history_guard();

-- 4. The assistant's state on a request.
ALTER TABLE public.support_requests
  ADD COLUMN ai_state text NOT NULL DEFAULT 'none' CHECK (ai_state IN ('none','active','handed_over')),
  ADD COLUMN ai_handover_reason text,
  ADD COLUMN ai_handover_at timestamptz,
  ADD COLUMN ai_answers integer NOT NULL DEFAULT 0;
CREATE INDEX support_requests_ai_idx ON public.support_requests (ai_state) WHERE ai_state <> 'none';
GRANT SELECT (ai_state, ai_handover_reason) ON public.support_requests TO authenticated;

-- 5. One record per AI step, and the questions passed to a person.
CREATE TABLE public.support_ai_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL REFERENCES public.support_requests(id),
  kind text NOT NULL CHECK (kind IN ('customer','suggest','summary')),
  message_id uuid REFERENCES public.support_messages(id),
  actor_id uuid,
  status text NOT NULL DEFAULT 'running' CHECK (status IN ('running','faq','answered','handover','done','failed','discarded')),
  paid boolean NOT NULL DEFAULT false,
  paid_at timestamptz,
  reason text,
  article_id uuid,
  language text,
  chars_in integer NOT NULL DEFAULT 0,
  chars_out integer NOT NULL DEFAULT 0,
  tokens_in integer,
  tokens_out integer,
  cost numeric(12,4),
  error_code text,
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);
CREATE UNIQUE INDEX support_ai_runs_message_idx ON public.support_ai_runs (message_id) WHERE kind = 'customer';
CREATE UNIQUE INDEX support_ai_runs_staff_running_idx ON public.support_ai_runs (request_id, actor_id, kind) WHERE status = 'running' AND kind <> 'customer';
CREATE INDEX support_ai_runs_created_idx ON public.support_ai_runs (created_at DESC);
CREATE INDEX support_ai_runs_request_idx ON public.support_ai_runs (request_id);
CREATE INDEX support_ai_runs_paid_idx ON public.support_ai_runs (paid_at) WHERE paid;
CREATE INDEX support_ai_runs_running_idx ON public.support_ai_runs (created_at) WHERE status = 'running';

CREATE TABLE public.support_ai_unanswered (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL REFERENCES public.support_requests(id),
  run_id uuid,
  reason text NOT NULL,
  question text NOT NULL DEFAULT '',
  language text,
  section text,
  created_at timestamptz NOT NULL DEFAULT now(),
  reviewed_at timestamptz,
  reviewed_by uuid
);
CREATE INDEX support_ai_unanswered_open_idx ON public.support_ai_unanswered (created_at DESC) WHERE reviewed_at IS NULL;
CREATE INDEX support_ai_unanswered_recent_idx ON public.support_ai_unanswered (created_at DESC, id DESC);
CREATE INDEX support_ai_unanswered_request_idx ON public.support_ai_unanswered (request_id);

REVOKE ALL ON public.support_ai_settings, public.support_kb_articles, public.support_kb_history, public.support_ai_runs, public.support_ai_unanswered FROM anon, authenticated;
GRANT ALL ON public.support_ai_settings, public.support_kb_articles, public.support_kb_history, public.support_ai_runs, public.support_ai_unanswered TO service_role;
ALTER TABLE public.support_ai_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.support_kb_articles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.support_kb_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.support_ai_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.support_ai_unanswered ENABLE ROW LEVEL SECURITY;
COMMENT ON TABLE public.support_ai_runs IS 'AI support assistant: one row per step. Nothing deletes them (retention: Order 27).';
COMMENT ON TABLE public.support_ai_unanswered IS 'Questions the AI assistant passed to a person. Nothing deletes them (retention: Order 27).';

-- 6. Is the assistant answering customers at all.
CREATE FUNCTION public.support_ai_on() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce((SELECT enabled AND customer_enabled FROM public.support_ai_settings WHERE id), false)
$$;
REVOKE EXECUTE ON FUNCTION public.support_ai_on() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.support_ai_on() TO authenticated, service_role;

-- 7. A person takes over: the assistant never answers this request again.
CREATE FUNCTION public.support_ai_takeover() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF OLD.ai_state = 'active' AND NEW.ai_state = 'active'
     AND (NEW.assigned_to IS NOT NULL OR NEW.first_response_at IS NOT NULL OR NEW.last_author_type = 'operator' OR NEW.status IN ('in_progress','closed')) THEN
    NEW.ai_state := 'handed_over';
    NEW.ai_handover_reason := 'operator';
    NEW.ai_handover_at := now();
  END IF;
  RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION public.support_ai_takeover() FROM public, anon, authenticated;
CREATE TRIGGER support_ai_takeover BEFORE UPDATE ON public.support_requests
  FOR EACH ROW EXECUTE FUNCTION public.support_ai_takeover();

-- Automatic assignment leaves a request alone while the assistant waits for the customer's answer.
CREATE OR REPLACE FUNCTION public.support_auto_assign(_request uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_set public.support_settings%ROWTYPE;
  v_request public.support_requests%ROWTYPE;
  v_operator uuid;
BEGIN
  SELECT * INTO v_set FROM public.support_settings WHERE id;
  IF NOT coalesce(v_set.auto_assign, false) THEN RETURN NULL; END IF;
  SELECT * INTO v_request FROM public.support_requests WHERE id = _request FOR UPDATE;
  IF NOT FOUND OR v_request.assigned_to IS NOT NULL OR v_request.status IN ('resolved','closed') THEN RETURN NULL; END IF;
  IF v_request.ai_state = 'active' AND v_request.last_author_type = 'assistant' THEN RETURN NULL; END IF;
  SELECT o.user_id INTO v_operator
  FROM public.support_operators o
  WHERE o.active AND o.availability = 'online'
    AND o.last_seen_at > now() - make_interval(secs => v_set.presence_seconds)
    AND o.permissions @> ARRAY['view_requests','answer_requests']
    AND (cardinality(o.products) = 0 OR v_request.section IS NULL OR v_request.section = ANY(o.products))
    AND public.support_operator_load(o.user_id) < coalesce(o.max_active, v_set.default_max_active)
  ORDER BY public.support_operator_load(o.user_id), o.last_assigned_at NULLS FIRST
  LIMIT 1
  FOR UPDATE OF o SKIP LOCKED;
  IF v_operator IS NULL THEN RETURN NULL; END IF;
  PERFORM public.support_set_assignee(v_request.id, NULL, v_operator, 'auto', NULL);
  RETURN v_operator;
END $$;

-- While automatic customer replies are on, a new request is first offered to the assistant; the hand-over assigns it.
CREATE OR REPLACE FUNCTION public.support_request_created() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  BEGIN
    IF NOT public.support_ai_on() THEN PERFORM public.support_auto_assign(NEW.id); END IF;
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;
  RETURN NULL;
END $$;

-- Hands a request over to people. Returns false when it already was (or is finished).
CREATE FUNCTION public.support_ai_handover(_request uuid, _reason text, _run uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_request public.support_requests%ROWTYPE;
  v_question text;
  v_lang text;
BEGIN
  SELECT * INTO v_request FROM public.support_requests WHERE id = _request FOR UPDATE;
  IF NOT FOUND OR v_request.ai_state = 'handed_over' OR v_request.status IN ('resolved','closed') THEN RETURN false; END IF;
  IF v_request.status = 'waiting_customer' THEN
    INSERT INTO public.support_status_history (request_id, from_status, to_status, actor_type, note)
    VALUES (v_request.id, v_request.status, 'open', 'assistant', left(_reason, 60));
  END IF;
  UPDATE public.support_requests SET
    ai_state = 'handed_over', ai_handover_reason = left(_reason, 60), ai_handover_at = now(),
    status = CASE WHEN status = 'waiting_customer' THEN 'open' ELSE status END, updated_at = now()
  WHERE id = v_request.id;
  IF _reason NOT IN ('customer_request', 'operator') THEN
    SELECT left(m.body, 500), m.language INTO v_question, v_lang FROM public.support_messages m
    WHERE m.request_id = v_request.id AND m.author_type = 'customer' AND NOT m.internal ORDER BY m.seq DESC LIMIT 1;
    INSERT INTO public.support_ai_unanswered (request_id, run_id, reason, question, language, section)
    VALUES (v_request.id, _run, left(_reason, 60), coalesce(v_question, ''), coalesce(v_lang, v_request.language), v_request.section);
  END IF;
  BEGIN
    PERFORM public.support_auto_assign(v_request.id);
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;
  RETURN true;
END $$;
REVOKE EXECUTE ON FUNCTION public.support_ai_handover(uuid, text, uuid) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.support_ai_handover(uuid, text, uuid) TO service_role;

-- The customer asks for a person.
CREATE FUNCTION public.support_ai_request_human(_request uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_state text;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'support_unauthorized'; END IF;
  SELECT ai_state INTO v_state FROM public.support_requests WHERE id = _request AND user_id = v_uid;
  IF NOT FOUND THEN RAISE EXCEPTION 'support_not_found'; END IF;
  IF v_state = 'active' AND public.support_ai_handover(_request, 'customer_request', NULL) THEN RETURN 'handed_over'; END IF;
  RETURN (SELECT ai_state FROM public.support_requests WHERE id = _request);
END $$;
REVOKE EXECUTE ON FUNCTION public.support_ai_request_human(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.support_ai_request_human(uuid) TO authenticated, service_role;

-- 8. Work queue (server only). Every step is serialized on the settings row, so a refresh, a second
-- tab or two operators never start the same step twice and the limits are never passed.
-- Lock order: settings, then the request.
CREATE FUNCTION public.support_ai_claim(_request uuid, _kind text, _actor uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_set public.support_ai_settings%ROWTYPE;
  v_request public.support_requests%ROWTYPE;
  v_last record;
  v_run uuid;
  r record;
BEGIN
  SELECT * INTO v_set FROM public.support_ai_settings WHERE id FOR UPDATE;
  -- A step that never finished (a stopped server request) is closed; its customer question goes to a person.
  FOR r IN SELECT id, request_id, kind FROM public.support_ai_runs WHERE status = 'running' AND created_at < now() - interval '3 minutes' LOOP
    UPDATE public.support_ai_runs SET status = 'failed', reason = 'expired', error_code = 'expired', finished_at = now() WHERE id = r.id;
    IF r.kind = 'customer' THEN PERFORM public.support_ai_handover(r.request_id, 'ai_unavailable', r.id); END IF;
  END LOOP;

  IF _kind = 'customer' THEN
    SELECT * INTO v_request FROM public.support_requests WHERE id = _request FOR UPDATE;
    IF NOT FOUND OR v_request.ai_state = 'handed_over' OR v_request.assigned_to IS NOT NULL
       OR v_request.first_response_at IS NOT NULL OR v_request.status <> 'open' THEN
      RETURN jsonb_build_object('state', 'skip');
    END IF;
    SELECT m.id, m.author_type, m.language INTO v_last FROM public.support_messages m
    WHERE m.request_id = v_request.id AND NOT m.internal ORDER BY m.seq DESC LIMIT 1;
    IF v_last.id IS NULL OR v_last.author_type <> 'customer' THEN RETURN jsonb_build_object('state', 'skip'); END IF;
    IF NOT (v_set.enabled AND v_set.customer_enabled) THEN
      -- The assistant was answering here and is switched off now: a person takes over.
      IF v_request.ai_state = 'active' THEN
        PERFORM public.support_ai_handover(v_request.id, 'ai_unavailable', NULL);
        RETURN jsonb_build_object('state', 'handover');
      END IF;
      RETURN jsonb_build_object('state', 'off');
    END IF;
    IF EXISTS (SELECT 1 FROM public.support_ai_runs WHERE message_id = v_last.id AND kind = 'customer') THEN
      RETURN jsonb_build_object('state', 'duplicate');
    END IF;
    -- No endless exchange: after six automatic answers a person continues.
    IF v_request.ai_answers >= 6 THEN
      PERFORM public.support_ai_handover(v_request.id, 'long_conversation', NULL);
      RETURN jsonb_build_object('state', 'handover');
    END IF;
    INSERT INTO public.support_ai_runs (request_id, kind, message_id, language)
    VALUES (v_request.id, 'customer', v_last.id, coalesce(v_last.language, v_request.language))
    RETURNING id INTO v_run;
    RETURN jsonb_build_object('state', 'run', 'run', v_run, 'message', v_last.id,
      'language', coalesce(v_last.language, v_request.language), 'section', v_request.section,
      'error_reference', v_request.error_reference,
      'has_files', EXISTS (SELECT 1 FROM public.support_attachments a WHERE a.message_id = v_last.id),
      'max_context', v_set.max_context_chars, 'max_reply', v_set.max_reply_chars);
  END IF;

  IF _kind NOT IN ('suggest', 'summary') THEN RAISE EXCEPTION 'support_invalid'; END IF;
  IF _actor IS NULL OR NOT public.support_can(_actor, 'ai_replies') OR NOT public.support_can_open(_actor, _request) THEN
    RAISE EXCEPTION 'support_forbidden' USING ERRCODE = '42501';
  END IF;
  IF NOT (v_set.enabled AND v_set.operator_enabled) THEN RETURN jsonb_build_object('state', 'off'); END IF;
  SELECT * INTO v_request FROM public.support_requests WHERE id = _request;
  IF NOT FOUND THEN RAISE EXCEPTION 'support_not_found'; END IF;
  IF EXISTS (SELECT 1 FROM public.support_ai_runs WHERE request_id = _request AND actor_id = _actor AND kind = _kind AND status = 'running') THEN
    RETURN jsonb_build_object('state', 'duplicate');
  END IF;
  INSERT INTO public.support_ai_runs (request_id, kind, actor_id, language) VALUES (_request, _kind, _actor, v_request.language)
  RETURNING id INTO v_run;
  RETURN jsonb_build_object('state', 'run', 'run', v_run, 'language', v_request.language, 'section', v_request.section,
    'max_context', v_set.max_context_chars, 'max_reply', v_set.max_reply_chars);
END $$;
REVOKE EXECUTE ON FUNCTION public.support_ai_claim(uuid, text, uuid) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.support_ai_claim(uuid, text, uuid) TO service_role;

-- Permission for one paid request: the switch, the pause, the daily and monthly limits and the number of
-- simultaneous requests are checked together, and the request is counted before it is sent.
CREATE FUNCTION public.support_ai_spend(_run uuid, _chars_in integer) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_set public.support_ai_settings%ROWTYPE;
  v_day timestamptz := date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
  v_month timestamptz := date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
BEGIN
  SELECT * INTO v_set FROM public.support_ai_settings WHERE id FOR UPDATE;
  IF NOT v_set.enabled THEN RETURN 'off'; END IF;
  IF v_set.paused_until IS NOT NULL AND v_set.paused_until > now() THEN RETURN 'paused'; END IF;
  IF (SELECT count(*) FROM public.support_ai_runs WHERE paid AND paid_at >= v_day) >= v_set.daily_limit THEN RETURN 'limit'; END IF;
  IF (SELECT count(*) FROM public.support_ai_runs WHERE paid AND paid_at >= v_month) >= v_set.monthly_limit THEN RETURN 'limit'; END IF;
  IF (SELECT count(*) FROM public.support_ai_runs WHERE paid AND status = 'running') >= v_set.max_concurrent THEN RETURN 'busy'; END IF;
  UPDATE public.support_ai_runs SET paid = true, paid_at = now(), chars_in = greatest(coalesce(_chars_in, 0), 0)
  WHERE id = _run AND status = 'running' AND NOT paid;
  IF NOT FOUND THEN RETURN 'gone'; END IF;
  RETURN 'ok';
END $$;
REVOKE EXECUTE ON FUNCTION public.support_ai_spend(uuid, integer) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.support_ai_spend(uuid, integer) TO service_role;

-- Ends a step. For a customer question the answer is posted, or the request is handed over, in the same
-- transaction, and only if nothing changed meanwhile (no person took over, no newer message).
CREATE FUNCTION public.support_ai_finish(_run uuid, _status text, _reason text, _body text, _article uuid,
  _chars_out integer, _error text, _pause_seconds integer) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_run public.support_ai_runs%ROWTYPE;
  v_request public.support_requests%ROWTYPE;
  v_body text := coalesce(btrim(_body), '');
  v_last uuid;
BEGIN
  PERFORM 1 FROM public.support_ai_settings WHERE id FOR UPDATE;
  SELECT * INTO v_run FROM public.support_ai_runs WHERE id = _run FOR UPDATE;
  IF NOT FOUND OR v_run.status <> 'running' THEN RETURN 'gone'; END IF;
  IF v_run.paid THEN
    IF _error IS NULL THEN
      UPDATE public.support_ai_settings SET last_success_at = now() WHERE id;
    ELSE
      UPDATE public.support_ai_settings SET last_error_at = now(), last_error_code = left(_error, 60),
        paused_until = CASE WHEN coalesce(_pause_seconds, 0) > 0 THEN now() + make_interval(secs => least(_pause_seconds, 86400)) ELSE paused_until END,
        pause_reason = CASE WHEN coalesce(_pause_seconds, 0) > 0 THEN left(_error, 60) ELSE pause_reason END
      WHERE id;
    END IF;
  END IF;

  IF v_run.kind <> 'customer' THEN
    UPDATE public.support_ai_runs SET status = CASE WHEN _status = 'done' AND _error IS NULL THEN 'done' ELSE 'failed' END,
      reason = left(_reason, 60), chars_out = greatest(coalesce(_chars_out, 0), 0), error_code = left(_error, 60), finished_at = now()
    WHERE id = v_run.id;
    RETURN CASE WHEN _status = 'done' AND _error IS NULL THEN 'done' ELSE 'failed' END;
  END IF;

  SELECT * INTO v_request FROM public.support_requests WHERE id = v_run.request_id FOR UPDATE;
  SELECT m.id INTO v_last FROM public.support_messages m WHERE m.request_id = v_request.id AND NOT m.internal ORDER BY m.seq DESC LIMIT 1;
  IF v_request.ai_state = 'handed_over' OR v_request.assigned_to IS NOT NULL OR v_request.first_response_at IS NOT NULL
     OR v_request.status <> 'open' OR v_last IS DISTINCT FROM v_run.message_id THEN
    UPDATE public.support_ai_runs SET status = 'discarded', reason = left(_reason, 60), error_code = left(_error, 60),
      chars_out = greatest(coalesce(_chars_out, 0), 0), finished_at = now() WHERE id = v_run.id;
    RETURN 'discarded';
  END IF;

  IF _status IN ('faq', 'answered') AND v_body <> '' AND length(v_body) <= 4000 THEN
    INSERT INTO public.support_messages (request_id, author_type, body, language, client_key, meta)
    VALUES (v_request.id, 'assistant', v_body, v_run.language, v_run.id, jsonb_build_object('ai', _status, 'article', _article));
    INSERT INTO public.support_status_history (request_id, from_status, to_status, actor_type)
    VALUES (v_request.id, v_request.status, 'waiting_customer', 'assistant');
    UPDATE public.support_requests SET
      status = 'waiting_customer', ai_state = 'active', ai_answers = ai_answers + 1,
      message_count = message_count + 1, customer_unread_count = customer_unread_count + 1,
      last_message_at = now(), last_message_preview = left(v_body, 160), last_author_type = 'assistant', updated_at = now()
    WHERE id = v_request.id;
    UPDATE public.support_ai_runs SET status = _status, article_id = _article, chars_out = length(v_body), finished_at = now() WHERE id = v_run.id;
    RETURN _status;
  END IF;

  UPDATE public.support_ai_runs SET status = CASE WHEN _error IS NULL THEN 'handover' ELSE 'failed' END,
    reason = left(coalesce(_reason, 'uncertain'), 60), error_code = left(_error, 60),
    chars_out = greatest(coalesce(_chars_out, 0), 0), finished_at = now() WHERE id = v_run.id;
  PERFORM public.support_ai_handover(v_request.id, coalesce(_reason, 'uncertain'), v_run.id);
  RETURN 'handover';
END $$;
REVOKE EXECUTE ON FUNCTION public.support_ai_finish(uuid, text, text, text, uuid, integer, text, integer) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.support_ai_finish(uuid, text, text, text, uuid, integer, text, integer) TO service_role;

-- 9. Settings: Admin and Super Admin, recorded in the administrative audit log.
CREATE FUNCTION public.support_ai_settings_save(_enabled boolean, _customer boolean, _operator boolean, _daily integer, _monthly integer,
  _concurrent integer, _context integer, _reply integer, _price numeric, _currency text, _resume boolean DEFAULT false) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_currency text := nullif(upper(btrim(coalesce(_currency, ''))), '');
  v_before jsonb;
  v_after jsonb;
BEGIN
  IF v_uid IS NULL OR NOT public.is_full_admin(v_uid) THEN RAISE EXCEPTION 'support_forbidden' USING ERRCODE = '42501'; END IF;
  IF _enabled IS NULL OR _customer IS NULL OR _operator IS NULL
    OR _daily IS NULL OR _daily NOT BETWEEN 1 AND 1000000
    OR _monthly IS NULL OR _monthly NOT BETWEEN 1 AND 10000000
    OR _concurrent IS NULL OR _concurrent NOT BETWEEN 1 AND 20
    OR _context IS NULL OR _context NOT BETWEEN 1000 AND 30000
    OR _reply IS NULL OR _reply NOT BETWEEN 200 AND 4000
    OR (_price IS NOT NULL AND (_price NOT BETWEEN 0 AND 100000 OR v_currency IS NULL))
    OR (v_currency IS NOT NULL AND v_currency !~ '^[A-Z]{3}$') THEN
    RAISE EXCEPTION 'support_invalid';
  END IF;
  SELECT jsonb_build_object('enabled', enabled, 'customer_enabled', customer_enabled, 'operator_enabled', operator_enabled,
    'daily_limit', daily_limit, 'monthly_limit', monthly_limit, 'max_concurrent', max_concurrent,
    'max_context_chars', max_context_chars, 'max_reply_chars', max_reply_chars,
    'price_per_million', price_per_million, 'price_currency', price_currency, 'paused_until', paused_until)
  INTO v_before FROM public.support_ai_settings WHERE id FOR UPDATE;
  UPDATE public.support_ai_settings SET
    enabled = _enabled, customer_enabled = _customer, operator_enabled = _operator,
    daily_limit = _daily, monthly_limit = _monthly, max_concurrent = _concurrent,
    max_context_chars = _context, max_reply_chars = _reply,
    price_per_million = _price, price_currency = CASE WHEN _price IS NULL THEN NULL ELSE v_currency END,
    paused_until = CASE WHEN coalesce(_resume, false) THEN NULL ELSE paused_until END,
    pause_reason = CASE WHEN coalesce(_resume, false) THEN NULL ELSE pause_reason END,
    updated_at = now(), updated_by = v_uid
  WHERE id;
  SELECT jsonb_build_object('enabled', enabled, 'customer_enabled', customer_enabled, 'operator_enabled', operator_enabled,
    'daily_limit', daily_limit, 'monthly_limit', monthly_limit, 'max_concurrent', max_concurrent,
    'max_context_chars', max_context_chars, 'max_reply_chars', max_reply_chars,
    'price_per_million', price_per_million, 'price_currency', price_currency, 'paused_until', paused_until)
  INTO v_after FROM public.support_ai_settings WHERE id;
  INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
  VALUES (v_uid, 'support.ai_settings_updated', 'support_ai_settings', 'global', v_before, v_after);
END $$;
REVOKE EXECUTE ON FUNCTION public.support_ai_settings_save(boolean, boolean, boolean, integer, integer, integer, integer, integer, numeric, text, boolean) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.support_ai_settings_save(boolean, boolean, boolean, integer, integer, integer, integer, integer, numeric, text, boolean) TO authenticated, service_role;

-- An administrator has looked at an unanswered question (NULL = all of them).
CREATE FUNCTION public.support_ai_unanswered_review(_id uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_count integer;
BEGIN
  IF v_uid IS NULL OR NOT public.is_full_admin(v_uid) THEN RAISE EXCEPTION 'support_forbidden' USING ERRCODE = '42501'; END IF;
  UPDATE public.support_ai_unanswered SET reviewed_at = now(), reviewed_by = v_uid
  WHERE reviewed_at IS NULL AND (_id IS NULL OR id = _id);
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END $$;
REVOKE EXECUTE ON FUNCTION public.support_ai_unanswered_review(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.support_ai_unanswered_review(uuid) TO authenticated, service_role;

-- Usage and results (server only). Tokens and cost stay empty unless a provider reported them.
CREATE FUNCTION public.support_ai_stats() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH periods AS (
    SELECT 'today' AS period, date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' AS since
    UNION ALL SELECT 'month', date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'
    UNION ALL SELECT 'last30', now() - interval '30 days'
  ), usage AS (
    SELECT p.period,
      count(r.id) AS steps,
      count(r.id) FILTER (WHERE r.paid) AS paid,
      count(r.id) FILTER (WHERE r.status = 'faq') AS faq,
      count(r.id) FILTER (WHERE r.status = 'answered') AS answered,
      count(r.id) FILTER (WHERE r.kind = 'customer' AND r.status IN ('handover','failed')) AS handover,
      count(r.id) FILTER (WHERE r.kind <> 'customer' AND r.status = 'done') AS staff,
      count(r.id) FILTER (WHERE r.error_code IS NOT NULL) AS failures,
      coalesce(sum(r.chars_in) FILTER (WHERE r.paid), 0) AS chars_in,
      coalesce(sum(r.chars_out) FILTER (WHERE r.paid), 0) AS chars_out,
      sum(r.tokens_in) AS tokens_in, sum(r.tokens_out) AS tokens_out, sum(r.cost) AS cost
    FROM periods p LEFT JOIN public.support_ai_runs r ON r.created_at >= p.since
    GROUP BY p.period
  )
  SELECT jsonb_build_object(
    'usage', (SELECT coalesce(jsonb_agg(to_jsonb(u)), '[]'::jsonb) FROM usage u),
    'answering', (SELECT count(*) FROM public.support_requests WHERE ai_state = 'active' AND status NOT IN ('resolved','closed')),
    'resolved', (SELECT count(*) FROM public.support_requests WHERE ai_state = 'active' AND status IN ('resolved','closed')),
    'escalated', (SELECT count(*) FROM public.support_requests WHERE ai_state = 'handed_over'),
    'reasons', (SELECT coalesce(jsonb_object_agg(reason, n), '{}'::jsonb) FROM (
      SELECT coalesce(ai_handover_reason, 'unknown') AS reason, count(*) AS n FROM public.support_requests
      WHERE ai_state = 'handed_over' GROUP BY 1) x),
    'unanswered', (SELECT count(*) FROM public.support_ai_unanswered WHERE reviewed_at IS NULL),
    'errors', (SELECT coalesce(jsonb_agg(to_jsonb(e)), '[]'::jsonb) FROM (
      SELECT created_at AS at, kind, error_code AS code FROM public.support_ai_runs
      WHERE error_code IS NOT NULL ORDER BY created_at DESC LIMIT 10) e),
    'articles', (SELECT count(*) FROM public.support_kb_articles WHERE status = 'approved' AND enabled)
  )
$$;
REVOKE EXECUTE ON FUNCTION public.support_ai_stats() FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.support_ai_stats() TO service_role;

-- 10. Knowledge base: saved as the employee; the permission is checked here and every change is kept.
CREATE FUNCTION public.support_kb_save(_id uuid, _kind text, _product text, _topic text, _language text, _title text, _body text,
  _keywords text, _approve boolean, _enabled boolean) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_title text := btrim(coalesce(_title, ''));
  v_body text := btrim(coalesce(_body, ''));
  v_topic text := nullif(left(btrim(coalesce(_topic, '')), 120), '');
  v_keywords text := left(btrim(coalesce(_keywords, '')), 600);
  v_status text := CASE WHEN coalesce(_approve, false) THEN 'approved' ELSE 'draft' END;
  v_enabled boolean := coalesce(_enabled, true);
  v_old public.support_kb_articles%ROWTYPE;
  v_new public.support_kb_articles%ROWTYPE;
  v_changed boolean;
  v_action text;
BEGIN
  IF v_uid IS NULL OR NOT public.support_can(v_uid, 'knowledge_base') THEN RAISE EXCEPTION 'support_forbidden' USING ERRCODE = '42501'; END IF;
  IF _kind IS NULL OR _kind NOT IN ('article','faq') OR _language IS NULL OR _language NOT IN ('en','ru','uk','pl','de','fr')
    OR _product IS NULL OR _product !~ '^[a-z_]{1,40}$'
    OR length(v_title) NOT BETWEEN 1 AND 300 OR length(v_body) NOT BETWEEN 1 AND 6000 THEN
    RAISE EXCEPTION 'support_invalid';
  END IF;
  IF _id IS NULL THEN
    INSERT INTO public.support_kb_articles (kind, product, topic, language, title, body, keywords, status, enabled,
      created_by, updated_by, approved_by, approved_at)
    VALUES (_kind, _product, v_topic, _language, v_title, v_body, v_keywords, v_status, v_enabled, v_uid, v_uid,
      CASE WHEN v_status = 'approved' THEN v_uid END, CASE WHEN v_status = 'approved' THEN now() END)
    RETURNING * INTO v_new;
    v_action := CASE WHEN v_status = 'approved' THEN 'created_approved' ELSE 'created' END;
  ELSE
    SELECT * INTO v_old FROM public.support_kb_articles WHERE id = _id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'support_not_found'; END IF;
    v_changed := (v_old.kind, v_old.product, v_old.topic, v_old.language, v_old.title, v_old.body, v_old.keywords)
      IS DISTINCT FROM (_kind, _product, v_topic, _language, v_title, v_body, v_keywords);
    IF NOT v_changed AND v_old.status = v_status AND v_old.enabled = v_enabled THEN RETURN v_old.id; END IF;
    v_action := CASE
      WHEN v_changed AND v_status = 'approved' THEN 'edited_approved'
      WHEN v_changed THEN 'edited'
      WHEN v_old.status <> v_status THEN CASE WHEN v_status = 'approved' THEN 'approved' ELSE 'unapproved' END
      WHEN v_enabled THEN 'enabled' ELSE 'disabled' END;
    UPDATE public.support_kb_articles SET
      kind = _kind, product = _product, topic = v_topic, language = _language, title = v_title, body = v_body, keywords = v_keywords,
      status = v_status, enabled = v_enabled, version = version + 1, updated_by = v_uid, updated_at = now(),
      approved_by = CASE WHEN v_status <> 'approved' THEN NULL WHEN v_changed OR v_old.status <> 'approved' THEN v_uid ELSE approved_by END,
      approved_at = CASE WHEN v_status <> 'approved' THEN NULL WHEN v_changed OR v_old.status <> 'approved' THEN now() ELSE approved_at END
    WHERE id = _id
    RETURNING * INTO v_new;
  END IF;
  INSERT INTO public.support_kb_history (article_id, version, action, snapshot, actor_id)
  VALUES (v_new.id, v_new.version, v_action, jsonb_build_object('kind', v_new.kind, 'product', v_new.product, 'topic', v_new.topic,
    'language', v_new.language, 'title', v_new.title, 'body', v_new.body, 'keywords', v_new.keywords,
    'status', v_new.status, 'enabled', v_new.enabled), v_uid);
  RETURN v_new.id;
END $$;
REVOKE EXECUTE ON FUNCTION public.support_kb_save(uuid, text, text, text, text, text, text, text, boolean, boolean) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.support_kb_save(uuid, text, text, text, text, text, text, text, boolean, boolean) TO authenticated, service_role;

-- 11. Staff counters: a request the assistant answered and that waits for the customer is not "new" for operators;
-- administrators also get the number of unanswered questions to look at.
CREATE OR REPLACE FUNCTION public.support_desk_state(_user uuid, _present boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_admin boolean := public.is_full_admin(_user);
  v_super boolean := public.is_super_admin(_user);
  v_set public.support_settings%ROWTYPE;
  v_op public.support_operators%ROWTYPE;
  v_away boolean;
  v_all boolean;
  v_products text[];
  v_counts jsonb;
  v_operator jsonb := NULL;
BEGIN
  SELECT * INTO v_set FROM public.support_settings WHERE id;
  SELECT * INTO v_op FROM public.support_operators WHERE user_id = _user;
  IF v_op.user_id IS NOT NULL AND v_op.active AND coalesce(_present, false)
     AND (v_op.last_seen_at IS NULL OR v_op.last_seen_at < now() - interval '30 seconds') THEN
    v_away := v_op.last_seen_at IS NULL OR v_op.last_seen_at < now() - make_interval(secs => v_set.presence_seconds);
    UPDATE public.support_operators SET last_seen_at = now() WHERE user_id = _user;
    v_op.last_seen_at := now();
    IF v_away AND v_op.availability = 'online' THEN PERFORM public.support_auto_assign_queue(20); END IF;
  END IF;
  IF NOT public.support_staff(_user) THEN
    RETURN jsonb_build_object('staff', false, 'admin', v_admin, 'super', v_super);
  END IF;
  v_all := public.support_sees_all(_user);
  v_products := public.support_products(_user);
  SELECT jsonb_build_object(
    'fresh', count(*) FILTER (WHERE r.assigned_to IS NULL AND NOT (r.ai_state = 'active' AND r.last_author_type = 'assistant')
      AND (v_all OR v_products IS NULL OR r.section IS NULL OR r.section = ANY(v_products))),
    'mine', count(*) FILTER (WHERE r.assigned_to = _user AND r.status IN ('open','in_progress')),
    'waiting', count(*) FILTER (WHERE r.assigned_to = _user AND r.status = 'waiting_customer'),
    'done', count(*) FILTER (WHERE r.assigned_to = _user AND r.status IN ('resolved','closed')),
    'unread', count(*) FILTER (WHERE r.assigned_to = _user AND r.status NOT IN ('resolved','closed') AND r.customer_message_count > coalesce(s.seen_count, 0))
  ) INTO v_counts
  FROM public.support_requests r
  LEFT JOIN public.support_request_reads s ON s.request_id = r.id AND s.user_id = _user
  WHERE r.assigned_to = _user OR (r.assigned_to IS NULL AND r.status IN ('open','in_progress','waiting_customer'));
  v_counts := v_counts || jsonb_build_object('transferred',
    (SELECT count(*) FROM public.support_assignments a WHERE a.kind = 'transfer' AND (a.from_operator = _user OR a.to_operator = _user)),
    'ai', CASE WHEN v_admin THEN (SELECT count(*) FROM public.support_ai_unanswered WHERE reviewed_at IS NULL) ELSE 0 END);
  IF v_op.user_id IS NOT NULL THEN
    v_operator := jsonb_build_object(
      'active', v_op.active, 'display_name', v_op.display_name, 'job_title', v_op.job_title, 'availability', v_op.availability,
      'connected', v_op.last_seen_at IS NOT NULL AND v_op.last_seen_at > now() - make_interval(secs => v_set.presence_seconds),
      'load', public.support_operator_load(_user), 'limit', coalesce(v_op.max_active, v_set.default_max_active));
  END IF;
  RETURN jsonb_build_object(
    'staff', true, 'admin', v_admin, 'super', v_super, 'sees_all', v_all,
    -- Joint assistance is never implied by an administrative role.
    'permissions', to_jsonb(CASE WHEN v_admin
      THEN array_remove(public.support_perms(), 'joint_assistance')
        || CASE WHEN public.support_can(_user, 'joint_assistance') THEN ARRAY['joint_assistance'] ELSE '{}'::text[] END
      ELSE v_op.permissions END),
    'operator', v_operator, 'auto_assign', v_set.auto_assign, 'default_max', v_set.default_max_active, 'counts', v_counts);
END $$;
