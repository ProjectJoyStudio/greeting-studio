-- Order 70: Administrator Activity Log — server-side pages, search, Editor protection, append-only history.

CREATE INDEX IF NOT EXISTS admin_audit_log_created_idx
  ON public.admin_audit_log (created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS admin_audit_log_action_idx
  ON public.admin_audit_log (action, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS admin_audit_log_affected_idx
  ON public.admin_audit_log ((request_metadata->>'affected_user_id'), created_at DESC, id DESC)
  WHERE (request_metadata->>'affected_user_id') IS NOT NULL;

-- Financial entries: never shown to an Editor.
CREATE OR REPLACE FUNCTION public.admin_activity_financial(_action text, _entity_type text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT split_part(coalesce(_action, ''), '.', 1) IN
           ('accounting', 'provider_finance', 'charity', 'test_credits', 'reward_credits',
            'credits', 'credit', 'payment', 'payments', 'wallet', 'product')
      OR coalesce(_action, '') ~* '(tariff|pricing|price|budget|offer|credit|payment|refund|topup|expense|finance|donat)'
      OR coalesce(_entity_type, '') ~* '(credit|wallet|tariff|payment|finance|accounting|charity|offer|price)';
$$;

-- Money-related values inside other entries are hidden from an Editor.
CREATE OR REPLACE FUNCTION public.admin_activity_redact(_v jsonb)
RETURNS jsonb
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public
AS $$
DECLARE
  r jsonb;
  k text;
  v jsonb;
BEGIN
  IF _v IS NULL THEN
    RETURN NULL;
  END IF;
  IF jsonb_typeof(_v) = 'object' THEN
    r := '{}'::jsonb;
    FOR k, v IN SELECT key, value FROM jsonb_each(_v) LOOP
      IF k ~* '(price|credit|amount|cost|cents|eur|usd|balance|tariff|paid|payment|budget|money|refund|charge|spent|exchange|wallet|invoice)' THEN
        r := r || jsonb_build_object(k, '[hidden]');
      ELSE
        r := r || jsonb_build_object(k, public.admin_activity_redact(v));
      END IF;
    END LOOP;
    RETURN r;
  ELSIF jsonb_typeof(_v) = 'array' THEN
    RETURN coalesce((SELECT jsonb_agg(public.admin_activity_redact(e)) FROM jsonb_array_elements(_v) e), '[]'::jsonb);
  END IF;
  RETURN _v;
END;
$$;

-- One page of 20 entries, newest first, with the total of matching entries.
CREATE OR REPLACE FUNCTION public.admin_activity_page(
  _employee text DEFAULT NULL,
  _action text DEFAULT NULL,
  _prefixes text[] DEFAULT NULL,
  _exclude boolean DEFAULT false,
  _customer text DEFAULT NULL,
  _from timestamptz DEFAULT NULL,
  _to timestamptz DEFAULT NULL,
  _page integer DEFAULT 1
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_full boolean;
  v_emp text := nullif(btrim(coalesce(_employee, '')), '');
  v_cust text := nullif(lower(btrim(coalesce(_customer, ''))), '');
  v_act text := nullif(btrim(coalesce(_action, '')), '');
  v_emp_id uuid;
  v_emp_pat text;
  v_page integer := least(greatest(coalesce(_page, 1), 1), 1000000);
  v_uuid constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  v_total bigint;
  v_rows jsonb;
BEGIN
  IF v_uid IS NULL OR NOT public.staff_section(v_uid, 'activity_log') THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  v_full := public.is_full_admin(v_uid);

  IF v_cust IS NOT NULL AND v_cust !~ v_uuid THEN
    RETURN jsonb_build_object('total', 0, 'full', v_full, 'rows', '[]'::jsonb);
  END IF;
  IF v_emp IS NOT NULL THEN
    IF lower(v_emp) ~ v_uuid THEN
      v_emp_id := lower(v_emp)::uuid;
    ELSE
      v_emp_pat := '%' || replace(replace(replace(v_emp, '\', '\\'), '%', '\%'), '_', '\_') || '%';
    END IF;
  END IF;

  WITH f AS (
    SELECT l.id, l.created_at, l.action, l.entity_type, l.entity_id, l.actor_user_id,
           l.request_metadata->>'affected_user_id' AS affected
      FROM public.admin_audit_log l
     WHERE (v_full OR NOT public.admin_activity_financial(l.action, l.entity_type))
       AND (v_act IS NULL OR l.action = v_act)
       AND (_prefixes IS NULL OR ((split_part(l.action, '.', 1) = ANY (_prefixes)) <> coalesce(_exclude, false)))
       AND (v_cust IS NULL OR l.request_metadata->>'affected_user_id' = v_cust)
       AND (_from IS NULL OR l.created_at >= _from)
       AND (_to IS NULL OR l.created_at < _to)
       AND (v_emp_id IS NULL OR l.actor_user_id = v_emp_id)
       AND (v_emp_pat IS NULL OR l.actor_user_id IN (
              SELECT u.id FROM auth.users u
                LEFT JOIN public.profiles p ON p.id = u.id
               WHERE u.email ILIKE v_emp_pat OR p.display_name ILIKE v_emp_pat))
  ), pg AS (
    SELECT * FROM f ORDER BY created_at DESC, id DESC LIMIT 20 OFFSET (v_page - 1) * 20
  )
  SELECT (SELECT count(*) FROM f),
         coalesce((
           SELECT jsonb_agg(jsonb_build_object(
                    'id', pg.id,
                    'created_at', pg.created_at,
                    'action', pg.action,
                    'entity_type', pg.entity_type,
                    'entity_id', pg.entity_id,
                    'actor_user_id', pg.actor_user_id,
                    'actor_name', ap.display_name,
                    'actor_email', au.email,
                    'affected_user_id', pg.affected,
                    'affected_email', cu.email
                  ) ORDER BY pg.created_at DESC, pg.id DESC)
             FROM pg
             LEFT JOIN auth.users au ON au.id = pg.actor_user_id
             LEFT JOIN public.profiles ap ON ap.id = pg.actor_user_id
             LEFT JOIN auth.users cu
               ON v_full AND cu.id = CASE WHEN pg.affected ~ v_uuid THEN pg.affected::uuid END
         ), '[]'::jsonb)
    INTO v_total, v_rows;

  RETURN jsonb_build_object('total', v_total, 'full', v_full, 'rows', v_rows);
END;
$$;

-- Action types present in the part of the history the caller may see.
CREATE OR REPLACE FUNCTION public.admin_activity_actions()
RETURNS text[]
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_full boolean;
  v_out text[];
BEGIN
  IF v_uid IS NULL OR NOT public.staff_section(v_uid, 'activity_log') THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  v_full := public.is_full_admin(v_uid);
  SELECT coalesce(array_agg(q.action ORDER BY q.action), '{}')
    INTO v_out
    FROM (SELECT DISTINCT l.action FROM public.admin_audit_log l
           WHERE v_full OR NOT public.admin_activity_financial(l.action, l.entity_type)) q;
  RETURN v_out;
END;
$$;

-- Previous and new values of one entry, read only when opened.
CREATE OR REPLACE FUNCTION public.admin_activity_detail(_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_full boolean;
  v_row public.admin_audit_log%ROWTYPE;
BEGIN
  IF v_uid IS NULL OR NOT public.staff_section(v_uid, 'activity_log') THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  v_full := public.is_full_admin(v_uid);
  SELECT * INTO v_row FROM public.admin_audit_log WHERE id = _id;
  IF NOT FOUND OR (NOT v_full AND public.admin_activity_financial(v_row.action, v_row.entity_type)) THEN
    RETURN NULL;
  END IF;
  RETURN jsonb_build_object(
    'previous_data', CASE WHEN v_full THEN v_row.previous_data ELSE public.admin_activity_redact(v_row.previous_data) END,
    'new_data', CASE WHEN v_full THEN v_row.new_data ELSE public.admin_activity_redact(v_row.new_data) END,
    'redacted', NOT v_full
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_activity_financial(text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_activity_redact(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_activity_page(text, text, text[], boolean, text, timestamptz, timestamptz, integer) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_activity_actions() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_activity_detail(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_activity_page(text, text, text[], boolean, text, timestamptz, timestamptz, integer) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_activity_actions() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_activity_detail(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_activity_financial(text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.admin_activity_redact(jsonb) TO service_role;

-- Direct reading of the table: Admin and Super Admin only. Editors read through the functions above.
ALTER POLICY audit_admin_read ON public.admin_audit_log
  USING ((SELECT public.is_full_admin((SELECT auth.uid()))));

-- Recorded history is append-only.
REVOKE UPDATE, DELETE, TRUNCATE ON public.admin_audit_log FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.admin_audit_log_protect()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  -- Only the automatic clearing of a removed account's reference is allowed.
  IF TG_OP = 'UPDATE'
     AND NEW.actor_user_id IS NULL
     AND (to_jsonb(NEW) - 'actor_user_id') = (to_jsonb(OLD) - 'actor_user_id') THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'admin_audit_log_is_append_only' USING ERRCODE = '42501';
END;
$$;
REVOKE ALL ON FUNCTION public.admin_audit_log_protect() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS admin_audit_log_protect ON public.admin_audit_log;
CREATE TRIGGER admin_audit_log_protect
  BEFORE UPDATE OR DELETE ON public.admin_audit_log
  FOR EACH ROW EXECUTE FUNCTION public.admin_audit_log_protect();

DROP TRIGGER IF EXISTS admin_audit_log_no_truncate ON public.admin_audit_log;
CREATE TRIGGER admin_audit_log_no_truncate
  BEFORE TRUNCATE ON public.admin_audit_log
  FOR EACH STATEMENT EXECUTE FUNCTION public.admin_audit_log_protect();
