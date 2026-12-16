CREATE SEQUENCE public.support_request_number_seq START 100001;

CREATE TABLE public.support_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reference text NOT NULL UNIQUE DEFAULT ('SUP-' || nextval('public.support_request_number_seq')),
  user_id uuid NOT NULL,
  subject text NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','in_progress','waiting_customer','resolved','closed')),
  language text NOT NULL DEFAULT 'en',
  section text,
  page_path text,
  project_id text,
  order_id text,
  generation_id text,
  error_reference text,
  create_key uuid NOT NULL,
  message_count integer NOT NULL DEFAULT 0,
  last_message_at timestamptz NOT NULL DEFAULT now(),
  last_message_preview text,
  last_author_type text NOT NULL DEFAULT 'customer',
  customer_unread_count integer NOT NULL DEFAULT 0,
  customer_last_read_at timestamptz,
  staff_unread_count integer NOT NULL DEFAULT 0,
  assigned_to uuid,
  assigned_at timestamptz,
  priority text NOT NULL DEFAULT 'normal',
  category text,
  closed_at timestamptz,
  closed_by_type text,
  retention_hold boolean NOT NULL DEFAULT false,
  delete_after timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, create_key)
);
CREATE INDEX support_requests_user_recent_idx ON public.support_requests (user_id, last_message_at DESC, id DESC);
CREATE INDEX support_requests_status_recent_idx ON public.support_requests (status, last_message_at DESC, id DESC);
CREATE INDEX support_requests_assigned_idx ON public.support_requests (assigned_to) WHERE assigned_to IS NOT NULL;
CREATE INDEX support_requests_user_unread_idx ON public.support_requests (user_id) WHERE customer_unread_count > 0;

CREATE TABLE public.support_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL REFERENCES public.support_requests(id),
  seq bigint GENERATED ALWAYS AS IDENTITY,
  author_type text NOT NULL CHECK (author_type IN ('customer','operator','system','assistant')),
  author_id uuid,
  body text NOT NULL DEFAULT '',
  language text,
  client_key uuid NOT NULL,
  internal boolean NOT NULL DEFAULT false,
  translations jsonb,
  meta jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (request_id, client_key)
);
CREATE INDEX support_messages_request_seq_idx ON public.support_messages (request_id, seq DESC);

CREATE TABLE public.support_attachments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL REFERENCES public.support_requests(id),
  message_id uuid NOT NULL REFERENCES public.support_messages(id),
  owner_user_id uuid NOT NULL,
  uploaded_by_type text NOT NULL DEFAULT 'customer',
  file_name text NOT NULL,
  content_type text NOT NULL,
  size_bytes bigint NOT NULL DEFAULT 0,
  sha256 text,
  bucket text,
  object_path text,
  status text NOT NULL DEFAULT 'uploading' CHECK (status IN ('uploading','stored','failed')),
  client_key uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  stored_at timestamptz,
  UNIQUE (message_id, client_key)
);
CREATE INDEX support_attachments_request_idx ON public.support_attachments (request_id);
CREATE INDEX support_attachments_owner_idx ON public.support_attachments (owner_user_id);

CREATE TABLE public.support_status_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL REFERENCES public.support_requests(id),
  from_status text,
  to_status text NOT NULL,
  actor_type text NOT NULL,
  actor_id uuid,
  note text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX support_status_history_request_idx ON public.support_status_history (request_id, created_at);

GRANT ALL ON public.support_requests, public.support_messages, public.support_attachments, public.support_status_history TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.support_request_number_seq TO service_role;
GRANT SELECT (id, reference, user_id, subject, status, language, section, page_path, project_id, order_id, generation_id, error_reference,
  message_count, last_message_at, last_message_preview, last_author_type, customer_unread_count, customer_last_read_at, closed_at, closed_by_type, created_at, updated_at)
  ON public.support_requests TO authenticated;
GRANT SELECT (id, request_id, seq, author_type, author_id, body, language, internal, created_at) ON public.support_messages TO authenticated;
GRANT SELECT (id, request_id, message_id, owner_user_id, uploaded_by_type, file_name, content_type, size_bytes, status, created_at) ON public.support_attachments TO authenticated;
GRANT SELECT (id, request_id, from_status, to_status, actor_type, created_at) ON public.support_status_history TO authenticated;

ALTER TABLE public.support_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.support_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.support_attachments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.support_status_history ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Customers read their own support requests" ON public.support_requests
  FOR SELECT TO authenticated USING (user_id = (select auth.uid()));
CREATE POLICY "Customers read messages of their own requests" ON public.support_messages
  FOR SELECT TO authenticated USING (internal = false AND request_id IN (SELECT id FROM public.support_requests WHERE user_id = (select auth.uid())));
CREATE POLICY "Customers read their own stored attachments" ON public.support_attachments
  FOR SELECT TO authenticated USING (owner_user_id = (select auth.uid()) AND status = 'stored');
CREATE POLICY "Customers read status history of their own requests" ON public.support_status_history
  FOR SELECT TO authenticated USING (request_id IN (SELECT id FROM public.support_requests WHERE user_id = (select auth.uid())));

-- At most five files per message, whoever writes the record.
CREATE FUNCTION public.support_attachment_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF (SELECT count(*) FROM public.support_attachments WHERE message_id = NEW.message_id) >= 5 THEN
    RAISE EXCEPTION 'support_too_many_files';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER support_attachment_guard BEFORE INSERT ON public.support_attachments
  FOR EACH ROW EXECUTE FUNCTION public.support_attachment_guard();

CREATE FUNCTION public.support_clean(_value text, _max integer) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT nullif(left(btrim(coalesce(_value, '')), _max), '')
$$;

-- Creates a request with its first message. The same key always returns the same request.
CREATE FUNCTION public.support_create_request(_key uuid, _subject text, _body text, _language text, _context jsonb, _with_files boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_subject text := public.support_clean(_subject, 150);
  v_body text := coalesce(btrim(_body), '');
  v_lang text := CASE WHEN _language IN ('en','ru','uk','pl','de','fr') THEN _language ELSE 'en' END;
  v_ctx jsonb := coalesce(_context, '{}'::jsonb);
  v_request public.support_requests%ROWTYPE;
  v_message uuid;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'support_unauthorized'; END IF;
  IF _key IS NULL THEN RAISE EXCEPTION 'support_invalid'; END IF;

  SELECT * INTO v_request FROM public.support_requests WHERE user_id = v_uid AND create_key = _key;
  IF NOT FOUND THEN
    IF v_subject IS NULL OR length(v_body) > 4000 OR (v_body = '' AND NOT coalesce(_with_files, false)) THEN
      RAISE EXCEPTION 'support_invalid';
    END IF;
    INSERT INTO public.support_requests (user_id, subject, language, section, page_path, project_id, order_id, generation_id, error_reference,
      create_key, message_count, last_message_preview, last_author_type, staff_unread_count)
    VALUES (v_uid, v_subject, v_lang,
      public.support_clean(v_ctx->>'section', 60), public.support_clean(v_ctx->>'page', 300),
      public.support_clean(v_ctx->>'project', 80), public.support_clean(v_ctx->>'order', 80),
      public.support_clean(v_ctx->>'generation', 80), public.support_clean(v_ctx->>'error', 40),
      _key, 1, left(v_body, 160), 'customer', 1)
    ON CONFLICT (user_id, create_key) DO NOTHING
    RETURNING * INTO v_request;
    IF v_request.id IS NULL THEN
      SELECT * INTO v_request FROM public.support_requests WHERE user_id = v_uid AND create_key = _key;
    ELSE
      INSERT INTO public.support_messages (request_id, author_type, author_id, body, language, client_key)
      VALUES (v_request.id, 'customer', v_uid, v_body, v_lang, _key);
      INSERT INTO public.support_status_history (request_id, from_status, to_status, actor_type, actor_id)
      VALUES (v_request.id, NULL, 'open', 'customer', v_uid);
    END IF;
  END IF;

  SELECT id INTO v_message FROM public.support_messages WHERE request_id = v_request.id AND client_key = _key;
  RETURN jsonb_build_object('request_id', v_request.id, 'reference', v_request.reference, 'message_id', v_message);
END $$;

-- Adds the customer's message. The same key never creates a second message.
CREATE FUNCTION public.support_send_message(_request uuid, _key uuid, _body text, _language text, _with_files boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_body text := coalesce(btrim(_body), '');
  v_lang text := CASE WHEN _language IN ('en','ru','uk','pl','de','fr') THEN _language ELSE NULL END;
  v_request public.support_requests%ROWTYPE;
  v_message uuid;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'support_unauthorized'; END IF;
  IF _key IS NULL THEN RAISE EXCEPTION 'support_invalid'; END IF;
  SELECT * INTO v_request FROM public.support_requests WHERE id = _request AND user_id = v_uid FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'support_not_found'; END IF;

  SELECT id INTO v_message FROM public.support_messages WHERE request_id = v_request.id AND client_key = _key;
  IF v_message IS NOT NULL THEN
    RETURN jsonb_build_object('message_id', v_message, 'status', v_request.status);
  END IF;
  IF v_request.status = 'closed' THEN RAISE EXCEPTION 'support_closed'; END IF;
  IF length(v_body) > 4000 OR (v_body = '' AND NOT coalesce(_with_files, false)) THEN RAISE EXCEPTION 'support_invalid'; END IF;

  INSERT INTO public.support_messages (request_id, author_type, author_id, body, language, client_key)
  VALUES (v_request.id, 'customer', v_uid, v_body, v_lang, _key)
  RETURNING id INTO v_message;

  IF v_request.status IN ('resolved', 'waiting_customer') THEN
    INSERT INTO public.support_status_history (request_id, from_status, to_status, actor_type, actor_id)
    VALUES (v_request.id, v_request.status, 'open', 'customer', v_uid);
    v_request.status := 'open';
  END IF;
  UPDATE public.support_requests SET
    status = v_request.status, closed_at = NULL, closed_by_type = NULL,
    message_count = message_count + 1, staff_unread_count = staff_unread_count + 1,
    last_message_at = now(), last_message_preview = left(v_body, 160), last_author_type = 'customer', updated_at = now()
  WHERE id = v_request.id;
  RETURN jsonb_build_object('message_id', v_message, 'status', v_request.status);
END $$;

CREATE FUNCTION public.support_mark_read(_request uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE public.support_requests SET customer_unread_count = 0, customer_last_read_at = now()
  WHERE id = _request AND user_id = auth.uid() AND customer_unread_count > 0;
END $$;

-- The customer says the question is settled. Writing again reopens the request; "closed" is left to staff.
CREATE FUNCTION public.support_resolve_request(_request uuid)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_request public.support_requests%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'support_unauthorized'; END IF;
  SELECT * INTO v_request FROM public.support_requests WHERE id = _request AND user_id = v_uid FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'support_not_found'; END IF;
  IF v_request.status IN ('resolved', 'closed') THEN RETURN v_request.status; END IF;
  UPDATE public.support_requests SET status = 'resolved', closed_at = now(), closed_by_type = 'customer', updated_at = now() WHERE id = v_request.id;
  INSERT INTO public.support_status_history (request_id, from_status, to_status, actor_type, actor_id)
  VALUES (v_request.id, v_request.status, 'resolved', 'customer', v_uid);
  RETURN 'resolved';
END $$;

REVOKE EXECUTE ON FUNCTION public.support_create_request(uuid, text, text, text, jsonb, boolean) FROM public, anon;
REVOKE EXECUTE ON FUNCTION public.support_send_message(uuid, uuid, text, text, boolean) FROM public, anon;
REVOKE EXECUTE ON FUNCTION public.support_mark_read(uuid) FROM public, anon;
REVOKE EXECUTE ON FUNCTION public.support_resolve_request(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.support_create_request(uuid, text, text, text, jsonb, boolean) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.support_send_message(uuid, uuid, text, text, boolean) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.support_mark_read(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.support_resolve_request(uuid) TO authenticated, service_role;