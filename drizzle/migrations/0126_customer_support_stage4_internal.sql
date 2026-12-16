-- ===== Permissions =====
CREATE OR REPLACE FUNCTION public.support_perms() RETURNS text[] LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT ARRAY['view_requests','answer_requests','view_customer_history','view_customer_projects',
    'transfer_requests','change_priority_status','close_reopen','manage_assignments',
    'view_all_customers','internal_chat','internal_notes']
$$;

-- "View customer support history" covers customers with an active request assigned to the operator;
-- every customer needs the separate "view_all_customers" permission.
CREATE FUNCTION public.support_customer_permitted(_user uuid, _customer uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.support_staff(_user) AND (
    public.support_sees_all(_user)
    OR public.support_can(_user, 'view_all_customers')
    OR (public.support_can(_user, 'view_customer_history') AND EXISTS (
      SELECT 1 FROM public.support_requests m
      WHERE m.user_id = _customer AND m.assigned_to = _user AND m.status IN ('open','in_progress','waiting_customer'))))
$$;
REVOKE EXECUTE ON FUNCTION public.support_customer_permitted(uuid, uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.support_customer_permitted(uuid, uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.support_can_open(_user uuid, _request uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.support_staff(_user) AND EXISTS (
    SELECT 1 FROM public.support_requests r WHERE r.id = _request AND (
      public.support_sees_all(_user)
      OR r.assigned_to = _user
      OR (r.assigned_to IS NULL AND public.support_in_scope(_user, r.section))
      OR public.support_customer_permitted(_user, r.user_id)))
$$;

-- Customer list limited to the customers the viewer may see.
CREATE FUNCTION public.support_staff_customers_scoped(_viewer uuid, _user uuid, _reference text, _limit integer, _offset integer) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH scope AS (
    SELECT (public.support_sees_all(_viewer) OR public.support_can(_viewer, 'view_all_customers')) AS broad,
           public.support_can(_viewer, 'view_customer_history') AS own
  ), grouped AS (
    SELECT r.user_id,
      count(*) AS requests,
      count(*) FILTER (WHERE r.status IN ('open', 'in_progress', 'waiting_customer')) AS active,
      count(*) FILTER (WHERE r.status NOT IN ('resolved','closed') AND r.customer_message_count > coalesce(s.seen_count, 0)) AS unread,
      max(r.last_message_at) AS last_at,
      (array_agg(r.language ORDER BY r.created_at DESC))[1] AS language
    FROM public.support_requests r
    CROSS JOIN scope
    LEFT JOIN public.support_request_reads s ON s.request_id = r.id AND s.user_id = _viewer
    WHERE (_user IS NULL OR r.user_id = _user)
      AND (_reference IS NULL OR r.user_id IN (SELECT user_id FROM public.support_requests WHERE reference = _reference))
      AND (scope.broad OR (scope.own AND r.user_id IN (
        SELECT m.user_id FROM public.support_requests m
        WHERE m.assigned_to = _viewer AND m.status IN ('open','in_progress','waiting_customer'))))
    GROUP BY r.user_id
  )
  SELECT jsonb_build_object(
    'total', (SELECT count(*) FROM grouped),
    'rows', coalesce((SELECT jsonb_agg(to_jsonb(page)) FROM (
      SELECT * FROM grouped ORDER BY last_at DESC, user_id
      LIMIT least(greatest(coalesce(_limit, 25), 1), 100) OFFSET greatest(coalesce(_offset, 0), 0)
    ) page), '[]'::jsonb)
  )
$$;
REVOKE EXECUTE ON FUNCTION public.support_staff_customers_scoped(uuid, uuid, text, integer, integer) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.support_staff_customers_scoped(uuid, uuid, text, integer, integer) TO service_role;
COMMENT ON FUNCTION public.support_staff_customers(uuid, uuid, text, integer, integer) IS 'DEPRECATED: replaced by support_staff_customers_scoped (limited to permitted customers).';

-- ===== Operator display name shown to customers =====
ALTER TABLE public.support_messages ADD COLUMN author_name text;
COMMENT ON COLUMN public.support_messages.author_name IS 'Public display name of the operator at the time of the reply; never an employee identifier.';
UPDATE public.support_messages m SET author_name = o.display_name
FROM public.support_operators o
WHERE m.author_type = 'operator' AND m.author_id = o.user_id;
GRANT SELECT (author_name) ON public.support_messages TO authenticated;

CREATE FUNCTION public.support_message_author_name() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.author_type = 'operator' AND NEW.author_id IS NOT NULL AND NEW.author_name IS NULL THEN
    NEW.author_name := (SELECT display_name FROM public.support_operators WHERE user_id = NEW.author_id AND active);
  END IF;
  RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION public.support_message_author_name() FROM public, anon, authenticated;
CREATE TRIGGER support_message_author_name BEFORE INSERT ON public.support_messages
  FOR EACH ROW EXECUTE FUNCTION public.support_message_author_name();

-- ===== Live signal for assignment changes =====
-- The previous operator can no longer read the request row, so its change never reaches them;
-- this private row tells both operators to reload their lists.
CREATE TABLE public.support_desk_signals (
  user_id uuid PRIMARY KEY,
  rev bigint NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON public.support_desk_signals FROM anon, authenticated;
GRANT SELECT ON public.support_desk_signals TO authenticated;
GRANT ALL ON public.support_desk_signals TO service_role;
ALTER TABLE public.support_desk_signals ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Staff hear their own assignment signal" ON public.support_desk_signals
  FOR SELECT TO authenticated USING (user_id = (select auth.uid()));
ALTER PUBLICATION supabase_realtime ADD TABLE public.support_desk_signals;

CREATE FUNCTION public.support_assignee_changed() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.assigned_to IS DISTINCT FROM OLD.assigned_to THEN
    INSERT INTO public.support_desk_signals (user_id, rev)
    SELECT DISTINCT u, 1 FROM unnest(ARRAY[OLD.assigned_to, NEW.assigned_to]) u WHERE u IS NOT NULL
    ON CONFLICT (user_id) DO UPDATE SET rev = public.support_desk_signals.rev + 1, updated_at = now();
  END IF;
  RETURN NULL;
END $$;
REVOKE EXECUTE ON FUNCTION public.support_assignee_changed() FROM public, anon, authenticated;
CREATE TRIGGER support_assignee_changed AFTER UPDATE OF assigned_to ON public.support_requests
  FOR EACH ROW EXECUTE FUNCTION public.support_assignee_changed();

-- ===== Internal notes on a request =====
CREATE TABLE public.support_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL REFERENCES public.support_requests(id),
  author_id uuid NOT NULL,
  author_name text,
  body text NOT NULL,
  client_key uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (request_id, author_id, client_key)
);
CREATE INDEX support_notes_request_idx ON public.support_notes (request_id, created_at DESC);
REVOKE ALL ON public.support_notes FROM anon, authenticated;
GRANT ALL ON public.support_notes TO service_role;
ALTER TABLE public.support_notes ENABLE ROW LEVEL SECURITY;
COMMENT ON TABLE public.support_notes IS 'Internal staff notes on a support request. Closed to browsers; never part of the customer conversation. Kept with the request (retention: Order 27).';

CREATE FUNCTION public.support_add_note(_request uuid, _key uuid, _body text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_body text := coalesce(btrim(_body), '');
  v_note uuid;
BEGIN
  IF NOT public.support_can(v_uid, 'internal_notes') OR NOT public.support_can_open(v_uid, _request) THEN
    RAISE EXCEPTION 'support_forbidden' USING ERRCODE = '42501';
  END IF;
  IF _key IS NULL OR v_body = '' OR length(v_body) > 4000 THEN RAISE EXCEPTION 'support_invalid'; END IF;
  SELECT id INTO v_note FROM public.support_notes WHERE request_id = _request AND author_id = v_uid AND client_key = _key;
  IF v_note IS NOT NULL THEN RETURN v_note; END IF;
  INSERT INTO public.support_notes (request_id, author_id, author_name, body, client_key)
  VALUES (_request, v_uid, (SELECT display_name FROM public.support_operators WHERE user_id = v_uid), v_body, _key)
  RETURNING id INTO v_note;
  RETURN v_note;
END $$;
REVOKE EXECUTE ON FUNCTION public.support_add_note(uuid, uuid, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.support_add_note(uuid, uuid, text) TO authenticated, service_role;

-- ===== Internal staff chat =====
CREATE TABLE public.support_chats (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('team','direct')),
  direct_key text UNIQUE,
  message_count integer NOT NULL DEFAULT 0,
  last_message_at timestamptz,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  retention_hold boolean NOT NULL DEFAULT false,
  delete_after timestamptz,
  CHECK ((kind = 'direct') = (direct_key IS NOT NULL))
);
CREATE UNIQUE INDEX support_chats_one_team_idx ON public.support_chats (kind) WHERE kind = 'team';
COMMENT ON COLUMN public.support_chats.delete_after IS 'Prepared for retention management (Order 27). Nothing deletes internal conversations.';
INSERT INTO public.support_chats (kind) VALUES ('team');

-- Participants of a private conversation; for the team chat only the reader's own read mark.
CREATE TABLE public.support_chat_members (
  chat_id uuid NOT NULL REFERENCES public.support_chats(id),
  user_id uuid NOT NULL,
  seen_count integer NOT NULL DEFAULT 0,
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (chat_id, user_id)
);
CREATE INDEX support_chat_members_user_idx ON public.support_chat_members (user_id);

CREATE TABLE public.support_chat_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  chat_id uuid NOT NULL REFERENCES public.support_chats(id),
  seq bigint GENERATED ALWAYS AS IDENTITY,
  author_id uuid NOT NULL,
  author_name text,
  body text NOT NULL DEFAULT '',
  kind text NOT NULL DEFAULT 'text' CHECK (kind IN ('text','request','assist')),
  request_id uuid REFERENCES public.support_requests(id),
  client_key uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (chat_id, author_id, client_key),
  CHECK ((kind = 'text') = (request_id IS NULL))
);
CREATE INDEX support_chat_messages_page_idx ON public.support_chat_messages (chat_id, seq DESC);
CREATE INDEX support_chat_messages_request_idx ON public.support_chat_messages (request_id) WHERE request_id IS NOT NULL;

CREATE TABLE public.support_chat_attachments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  chat_id uuid NOT NULL REFERENCES public.support_chats(id),
  message_id uuid NOT NULL REFERENCES public.support_chat_messages(id),
  uploaded_by uuid NOT NULL,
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
CREATE INDEX support_chat_attachments_chat_idx ON public.support_chat_attachments (chat_id);

REVOKE ALL ON public.support_chats, public.support_chat_members, public.support_chat_messages, public.support_chat_attachments FROM anon, authenticated;
GRANT ALL ON public.support_chats, public.support_chat_members, public.support_chat_messages, public.support_chat_attachments TO service_role;
ALTER TABLE public.support_chats ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.support_chat_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.support_chat_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.support_chat_attachments ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION public.support_chat_attachment_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF (SELECT count(*) FROM public.support_chat_attachments WHERE message_id = NEW.message_id) >= 5 THEN
    RAISE EXCEPTION 'support_too_many_files';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER support_chat_attachment_guard BEFORE INSERT ON public.support_chat_attachments
  FOR EACH ROW EXECUTE FUNCTION public.support_chat_attachment_guard();

-- May this person read and write this conversation right now: the permission is held (so the
-- account is active) and the conversation is the team chat or one of the person's own.
CREATE FUNCTION public.support_chat_member(_user uuid, _chat uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.support_can(_user, 'internal_chat') AND EXISTS (
    SELECT 1 FROM public.support_chats c WHERE c.id = _chat AND (
      c.kind = 'team'
      OR EXISTS (SELECT 1 FROM public.support_chat_members m WHERE m.chat_id = c.id AND m.user_id = _user)))
$$;
REVOKE EXECUTE ON FUNCTION public.support_chat_member(uuid, uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.support_chat_member(uuid, uuid) TO authenticated, service_role;

-- Live updates: a new message changes the conversation row; only its participants hear it. The row holds no message text.
GRANT SELECT (id, kind, message_count, last_message_at) ON public.support_chats TO authenticated;
CREATE POLICY "Participants hear changes of their internal conversations" ON public.support_chats
  FOR SELECT TO authenticated USING (public.support_chat_member((select auth.uid()), id));
ALTER PUBLICATION supabase_realtime ADD TABLE public.support_chats;

CREATE FUNCTION public.support_chat_open_direct(_other uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_key text;
  v_chat uuid;
BEGIN
  IF NOT public.support_can(v_uid, 'internal_chat') THEN RAISE EXCEPTION 'support_forbidden' USING ERRCODE = '42501'; END IF;
  IF _other IS NULL OR _other = v_uid OR NOT public.support_can(_other, 'internal_chat') THEN RAISE EXCEPTION 'support_target'; END IF;
  v_key := least(v_uid::text, _other::text) || ':' || greatest(v_uid::text, _other::text);
  INSERT INTO public.support_chats (kind, direct_key, created_by) VALUES ('direct', v_key, v_uid) ON CONFLICT (direct_key) DO NOTHING;
  SELECT id INTO v_chat FROM public.support_chats WHERE direct_key = v_key;
  INSERT INTO public.support_chat_members (chat_id, user_id) VALUES (v_chat, v_uid), (v_chat, _other) ON CONFLICT DO NOTHING;
  RETURN v_chat;
END $$;

-- One internal message. The same key never creates a second one. A message that points to a
-- support request needs the sender's own right to open it and grants nothing to the readers.
CREATE FUNCTION public.support_chat_send(_chat uuid, _key uuid, _body text, _kind text, _request uuid, _with_files boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_body text := coalesce(btrim(_body), '');
  v_kind text := coalesce(_kind, 'text');
  v_chat public.support_chats%ROWTYPE;
  v_message uuid;
BEGIN
  IF NOT public.support_can(v_uid, 'internal_chat') THEN RAISE EXCEPTION 'support_forbidden' USING ERRCODE = '42501'; END IF;
  IF _key IS NULL OR v_kind NOT IN ('text','request','assist') THEN RAISE EXCEPTION 'support_invalid'; END IF;
  SELECT * INTO v_chat FROM public.support_chats WHERE id = _chat FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'support_not_found'; END IF;
  IF NOT public.support_chat_member(v_uid, _chat) THEN RAISE EXCEPTION 'support_forbidden' USING ERRCODE = '42501'; END IF;
  SELECT id INTO v_message FROM public.support_chat_messages WHERE chat_id = _chat AND author_id = v_uid AND client_key = _key;
  IF v_message IS NOT NULL THEN RETURN jsonb_build_object('message_id', v_message); END IF;
  IF v_kind = 'text' THEN
    IF _request IS NOT NULL THEN RAISE EXCEPTION 'support_invalid'; END IF;
  ELSIF _request IS NULL OR NOT public.support_can_open(v_uid, _request) THEN
    RAISE EXCEPTION 'support_forbidden' USING ERRCODE = '42501';
  END IF;
  IF length(v_body) > 4000 OR (v_body = '' AND v_kind = 'text' AND NOT coalesce(_with_files, false)) THEN RAISE EXCEPTION 'support_invalid'; END IF;

  INSERT INTO public.support_chat_messages (chat_id, author_id, author_name, body, kind, request_id, client_key)
  VALUES (_chat, v_uid, (SELECT display_name FROM public.support_operators WHERE user_id = v_uid), v_body, v_kind, _request, _key)
  RETURNING id INTO v_message;
  UPDATE public.support_chats SET message_count = message_count + 1, last_message_at = now() WHERE id = _chat;
  INSERT INTO public.support_chat_members (chat_id, user_id, seen_count, read_at)
  VALUES (_chat, v_uid, v_chat.message_count + 1, now())
  ON CONFLICT (chat_id, user_id) DO UPDATE SET seen_count = excluded.seen_count, read_at = now();
  RETURN jsonb_build_object('message_id', v_message);
END $$;

CREATE FUNCTION public.support_chat_mark_read(_chat uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF NOT public.support_chat_member(v_uid, _chat) THEN RAISE EXCEPTION 'support_forbidden' USING ERRCODE = '42501'; END IF;
  INSERT INTO public.support_chat_members (chat_id, user_id, seen_count, read_at)
  SELECT c.id, v_uid, c.message_count, now() FROM public.support_chats c WHERE c.id = _chat
  ON CONFLICT (chat_id, user_id) DO UPDATE SET seen_count = excluded.seen_count, read_at = now()
  WHERE public.support_chat_members.seen_count <> excluded.seen_count;
END $$;

REVOKE EXECUTE ON FUNCTION public.support_chat_open_direct(uuid) FROM public, anon;
REVOKE EXECUTE ON FUNCTION public.support_chat_send(uuid, uuid, text, text, uuid, boolean) FROM public, anon;
REVOKE EXECUTE ON FUNCTION public.support_chat_mark_read(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.support_chat_open_direct(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.support_chat_send(uuid, uuid, text, text, uuid, boolean) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.support_chat_mark_read(uuid) TO authenticated, service_role;

-- Server-only reads.
-- The viewer's conversations: the team chat first, then private ones, each with the viewer's own unread count.
CREATE FUNCTION public.support_chat_list(_viewer uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id', c.id, 'kind', c.kind, 'last_at', c.last_message_at,
    'unread', greatest(c.message_count - coalesce(m.seen_count, 0), 0),
    'other', CASE WHEN c.kind = 'direct' THEN (
      SELECT jsonb_build_object(
        'user_id', x.user_id, 'name', o.display_name, 'job_title', o.job_title,
        'availability', coalesce(o.availability, 'offline'),
        'connected', o.last_seen_at IS NOT NULL AND o.last_seen_at > now() - make_interval(secs => s.presence_seconds),
        'reachable', public.support_can(x.user_id, 'internal_chat'))
      FROM public.support_chat_members x
      LEFT JOIN public.support_operators o ON o.user_id = x.user_id
      CROSS JOIN public.support_settings s
      WHERE x.chat_id = c.id AND x.user_id <> _viewer LIMIT 1) END
  ) ORDER BY (c.kind = 'team') DESC, c.last_message_at DESC NULLS LAST, c.id), '[]'::jsonb)
  FROM public.support_chats c
  LEFT JOIN public.support_chat_members m ON m.chat_id = c.id AND m.user_id = _viewer
  WHERE public.support_can(_viewer, 'internal_chat') AND (c.kind = 'team' OR m.user_id IS NOT NULL)
$$;

CREATE FUNCTION public.support_chat_unread(_viewer uuid) RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE WHEN public.support_can(_viewer, 'internal_chat') THEN coalesce((
    SELECT sum(greatest(c.message_count - coalesce(m.seen_count, 0), 0))::integer
    FROM public.support_chats c
    LEFT JOIN public.support_chat_members m ON m.chat_id = c.id AND m.user_id = _viewer
    WHERE c.kind = 'team' OR m.user_id IS NOT NULL), 0) ELSE 0 END
$$;

-- Colleagues who can be written to, found by display name or job title.
CREATE FUNCTION public.support_chat_directory(_viewer uuid, _q text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(jsonb_agg(to_jsonb(d) ORDER BY d.name, d.user_id), '[]'::jsonb) FROM (
    SELECT o.user_id, o.display_name AS name, o.job_title, o.availability,
      (o.last_seen_at IS NOT NULL AND o.last_seen_at > now() - make_interval(secs => s.presence_seconds)) AS connected,
      true AS reachable
    FROM public.support_operators o CROSS JOIN public.support_settings s
    WHERE public.support_can(_viewer, 'internal_chat')
      AND o.active AND o.user_id <> _viewer AND o.permissions @> ARRAY['view_requests','internal_chat']
      AND (nullif(btrim(coalesce(_q, '')), '') IS NULL
        OR position(lower(btrim(_q)) in lower(o.display_name)) > 0
        OR position(lower(btrim(_q)) in lower(coalesce(o.job_title, ''))) > 0)
    ORDER BY o.display_name, o.user_id
    LIMIT 50
  ) d
$$;

REVOKE EXECUTE ON FUNCTION public.support_chat_list(uuid) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.support_chat_unread(uuid) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.support_chat_directory(uuid, text) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.support_chat_attachment_guard() FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.support_chat_list(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.support_chat_unread(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.support_chat_directory(uuid, text) TO service_role;