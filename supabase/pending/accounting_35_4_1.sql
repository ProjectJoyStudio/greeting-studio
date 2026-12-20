-- Project Joy Accounting, Order 35.4.1: financial document improvements.
-- No size limit of the site's own, uploads in parts straight to the private working storage, antivirus
-- states that close access until a real scan has passed, access that follows the rights for the linked
-- records, replacement with a chosen move of links, the whole history in pages. Nothing here stores, copies,
-- scans or deletes a file, creates a schedule, or changes a financial amount.

-- ---- Size: an optional limit set by the owner; NULL = the site imposes none ----
ALTER TABLE public.accounting_settings
  ADD COLUMN document_limit_mb integer CHECK (document_limit_mb IS NULL OR document_limit_mb BETWEEN 1 AND 5000000);
COMMENT ON COLUMN public.accounting_settings.document_max_mb IS 'DEPRECATED: replaced by document_limit_mb (NULL = no limit)';

-- ---- Security check and replacement facts ----
-- Every document, the existing ones included, starts as "awaiting scan": nothing is called safe without a scan.
ALTER TABLE public.accounting_documents
  ADD COLUMN scan_state text NOT NULL DEFAULT 'pending' CHECK (scan_state IN ('pending', 'scanning', 'clean', 'infected', 'failed', 'unavailable')),
  ADD COLUMN scan_at timestamptz,
  ADD COLUMN scan_engine text,
  ADD COLUMN scan_detail text,
  ADD COLUMN scan_token uuid,
  ADD COLUMN scan_started_at timestamptz,
  ADD COLUMN scan_attempts integer NOT NULL DEFAULT 0,
  ADD COLUMN replace_reason text,
  ADD COLUMN replace_moves jsonb,
  ADD COLUMN replace_applied_at timestamptz;
CREATE INDEX accounting_documents_scan ON public.accounting_documents (scan_state);

-- ---- One upload in parts per document: the storage's own upload session, never a storage address ----
CREATE TABLE public.accounting_document_uploads (
  document_id uuid PRIMARY KEY REFERENCES public.accounting_documents(id),
  upload_id text NOT NULL CHECK (length(upload_id) BETWEEN 1 AND 2000),
  part_size bigint NOT NULL CHECK (part_size > 0),
  part_count integer NOT NULL CHECK (part_count BETWEEN 1 AND 10000),
  started_by uuid NOT NULL,
  started_at timestamptz NOT NULL DEFAULT now(),
  restarts integer NOT NULL DEFAULT 0,
  assembled_at timestamptz
);

-- ---- One-time download passes: valid for a minute, for one person and one document, stored only as a hash ----
CREATE TABLE public.accounting_document_tickets (
  token_hash text PRIMARY KEY CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  document_id uuid NOT NULL REFERENCES public.accounting_documents(id),
  user_id uuid NOT NULL,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX accounting_document_tickets_document ON public.accounting_document_tickets (document_id);
CREATE INDEX accounting_document_tickets_expiry ON public.accounting_document_tickets (expires_at);

ALTER TABLE public.accounting_document_uploads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.accounting_document_tickets ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.accounting_document_uploads, public.accounting_document_tickets FROM public, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.accounting_document_uploads TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.accounting_document_tickets TO service_role;

-- ---- Helpers ----
-- The security state a reader is shown. A scan that never reported back counts as failed, never as passed.
CREATE FUNCTION public.accounting_document_security(p_state text, p_scan text, p_started timestamptz) RETURNS text
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT CASE
    WHEN p_state <> 'stored' THEN 'pending'
    WHEN p_scan = 'scanning' AND (p_started IS NULL OR p_started < now() - interval '15 minutes') THEN 'failed'
    ELSE p_scan
  END
$$;

-- Whether a person may know this document at all: the right to view documents, and the right for every
-- record it is or ever was attached to (an ended link keeps its restriction), and the same for the
-- document it replaces.
CREATE FUNCTION public.accounting_document_visible(p_actor uuid, p_doc uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  cur uuid := p_doc;
  nxt uuid;
  n integer := 0;
BEGIN
  IF p_actor IS NULL OR p_doc IS NULL OR NOT public.accounting_can(p_actor, 'view_documents') THEN RETURN false; END IF;
  WHILE cur IS NOT NULL LOOP
    IF n >= 50 THEN RETURN false; END IF;
    IF EXISTS (SELECT 1 FROM public.accounting_record_documents l
                WHERE l.document_id = cur AND NOT public.accounting_can_see_record(p_actor, l.record_id)) THEN
      RETURN false;
    END IF;
    IF EXISTS (SELECT 1 FROM public.accounting_document_targets x WHERE x.document_id = cur AND x.target_kind = 'provider_topup')
       AND NOT public.accounting_can(p_actor, 'view_expense_details') THEN
      RETURN false;
    END IF;
    IF EXISTS (SELECT 1 FROM public.accounting_document_targets x WHERE x.document_id = cur AND x.target_kind = 'provider_month')
       AND NOT public.accounting_can(p_actor, 'view_expenses') THEN
      RETURN false;
    END IF;
    SELECT d.replaces_id INTO nxt FROM public.accounting_documents d WHERE d.id = cur;
    IF NOT FOUND THEN RETURN false; END IF;
    cur := nxt;
    n := n + 1;
  END LOOP;
  RETURN true;
END $$;

-- NULL when this person may download this original now; otherwise the reason. A file that has not passed
-- the security check is closed to everyone.
CREATE FUNCTION public.accounting_document_download_error(p_actor uuid, p_id uuid) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  d public.accounting_documents;
  v_security text;
BEGIN
  IF p_actor IS NULL OR NOT (public.accounting_can(p_actor, 'view_documents') AND public.accounting_can(p_actor, 'download_documents')) THEN
    RETURN 'forbidden';
  END IF;
  SELECT * INTO d FROM public.accounting_documents x WHERE x.id = p_id;
  IF NOT FOUND THEN RETURN 'not_found'; END IF;
  IF NOT public.accounting_document_visible(p_actor, p_id) THEN RETURN 'forbidden'; END IF;
  IF d.state <> 'stored' THEN RETURN 'doc_not_stored'; END IF;
  v_security := public.accounting_document_security(d.state, d.scan_state, d.scan_started_at);
  IF v_security = 'infected' THEN RETURN 'doc_threat'; END IF;
  IF v_security <> 'clean' THEN RETURN 'doc_not_scanned'; END IF;
  RETURN NULL;
END $$;

-- ---- The existing rules, with the new checks ----
CREATE OR REPLACE FUNCTION public.accounting_documents_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF TG_OP <> 'UPDATE' THEN
    RAISE EXCEPTION 'accounting documents are never removed';
  END IF;
  IF NEW.id <> OLD.id OR NEW.original_filename <> OLD.original_filename OR NEW.file_ext <> OLD.file_ext
     OR NEW.size_bytes <> OLD.size_bytes OR NEW.sha256 <> OLD.sha256 OR NEW.object_key <> OLD.object_key
     OR NEW.client_key <> OLD.client_key OR NEW.created_at <> OLD.created_at OR NEW.created_by <> OLD.created_by
     OR NEW.replaces_id IS DISTINCT FROM OLD.replaces_id THEN
    RAISE EXCEPTION 'the file facts of an accounting document cannot be changed';
  END IF;
  IF NEW.state <> OLD.state AND NOT (OLD.state = 'awaiting_upload' AND NEW.state IN ('stored', 'rejected')) THEN
    RAISE EXCEPTION 'an accounting document cannot return to an earlier state';
  END IF;
  IF NEW.replace_reason IS DISTINCT FROM OLD.replace_reason
     OR (OLD.replace_applied_at IS NOT NULL AND NEW.replace_applied_at IS DISTINCT FROM OLD.replace_applied_at) THEN
    RAISE EXCEPTION 'the replacement facts of an accounting document cannot be changed';
  END IF;
  IF OLD.stored_at IS NOT NULL AND NEW.stored_at IS DISTINCT FROM OLD.stored_at THEN
    RAISE EXCEPTION 'the storage time of an accounting document cannot be changed';
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.accounting_document_row(d public.accounting_documents) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object('id', d.id, 'docType', d.doc_type, 'title', d.title, 'number', d.doc_number, 'issuer', d.issuer,
    'sourceId', d.source_id, 'sourceName', (SELECT s.name FROM public.accounting_sources s WHERE s.id = d.source_id),
    'documentDate', d.document_date, 'periodStart', d.period_start, 'periodEnd', d.period_end,
    'amount', d.amount::text, 'currency', d.currency, 'note', d.note,
    'fileName', d.original_filename, 'ext', d.file_ext, 'size', d.size_bytes, 'sha256', d.sha256,
    'createdAt', d.created_at, 'createdBy', (SELECT u.email FROM auth.users u WHERE u.id = d.created_by), 'storedAt', d.stored_at,
    'stateReason', d.state_reason, 'status', public.accounting_document_status(d.state, d.object_key, d.sha256),
    'links', (SELECT count(*) FROM public.accounting_record_documents l WHERE l.document_id = d.id AND l.active)
           + (SELECT count(*) FROM public.accounting_document_targets x WHERE x.document_id = d.id AND x.active),
    'replacesId', d.replaces_id,
    'replacedById', (SELECT n.id FROM public.accounting_documents n WHERE n.replaces_id = d.id AND n.state <> 'rejected' LIMIT 1),
    'version', d.version, 'security', public.accounting_document_security(d.state, d.scan_state, d.scan_started_at), 'scanAt', d.scan_at,
    'scanEngine', d.scan_engine, 'scanDetail', d.scan_detail, 'scanAttempts', d.scan_attempts, 'replaceReason', d.replace_reason,
    'movesPlanned', CASE WHEN d.replaces_id IS NOT NULL AND d.replace_applied_at IS NULL THEN jsonb_array_length(coalesce(d.replace_moves, '[]'::jsonb)) ELSE 0 END)
$$;

CREATE OR REPLACE FUNCTION public.accounting_documents_list(p_actor uuid, p_filter jsonb, p_limit integer, p_offset integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  f jsonb := coalesce(p_filter, '{}'::jsonb);
  uuid_re constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  lim integer := least(greatest(coalesce(p_limit, 20), 1), 50);
  off integer := least(greatest(coalesce(p_offset, 0), 0), 1000000);
  f_type text;
  f_source uuid;
  f_q text;
  f_number text;
  f_file text;
  f_from date;
  f_to date;
  f_pfrom date;
  f_pto date;
  f_currency text;
  f_status text;
  f_linked text;
  f_security text;
  f_kind text;
  f_target uuid;
  f_month date;
  v_rows jsonb;
  v_total bigint;
  v_max integer;
BEGIN
  IF p_actor IS NULL OR NOT public.accounting_can(p_actor, 'view_documents') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF jsonb_typeof(f) <> 'object' OR length(f::text) > 4000 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END IF;
  f_type := nullif(f->>'docType', '');
  IF coalesce(f->>'sourceId', '') ~ uuid_re THEN f_source := (f->>'sourceId')::uuid; END IF;
  f_q := nullif(btrim(coalesce(f->>'q', '')), '');
  f_number := nullif(btrim(coalesce(f->>'number', '')), '');
  f_file := nullif(btrim(coalesce(f->>'fileName', '')), '');
  IF f_q IS NOT NULL THEN f_q := '%' || replace(replace(replace(left(f_q, 100), '\', '\\'), '%', '\%'), '_', '\_') || '%'; END IF;
  IF f_number IS NOT NULL THEN f_number := '%' || replace(replace(replace(left(f_number, 100), '\', '\\'), '%', '\%'), '_', '\_') || '%'; END IF;
  IF f_file IS NOT NULL THEN f_file := '%' || replace(replace(replace(left(f_file, 100), '\', '\\'), '%', '\%'), '_', '\_') || '%'; END IF;
  f_from := public.accounting_document_date(f->>'from');
  f_to := public.accounting_document_date(f->>'to');
  f_pfrom := public.accounting_document_date(f->>'periodFrom');
  f_pto := public.accounting_document_date(f->>'periodTo');
  f_currency := nullif(f->>'currency', '');
  f_status := nullif(f->>'status', '');
  f_linked := nullif(f->>'linked', '');
  f_security := nullif(f->>'security', '');
  f_kind := nullif(f->>'targetKind', '');
  IF f_kind IS NOT NULL THEN
    IF coalesce(f->>'targetId', '') !~ uuid_re THEN RETURN jsonb_build_object('ok', false, 'error', 'invalid'); END IF;
    f_target := (f->>'targetId')::uuid;
    f_month := public.accounting_document_date(f->>'targetMonth');
    -- A link is never a way around the right for the record itself.
    IF public.accounting_document_target_error(p_actor, f_kind, f_target, f_month) IS NOT NULL THEN
      RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
    END IF;
  END IF;

  SELECT coalesce(jsonb_agg(public.accounting_document_row(x.doc) ORDER BY x.rn) FILTER (WHERE x.rn > off AND x.rn <= off + lim), '[]'::jsonb),
         coalesce(max(x.total), 0)
    INTO v_rows, v_total
  FROM (
    SELECT d AS doc, count(*) OVER () AS total, row_number() OVER (ORDER BY d.created_at DESC, d.id DESC) AS rn
      FROM public.accounting_documents d
     WHERE (d.state <> 'rejected' OR f_status = 'rejected')
       AND (f_security IS NULL OR (d.state = 'stored' AND public.accounting_document_security(d.state, d.scan_state, d.scan_started_at) = f_security))
       AND (f_type IS NULL OR d.doc_type = f_type)
       AND (f_source IS NULL OR d.source_id = f_source)
       AND (f_q IS NULL OR d.title ILIKE f_q OR d.issuer ILIKE f_q
            OR EXISTS (SELECT 1 FROM public.accounting_sources s WHERE s.id = d.source_id AND s.name ILIKE f_q))
       AND (f_number IS NULL OR d.doc_number ILIKE f_number)
       AND (f_file IS NULL OR d.original_filename ILIKE f_file)
       AND (f_from IS NULL OR d.document_date >= f_from)
       AND (f_to IS NULL OR d.document_date <= f_to)
       AND (f_pfrom IS NULL OR d.period_end >= f_pfrom)
       AND (f_pto IS NULL OR d.period_start <= f_pto)
       AND (f_currency IS NULL OR d.currency = f_currency)
       AND (f_status IS NULL OR public.accounting_document_status(d.state, d.object_key, d.sha256) = f_status)
       AND (f_linked IS NULL OR (f_linked = 'yes') = (
              EXISTS (SELECT 1 FROM public.accounting_record_documents l WHERE l.document_id = d.id AND l.active)
              OR EXISTS (SELECT 1 FROM public.accounting_document_targets t WHERE t.document_id = d.id AND t.active)))
       AND (f_kind IS NULL
            OR (f_kind = 'record' AND EXISTS (SELECT 1 FROM public.accounting_record_documents l
                                               WHERE l.document_id = d.id AND l.record_id = f_target AND l.active))
            OR (f_kind <> 'record' AND EXISTS (SELECT 1 FROM public.accounting_document_targets t
                                                WHERE t.document_id = d.id AND t.target_kind = f_kind AND t.target_id = f_target
                                                  AND t.month IS NOT DISTINCT FROM f_month AND t.active)))
       -- A document tied to a record its reader may not see is not listed and not counted.
       AND public.accounting_document_visible(p_actor, d.id)
  ) x
  WHERE (x.rn > off AND x.rn <= off + lim) OR x.rn = 1;
  SELECT s.document_limit_mb INTO v_max FROM public.accounting_settings s WHERE s.id;
  RETURN jsonb_build_object('ok', true, 'rows', v_rows, 'total', v_total, 'limit', lim, 'maxMb', v_max);
END $$;

CREATE OR REPLACE FUNCTION public.accounting_document_get(p_actor uuid, p_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  d public.accounting_documents;
  v_links jsonb;
  v_history jsonb;
  v_storage jsonb;
  v_moves jsonb;
BEGIN
  IF p_actor IS NULL OR NOT public.accounting_can(p_actor, 'view_documents') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  SELECT * INTO d FROM public.accounting_documents x WHERE x.id = p_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
  IF NOT public.accounting_document_visible(p_actor, p_id) THEN RETURN jsonb_build_object('ok', false, 'error', 'forbidden'); END IF;
  IF NOT EXISTS (SELECT 1 FROM public.admin_audit_log a WHERE a.entity_type = 'accounting_document' AND a.entity_id = p_id::text
                  AND a.action = 'accounting.document_opened' AND a.actor_user_id = p_actor AND a.created_at > now() - interval '10 minutes') THEN
    INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
    VALUES (p_actor, 'accounting.document_opened', 'accounting_document', p_id::text, NULL, NULL);
  END IF;

  SELECT coalesce(jsonb_agg(public.accounting_document_target_view(p_actor, k.kind, k.target_id, k.month)
      || jsonb_build_object('active', k.active, 'linkedAt', k.created_at, 'linkedBy', u.email, 'endedAt', k.ended_at,
           'endedBy', e.email, 'endReason', k.end_reason) ORDER BY k.active DESC, k.created_at DESC), '[]'::jsonb)
    INTO v_links
  FROM (
    SELECT 'record'::text AS kind, l.record_id AS target_id, NULL::date AS month, l.active, l.created_at, l.created_by, l.ended_at, l.ended_by, l.end_reason
      FROM public.accounting_record_documents l WHERE l.document_id = p_id
    UNION ALL
    SELECT t.target_kind, t.target_id, t.month, t.active, t.created_at, t.created_by, t.ended_at, t.ended_by, t.end_reason
      FROM public.accounting_document_targets t WHERE t.document_id = p_id
  ) k
  LEFT JOIN auth.users u ON u.id = k.created_by
  LEFT JOIN auth.users e ON e.id = k.ended_by;

  -- The history is read in pages by accounting_document_history.
  v_history := '[]'::jsonb;
  SELECT coalesce(jsonb_agg(public.accounting_document_target_view(p_actor, m->>'kind', (m->>'id')::uuid, public.accounting_document_date(m->>'month'))
      || jsonb_build_object('state', m->>'state')), '[]'::jsonb)
    INTO v_moves
    FROM jsonb_array_elements(coalesce(d.replace_moves, '[]'::jsonb)) m;

  SELECT jsonb_build_object(
      'primary', (SELECT jsonb_build_object('status', p.status, 'verifiedAt', p.verified_at, 'matches', p.checksum = 'sha256:' || d.sha256)
                    FROM public.storage_placements p WHERE p.object_key = d.object_key AND p.role = 'primary' LIMIT 1),
      'backup', (SELECT jsonb_build_object('status', b.status, 'verifiedAt', b.verified_at, 'matches', b.checksum = 'sha256:' || d.sha256)
                   FROM public.storage_placements b WHERE b.object_key = d.object_key AND b.role = 'backup' LIMIT 1))
    INTO v_storage;

  RETURN jsonb_build_object('ok', true, 'document', public.accounting_document_row(d), 'storage', v_storage, 'links', v_links,
    'history', v_history, 'moves', v_moves, 'movesAppliedAt', d.replace_applied_at,
    'replaces', (SELECT jsonb_build_object('id', o.id, 'title', o.title) FROM public.accounting_documents o WHERE o.id = d.replaces_id),
    'replacedBy', (SELECT jsonb_build_object('id', n.id, 'title', n.title) FROM public.accounting_documents n
                    WHERE n.replaces_id = d.id AND n.state <> 'rejected' LIMIT 1));
END $$;

CREATE OR REPLACE FUNCTION public.accounting_documents_for_targets(p_actor uuid, p_targets jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  t jsonb;
  t_kind text;
  t_id uuid;
  t_month date;
  v_named boolean;
  v_docs jsonb;
  v_out jsonb := '[]'::jsonb;
BEGIN
  IF p_actor IS NULL OR NOT public.accounting_can(p_actor, 'any') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF p_targets IS NULL OR jsonb_typeof(p_targets) <> 'array' OR jsonb_array_length(p_targets) > 60 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END IF;
  v_named := public.accounting_can(p_actor, 'view_documents');
  FOR t IN SELECT * FROM jsonb_array_elements(p_targets) LOOP
    t_kind := t->>'kind';
    IF coalesce(t->>'id', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN CONTINUE; END IF;
    t_id := (t->>'id')::uuid;
    t_month := public.accounting_document_date(t->>'month');
    IF public.accounting_document_target_error(p_actor, t_kind, t_id, t_month) IS NOT NULL THEN CONTINUE; END IF;
    SELECT coalesce(jsonb_agg(jsonb_build_object('id', CASE WHEN v_named AND public.accounting_document_visible(p_actor, d.id) THEN d.id END,
        'title', CASE WHEN v_named AND public.accounting_document_visible(p_actor, d.id) THEN d.title END, 'security', public.accounting_document_security(d.state, d.scan_state, d.scan_started_at),
        'docType', d.doc_type, 'status', public.accounting_document_status(d.state, d.object_key, d.sha256)) ORDER BY d.created_at, d.id), '[]'::jsonb)
      INTO v_docs
      FROM public.accounting_documents d
     WHERE d.state <> 'rejected'
       AND ((t_kind = 'record' AND EXISTS (SELECT 1 FROM public.accounting_record_documents l
                                            WHERE l.document_id = d.id AND l.record_id = t_id AND l.active))
         OR (t_kind <> 'record' AND EXISTS (SELECT 1 FROM public.accounting_document_targets x
                                             WHERE x.document_id = d.id AND x.target_kind = t_kind AND x.target_id = t_id
                                               AND x.month IS NOT DISTINCT FROM t_month AND x.active)));
    v_out := v_out || jsonb_build_array(jsonb_build_object('kind', t_kind, 'id', t_id, 'month', t_month, 'docs', v_docs));
  END LOOP;
  RETURN jsonb_build_object('ok', true, 'rows', v_out);
END $$;

CREATE OR REPLACE FUNCTION public.accounting_document_file(p_actor uuid, p_id uuid, p_purpose text) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  d public.accounting_documents;
  lim integer;
  err text;
BEGIN
  IF p_actor IS NULL OR p_purpose IS NULL OR p_purpose NOT IN ('store', 'recover', 'download') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END IF;
  IF p_purpose = 'download' THEN
    IF NOT (public.accounting_can(p_actor, 'view_documents') AND public.accounting_can(p_actor, 'download_documents')) THEN
      RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
    END IF;
  ELSIF NOT public.accounting_can(p_actor, 'upload_documents') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  SELECT * INTO d FROM public.accounting_documents x WHERE x.id = p_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
  IF p_purpose = 'download' THEN
    err := public.accounting_document_download_error(p_actor, p_id);
    IF err IS NOT NULL THEN RETURN jsonb_build_object('ok', false, 'error', err); END IF;
    INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
    VALUES (p_actor, 'accounting.document_downloaded', 'accounting_document', d.id::text, NULL,
      jsonb_build_object('fileName', d.original_filename, 'sha256', d.sha256));
  END IF;
  SELECT s.document_limit_mb INTO lim FROM public.accounting_settings s WHERE s.id;
  RETURN jsonb_build_object('ok', true, 'key', d.object_key, 'fileName', d.original_filename, 'ext', d.file_ext,
    'size', d.size_bytes, 'sha256', d.sha256, 'state', d.state, 'maxBytes', lim::bigint * 1048576);
END $$;

CREATE OR REPLACE FUNCTION public.accounting_document_begin(p_actor uuid, p_value jsonb, p_client_key uuid) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  m jsonb;
  meta jsonb;
  cur public.accounting_documents;
  prior public.accounting_documents;
  nid uuid := gen_random_uuid();
  v_name text;
  v_ext text;
  v_size bigint;
  v_sha text;
  v_replaces uuid;
  v_targets jsonb;
  t jsonb;
  t_id uuid;
  t_month date;
  err text;
  lim integer;
  resumed boolean := false;
  v_reason text;
  v_moves jsonb;
  v_moves_in jsonb;
  m_kind text;
  m_id uuid;
  m_month date;
  m_found boolean;
BEGIN
  IF p_actor IS NULL OR NOT public.accounting_can(p_actor, 'upload_documents') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF p_client_key IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'invalid'); END IF;
  m := public.accounting_document_meta(p_value);
  IF (m->>'ok')::boolean IS NOT TRUE THEN RETURN m; END IF;
  meta := m->'meta';

  v_name := btrim(coalesce(p_value->>'fileName', ''));
  v_ext := p_value->>'ext';
  v_sha := p_value->>'sha256';
  IF length(v_name) NOT BETWEEN 1 AND 255 OR v_name ~ '[/\\[:cntrl:]]' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'doc_invalid_file');
  END IF;
  IF v_ext IS NULL OR v_ext NOT IN ('pdf', 'jpg', 'png', 'csv', 'xlsx', 'xml')
     OR lower(v_name) !~ ('\.' || CASE v_ext WHEN 'jpg' THEN '(jpg|jpeg)' ELSE v_ext END || '$') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'doc_bad_type');
  END IF;
  IF jsonb_typeof(p_value->'size') IS DISTINCT FROM 'number' OR (p_value->>'size') !~ '^\d{1,15}$' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'doc_invalid_file');
  END IF;
  v_size := (p_value->>'size')::bigint;
  IF v_size < 1 OR v_sha IS NULL OR v_sha !~ '^[0-9a-f]{64}$' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'doc_invalid_file');
  END IF;
  -- The only limit of the site's own is the one the owner set; with none set there is none.
  SELECT s.document_limit_mb INTO lim FROM public.accounting_settings s WHERE s.id;
  IF lim IS NOT NULL AND v_size > lim::bigint * 1048576 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'doc_too_large', 'maxMb', lim);
  END IF;
  -- The storage itself holds one file of at most about 5 TiB.
  IF v_size > 5497558138880 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'doc_too_large_storage');
  END IF;

  -- A repeated click or a repeated request gives the same document.
  SELECT * INTO cur FROM public.accounting_documents d WHERE d.client_key = p_client_key;
  IF FOUND THEN
    IF cur.sha256 <> v_sha THEN RETURN jsonb_build_object('ok', false, 'error', 'conflict'); END IF;
    RETURN jsonb_build_object('ok', true, 'id', cur.id, 'state', cur.state, 'resumed', true);
  END IF;

  IF nullif(p_value->>'replacesId', '') IS NOT NULL THEN
    IF (p_value->>'replacesId') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      RETURN jsonb_build_object('ok', false, 'error', 'invalid');
    END IF;
    v_replaces := (p_value->>'replacesId')::uuid;
    IF NOT public.accounting_can(p_actor, 'correct_documents') THEN
      RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
    END IF;
    SELECT * INTO prior FROM public.accounting_documents d WHERE d.id = v_replaces FOR UPDATE;
    IF NOT FOUND OR prior.state <> 'stored' THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
    IF EXISTS (SELECT 1 FROM public.accounting_documents n WHERE n.replaces_id = v_replaces AND n.state <> 'rejected') THEN
      RETURN jsonb_build_object('ok', false, 'error', 'doc_already_replaced');
    END IF;
    IF NOT public.accounting_document_visible(p_actor, v_replaces) THEN
      RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
    END IF;
    v_reason := btrim(coalesce(p_value->>'replaceReason', ''));
    IF length(v_reason) NOT BETWEEN 3 AND 500 THEN RETURN jsonb_build_object('ok', false, 'error', 'reason_required'); END IF;
    IF (p_value->>'confirmed') IS DISTINCT FROM 'true' THEN RETURN jsonb_build_object('ok', false, 'error', 'confirmation_required'); END IF;
    -- The links the person chose to move. Nothing moves now: they move when the replacement is stored and has passed the security check.
    v_moves_in := coalesce(p_value->'moves', '[]'::jsonb);
    IF jsonb_typeof(v_moves_in) <> 'array' OR jsonb_array_length(v_moves_in) > 200 THEN
      RETURN jsonb_build_object('ok', false, 'error', 'invalid');
    END IF;
    IF jsonb_array_length(v_moves_in) > 0 AND NOT public.accounting_can(p_actor, 'link_documents') THEN
      RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
    END IF;
    v_moves := '[]'::jsonb;
    FOR t IN SELECT * FROM jsonb_array_elements(v_moves_in) LOOP
      IF coalesce(t->>'id', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
        RETURN jsonb_build_object('ok', false, 'error', 'invalid_target');
      END IF;
      m_kind := t->>'kind';
      m_id := (t->>'id')::uuid;
      m_month := public.accounting_document_date(t->>'month');
      err := public.accounting_document_target_error(p_actor, m_kind, m_id, m_month);
      IF err IS NOT NULL THEN RETURN jsonb_build_object('ok', false, 'error', err); END IF;
      IF m_kind = 'record' THEN
        m_found := EXISTS (SELECT 1 FROM public.accounting_record_documents l WHERE l.record_id = m_id AND l.document_id = v_replaces AND l.active);
      ELSE
        m_found := EXISTS (SELECT 1 FROM public.accounting_document_targets x WHERE x.document_id = v_replaces AND x.target_kind = m_kind
                            AND x.target_id = m_id AND x.month IS NOT DISTINCT FROM m_month AND x.active);
      END IF;
      IF NOT m_found THEN RETURN jsonb_build_object('ok', false, 'error', 'doc_move_not_found'); END IF;
      IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_moves) e WHERE e->>'kind' = m_kind AND e->>'id' = m_id::text
                      AND (e->>'month') IS NOT DISTINCT FROM m_month::text) THEN
        v_moves := v_moves || jsonb_build_array(jsonb_build_object('kind', m_kind, 'id', m_id, 'month', m_month, 'state', 'planned'));
      END IF;
    END LOOP;
  END IF;

  v_targets := coalesce(p_value->'targets', '[]'::jsonb);
  IF jsonb_typeof(v_targets) <> 'array' OR jsonb_array_length(v_targets) > 20 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END IF;
  IF jsonb_array_length(v_targets) > 0 AND NOT public.accounting_can(p_actor, 'link_documents') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  FOR t IN SELECT * FROM jsonb_array_elements(v_targets) LOOP
    IF coalesce(t->>'id', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      RETURN jsonb_build_object('ok', false, 'error', 'invalid_target');
    END IF;
    err := public.accounting_document_target_error(p_actor, t->>'kind', (t->>'id')::uuid, public.accounting_document_date(t->>'month'));
    IF err IS NOT NULL THEN RETURN jsonb_build_object('ok', false, 'error', err); END IF;
  END LOOP;

  -- The same file is one document. An unfinished registration of it is continued, never doubled.
  SELECT * INTO cur FROM public.accounting_documents d WHERE d.sha256 = v_sha AND d.state <> 'rejected';
  IF FOUND THEN
    IF cur.state <> 'awaiting_upload' THEN
      RETURN jsonb_build_object('ok', false, 'error', 'doc_duplicate',
        'documentId', CASE WHEN public.accounting_document_visible(p_actor, cur.id) THEN cur.id END);
    END IF;
    IF cur.replaces_id IS DISTINCT FROM v_replaces THEN RETURN jsonb_build_object('ok', false, 'error', 'conflict'); END IF;
    nid := cur.id;
    resumed := true;
  ELSE
    BEGIN
      INSERT INTO public.accounting_documents (id, doc_type, title, doc_number, issuer, source_id, document_date, period_start, period_end,
        amount, currency, note, original_filename, file_ext, size_bytes, sha256, object_key, replaces_id, replace_reason, replace_moves, client_key, created_by, updated_by)
      VALUES (nid, meta->>'docType', meta->>'title', meta->>'number', meta->>'issuer', (meta->>'sourceId')::uuid,
        (meta->>'documentDate')::date, (meta->>'periodStart')::date, (meta->>'periodEnd')::date,
        (meta->>'amount')::numeric, meta->>'currency', meta->>'note', v_name, v_ext, v_size, v_sha,
        'system/accounting/documents/' || nid::text || '/original.' || v_ext, v_replaces, v_reason, v_moves, p_client_key, p_actor, p_actor);
    EXCEPTION WHEN unique_violation THEN
      RETURN jsonb_build_object('ok', false, 'error', 'doc_duplicate', 'documentId', NULL);
    END;
    INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
    VALUES (p_actor, CASE WHEN v_replaces IS NULL THEN 'accounting.document_registered' ELSE 'accounting.document_replacement_registered' END,
      'accounting_document', nid::text, NULL,
      meta || jsonb_build_object('fileName', v_name, 'ext', v_ext, 'size', v_size, 'sha256', v_sha, 'replaces', v_replaces, 'reason', v_reason, 'moves', v_moves));
    IF v_replaces IS NOT NULL THEN
      INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
      VALUES (p_actor, 'accounting.document_replaced', 'accounting_document', v_replaces::text, NULL, jsonb_build_object('replacedBy', nid, 'reason', v_reason));
    END IF;
  END IF;

  FOR t IN SELECT * FROM jsonb_array_elements(v_targets) LOOP
    t_id := (t->>'id')::uuid;
    t_month := public.accounting_document_date(t->>'month');
    err := public.accounting_document_link_apply(p_actor, nid, t->>'kind', t_id, t_month);
    IF err IS NOT NULL THEN RAISE EXCEPTION 'accounting document link failed: %', err; END IF;
  END LOOP;
  RETURN jsonb_build_object('ok', true, 'id', nid, 'state', 'awaiting_upload', 'resumed', resumed);
END $$;

CREATE OR REPLACE FUNCTION public.accounting_document_update(p_actor uuid, p_id uuid, p_value jsonb, p_reason text, p_expected_version integer) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  m jsonb;
  meta jsonb;
  d public.accounting_documents;
  prev jsonb;
  v_reason text := btrim(coalesce(p_reason, ''));
BEGIN
  IF p_actor IS NULL OR NOT public.accounting_can(p_actor, 'correct_documents') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF length(v_reason) NOT BETWEEN 3 AND 500 THEN RETURN jsonb_build_object('ok', false, 'error', 'reason_required'); END IF;
  m := public.accounting_document_meta(p_value);
  IF (m->>'ok')::boolean IS NOT TRUE THEN RETURN m; END IF;
  meta := m->'meta';
  SELECT * INTO d FROM public.accounting_documents x WHERE x.id = p_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
  IF NOT public.accounting_document_visible(p_actor, p_id) THEN RETURN jsonb_build_object('ok', false, 'error', 'forbidden'); END IF;
  IF d.state = 'rejected' THEN RETURN jsonb_build_object('ok', false, 'error', 'doc_rejected'); END IF;
  IF d.version IS DISTINCT FROM p_expected_version THEN RETURN jsonb_build_object('ok', false, 'error', 'conflict'); END IF;
  IF d.doc_type = meta->>'docType' AND d.title = meta->>'title' AND d.doc_number IS NOT DISTINCT FROM meta->>'number'
     AND d.issuer IS NOT DISTINCT FROM meta->>'issuer' AND d.source_id IS NOT DISTINCT FROM (meta->>'sourceId')::uuid
     AND d.document_date IS NOT DISTINCT FROM (meta->>'documentDate')::date
     AND d.period_start IS NOT DISTINCT FROM (meta->>'periodStart')::date AND d.period_end IS NOT DISTINCT FROM (meta->>'periodEnd')::date
     AND d.amount IS NOT DISTINCT FROM (meta->>'amount')::numeric AND d.currency IS NOT DISTINCT FROM meta->>'currency'
     AND d.note IS NOT DISTINCT FROM meta->>'note' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'nothing_changed');
  END IF;
  prev := jsonb_build_object('docType', d.doc_type, 'title', d.title, 'number', d.doc_number, 'issuer', d.issuer, 'sourceId', d.source_id,
    'documentDate', d.document_date, 'periodStart', d.period_start, 'periodEnd', d.period_end, 'amount', d.amount::text,
    'currency', d.currency, 'note', d.note);
  UPDATE public.accounting_documents
     SET doc_type = meta->>'docType', title = meta->>'title', doc_number = meta->>'number', issuer = meta->>'issuer',
         source_id = (meta->>'sourceId')::uuid, document_date = (meta->>'documentDate')::date,
         period_start = (meta->>'periodStart')::date, period_end = (meta->>'periodEnd')::date,
         amount = (meta->>'amount')::numeric, currency = meta->>'currency', note = meta->>'note',
         version = d.version + 1, updated_at = now(), updated_by = p_actor
   WHERE id = p_id;
  INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
  VALUES (p_actor, 'accounting.document_corrected', 'accounting_document', d.id::text, prev, meta || jsonb_build_object('reason', v_reason));
  RETURN jsonb_build_object('ok', true, 'version', d.version + 1);
END $$;

CREATE OR REPLACE FUNCTION public.accounting_document_link(p_actor uuid, p_doc uuid, p_kind text, p_target uuid, p_month date, p_active boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  d public.accounting_documents;
  err text;
  v_reason text := btrim(coalesce(p_reason, ''));
  n integer;
BEGIN
  IF p_actor IS NULL OR NOT public.accounting_can(p_actor, 'link_documents') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF p_active IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'invalid'); END IF;
  SELECT * INTO d FROM public.accounting_documents x WHERE x.id = p_doc;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
  IF NOT public.accounting_document_visible(p_actor, p_doc) THEN RETURN jsonb_build_object('ok', false, 'error', 'forbidden'); END IF;
  IF d.state = 'rejected' THEN RETURN jsonb_build_object('ok', false, 'error', 'doc_rejected'); END IF;
  IF p_active THEN
    err := public.accounting_document_link_apply(p_actor, p_doc, p_kind, p_target, p_month);
    IF err IS NOT NULL THEN RETURN jsonb_build_object('ok', false, 'error', err); END IF;
    RETURN jsonb_build_object('ok', true);
  END IF;
  IF length(v_reason) NOT BETWEEN 3 AND 500 THEN RETURN jsonb_build_object('ok', false, 'error', 'reason_required'); END IF;
  err := public.accounting_document_target_error(p_actor, p_kind, p_target, p_month);
  IF err IS NOT NULL THEN RETURN jsonb_build_object('ok', false, 'error', err); END IF;
  IF p_kind = 'record' THEN
    UPDATE public.accounting_record_documents SET active = false, ended_at = now(), ended_by = p_actor, end_reason = v_reason
     WHERE record_id = p_target AND document_id = p_doc AND active;
  ELSE
    UPDATE public.accounting_document_targets SET active = false, ended_at = now(), ended_by = p_actor, end_reason = v_reason
     WHERE document_id = p_doc AND target_kind = p_kind AND target_id = p_target AND month IS NOT DISTINCT FROM p_month AND active;
  END IF;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n = 0 THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
  INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
  VALUES (p_actor, 'accounting.document_unlinked', 'accounting_document', p_doc::text,
    jsonb_build_object('kind', p_kind, 'target', p_target, 'month', p_month), jsonb_build_object('reason', v_reason));
  RETURN jsonb_build_object('ok', true);
END $$;

-- ---- The optional size limit ----
CREATE OR REPLACE FUNCTION public.accounting_document_limit_save(p_actor uuid, p_max_mb integer) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  cur integer;
BEGIN
  IF p_actor IS NULL OR NOT public.accounting_can(p_actor, 'manage_settings') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  -- NULL removes the limit.
  IF p_max_mb IS NOT NULL AND p_max_mb NOT BETWEEN 1 AND 5000000 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'doc_invalid_limit');
  END IF;
  SELECT s.document_limit_mb INTO cur FROM public.accounting_settings s WHERE s.id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
  IF cur IS NOT DISTINCT FROM p_max_mb THEN RETURN jsonb_build_object('ok', true); END IF;
  UPDATE public.accounting_settings SET document_limit_mb = p_max_mb, updated_at = now(), updated_by = p_actor WHERE id;
  INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
  VALUES (p_actor, 'accounting.document_limit_changed', 'accounting_settings', 'documents',
    jsonb_build_object('maxMb', cur), jsonb_build_object('maxMb', p_max_mb));
  RETURN jsonb_build_object('ok', true);
END $$;

-- ---- Upload in parts: the session of one document ----
CREATE FUNCTION public.accounting_document_upload_session(p_actor uuid, p_id uuid, p_upload_id text, p_part_size bigint, p_part_count integer) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  d public.accounting_documents;
  had boolean;
BEGIN
  IF p_actor IS NULL OR NOT public.accounting_can(p_actor, 'upload_documents') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF p_upload_id IS NULL OR length(p_upload_id) NOT BETWEEN 1 AND 2000 OR p_part_size IS NULL OR p_part_size < 1
     OR p_part_count IS NULL OR p_part_count NOT BETWEEN 1 AND 10000 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END IF;
  SELECT * INTO d FROM public.accounting_documents x WHERE x.id = p_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
  IF d.state <> 'awaiting_upload' THEN RETURN jsonb_build_object('ok', false, 'error', 'conflict'); END IF;
  had := EXISTS (SELECT 1 FROM public.accounting_document_uploads u WHERE u.document_id = p_id);
  INSERT INTO public.accounting_document_uploads (document_id, upload_id, part_size, part_count, started_by)
  VALUES (p_id, p_upload_id, p_part_size, p_part_count, p_actor)
  ON CONFLICT (document_id) DO UPDATE
    SET upload_id = EXCLUDED.upload_id, part_size = EXCLUDED.part_size, part_count = EXCLUDED.part_count,
        started_by = EXCLUDED.started_by, started_at = now(), restarts = public.accounting_document_uploads.restarts + 1, assembled_at = NULL;
  INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
  VALUES (p_actor, CASE WHEN had THEN 'accounting.document_upload_restarted' ELSE 'accounting.document_upload_started' END,
    'accounting_document', p_id::text, NULL, jsonb_build_object('parts', p_part_count, 'partSize', p_part_size));
  RETURN jsonb_build_object('ok', true);
END $$;

CREATE FUNCTION public.accounting_document_upload_assembled(p_actor uuid, p_id uuid) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  n integer;
BEGIN
  IF p_actor IS NULL OR NOT public.accounting_can(p_actor, 'upload_documents') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  UPDATE public.accounting_document_uploads SET assembled_at = now() WHERE document_id = p_id AND assembled_at IS NULL;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n > 0 THEN
    INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
    VALUES (p_actor, 'accounting.document_upload_assembled', 'accounting_document', p_id::text, NULL, NULL);
  END IF;
  RETURN jsonb_build_object('ok', true);
END $$;

-- ---- Replacement: the chosen links move only when the replacement is stored and has passed the security check ----
CREATE FUNCTION public.accounting_document_replacement_apply(p_doc uuid) RETURNS void
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  d public.accounting_documents;
  m jsonb;
  m_kind text;
  m_id uuid;
  m_month date;
  live boolean;
  err text;
  outcome text;
  done jsonb := '[]'::jsonb;
BEGIN
  SELECT * INTO d FROM public.accounting_documents x WHERE x.id = p_doc FOR UPDATE;
  IF NOT FOUND OR d.replaces_id IS NULL OR d.replace_applied_at IS NOT NULL OR d.state <> 'stored' OR d.scan_state <> 'clean' THEN
    RETURN;
  END IF;
  FOR m IN SELECT * FROM jsonb_array_elements(coalesce(d.replace_moves, '[]'::jsonb)) LOOP
    m_kind := m->>'kind';
    m_id := (m->>'id')::uuid;
    m_month := public.accounting_document_date(m->>'month');
    IF m_kind = 'record' THEN
      PERFORM 1 FROM public.accounting_record_documents l
        WHERE l.record_id = m_id AND l.document_id = d.replaces_id AND l.active FOR UPDATE;
    ELSE
      PERFORM 1 FROM public.accounting_document_targets x
        WHERE x.document_id = d.replaces_id AND x.target_kind = m_kind AND x.target_id = m_id
          AND x.month IS NOT DISTINCT FROM m_month AND x.active FOR UPDATE;
    END IF;
    live := FOUND;
    IF NOT live THEN
      -- The link was ended in the meantime: nothing is moved and nothing is created.
      outcome := 'skipped';
    ELSE
      -- The new link first: a link is never ended without its successor.
      err := public.accounting_document_link_apply(d.created_by, p_doc, m_kind, m_id, m_month);
      IF err IS NOT NULL THEN
        outcome := 'refused';
      ELSE
        IF m_kind = 'record' THEN
          UPDATE public.accounting_record_documents SET active = false, ended_at = now(), ended_by = d.created_by, end_reason = d.replace_reason
           WHERE record_id = m_id AND document_id = d.replaces_id AND active;
        ELSE
          UPDATE public.accounting_document_targets SET active = false, ended_at = now(), ended_by = d.created_by, end_reason = d.replace_reason
           WHERE document_id = d.replaces_id AND target_kind = m_kind AND target_id = m_id AND month IS NOT DISTINCT FROM m_month AND active;
        END IF;
        INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
        VALUES (d.created_by, 'accounting.document_unlinked', 'accounting_document', d.replaces_id::text,
          jsonb_build_object('kind', m_kind, 'target', m_id, 'month', m_month), jsonb_build_object('reason', d.replace_reason, 'movedTo', p_doc));
        outcome := 'moved';
      END IF;
    END IF;
    done := done || jsonb_build_array(jsonb_build_object('kind', m_kind, 'id', m_id, 'month', m_month, 'state', outcome));
  END LOOP;
  UPDATE public.accounting_documents SET replace_moves = done, replace_applied_at = now() WHERE id = p_doc;
  INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
  VALUES (d.created_by, 'accounting.document_replacement_applied', 'accounting_document', p_doc::text, NULL,
    jsonb_build_object('replaces', d.replaces_id, 'moves', done));
END $$;

-- ---- Security check ----
CREATE FUNCTION public.accounting_document_scan_claim(p_actor uuid, p_id uuid, p_token uuid) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  d public.accounting_documents;
BEGIN
  IF p_actor IS NULL OR NOT public.accounting_can(p_actor, 'upload_documents') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF p_token IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'invalid'); END IF;
  SELECT * INTO d FROM public.accounting_documents x WHERE x.id = p_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
  IF d.state <> 'stored' THEN RETURN jsonb_build_object('ok', false, 'error', 'doc_not_stored'); END IF;
  IF d.scan_state = 'scanning' AND d.scan_started_at > now() - interval '15 minutes' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'doc_scan_busy');
  END IF;
  UPDATE public.accounting_documents
     SET scan_state = 'scanning', scan_token = p_token, scan_started_at = now(), scan_attempts = d.scan_attempts + 1
   WHERE id = p_id;
  INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
  VALUES (p_actor, 'accounting.document_scan_started', 'accounting_document', p_id::text,
    jsonb_build_object('security', d.scan_state), jsonb_build_object('security', 'scanning', 'attempt', d.scan_attempts + 1));
  RETURN jsonb_build_object('ok', true);
END $$;

CREATE FUNCTION public.accounting_document_scan_result(p_actor uuid, p_id uuid, p_token uuid, p_state text, p_engine text, p_detail text) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  d public.accounting_documents;
  v_engine text := left(nullif(regexp_replace(coalesce(p_engine, ''), '[^A-Za-z0-9 ._:/-]', '', 'g'), ''), 80);
  v_detail text := left(nullif(regexp_replace(coalesce(p_detail, ''), '[[:cntrl:]]', ' ', 'g'), ''), 300);
BEGIN
  IF p_actor IS NULL OR NOT public.accounting_can(p_actor, 'upload_documents') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF p_state IS NULL OR p_state NOT IN ('clean', 'infected', 'failed', 'unavailable') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END IF;
  SELECT * INTO d FROM public.accounting_documents x WHERE x.id = p_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
  -- Only the run that claimed the scan may report its outcome.
  IF d.scan_state <> 'scanning' OR d.scan_token IS DISTINCT FROM p_token THEN
    RETURN jsonb_build_object('ok', false, 'error', 'conflict');
  END IF;
  -- "No threat detected" needs a named scanner.
  IF p_state = 'clean' AND v_engine IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'invalid'); END IF;
  UPDATE public.accounting_documents
     SET scan_state = p_state, scan_at = now(), scan_engine = v_engine, scan_detail = v_detail, scan_token = NULL
   WHERE id = p_id;
  INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
  VALUES (p_actor, 'accounting.document_scan_' || p_state, 'accounting_document', p_id::text,
    jsonb_build_object('security', 'scanning'), jsonb_build_object('security', p_state, 'engine', v_engine, 'detail', v_detail, 'sha256', d.sha256));
  IF p_state = 'clean' THEN
    PERFORM public.accounting_document_replacement_apply(p_id);
  END IF;
  RETURN jsonb_build_object('ok', true);
END $$;

-- ---- One-time download pass ----
CREATE FUNCTION public.accounting_document_ticket(p_actor uuid, p_id uuid, p_hash text) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  err text;
BEGIN
  IF p_hash IS NULL OR p_hash !~ '^[0-9a-f]{64}$' THEN RETURN jsonb_build_object('ok', false, 'error', 'invalid'); END IF;
  err := public.accounting_document_download_error(p_actor, p_id);
  IF err IS NOT NULL THEN RETURN jsonb_build_object('ok', false, 'error', err); END IF;
  DELETE FROM public.accounting_document_tickets k WHERE k.expires_at < now() - interval '1 day';
  INSERT INTO public.accounting_document_tickets (token_hash, document_id, user_id, expires_at)
  VALUES (p_hash, p_id, p_actor, now() + interval '60 seconds');
  RETURN jsonb_build_object('ok', true);
END $$;

-- Uses a pass once. The rights are read again by accounting_document_file on the same request.
CREATE FUNCTION public.accounting_document_ticket_use(p_hash text) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  k public.accounting_document_tickets;
BEGIN
  IF p_hash IS NULL OR p_hash !~ '^[0-9a-f]{64}$' THEN RETURN jsonb_build_object('ok', false, 'error', 'invalid'); END IF;
  UPDATE public.accounting_document_tickets SET used_at = now()
   WHERE token_hash = p_hash AND used_at IS NULL AND expires_at > now()
  RETURNING * INTO k;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'forbidden'); END IF;
  RETURN jsonb_build_object('ok', true, 'actor', k.user_id, 'id', k.document_id);
END $$;

-- ---- The whole history of one document, in pages ----
CREATE FUNCTION public.accounting_document_history(p_actor uuid, p_id uuid, p_limit integer, p_offset integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  lim integer := least(greatest(coalesce(p_limit, 20), 1), 50);
  off integer := least(greatest(coalesce(p_offset, 0), 0), 10000000);
  v_rows jsonb;
  v_total bigint;
BEGIN
  IF p_actor IS NULL OR NOT public.accounting_document_visible(p_actor, p_id) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  SELECT count(*) INTO v_total FROM public.admin_audit_log a
   WHERE a.entity_type = 'accounting_document' AND a.entity_id = p_id::text;
  SELECT coalesce(jsonb_agg(jsonb_build_object('action', h.action, 'at', h.created_at, 'by', h.email,
      'previous', h.previous_data, 'next', h.new_data) ORDER BY h.created_at DESC, h.id DESC), '[]'::jsonb)
    INTO v_rows
  FROM (
    SELECT a.id, a.action, a.created_at, a.previous_data, a.new_data, u.email
      FROM public.admin_audit_log a LEFT JOIN auth.users u ON u.id = a.actor_user_id
     WHERE a.entity_type = 'accounting_document' AND a.entity_id = p_id::text
     ORDER BY a.created_at DESC, a.id DESC LIMIT lim OFFSET off
  ) h;
  RETURN jsonb_build_object('ok', true, 'rows', v_rows, 'total', v_total, 'limit', lim);
END $$;

REVOKE ALL ON FUNCTION public.accounting_document_security(text, text, timestamptz), public.accounting_document_visible(uuid, uuid),
  public.accounting_document_download_error(uuid, uuid), public.accounting_document_upload_session(uuid, uuid, text, bigint, integer),
  public.accounting_document_upload_assembled(uuid, uuid), public.accounting_document_replacement_apply(uuid),
  public.accounting_document_scan_claim(uuid, uuid, uuid), public.accounting_document_scan_result(uuid, uuid, uuid, text, text, text),
  public.accounting_document_ticket(uuid, uuid, text), public.accounting_document_ticket_use(text),
  public.accounting_document_history(uuid, uuid, integer, integer) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.accounting_document_security(text, text, timestamptz), public.accounting_document_visible(uuid, uuid),
  public.accounting_document_download_error(uuid, uuid), public.accounting_document_upload_session(uuid, uuid, text, bigint, integer),
  public.accounting_document_upload_assembled(uuid, uuid), public.accounting_document_replacement_apply(uuid),
  public.accounting_document_scan_claim(uuid, uuid, uuid), public.accounting_document_scan_result(uuid, uuid, uuid, text, text, text),
  public.accounting_document_ticket(uuid, uuid, text), public.accounting_document_ticket_use(text),
  public.accounting_document_history(uuid, uuid, integer, integer) TO service_role;
