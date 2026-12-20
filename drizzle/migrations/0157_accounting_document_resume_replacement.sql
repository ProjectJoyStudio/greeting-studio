-- Order 35.4.1: the file of an unfinished replacement can be sent again without repeating the replacement decision.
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
    -- Sending the file of an unfinished registration again needs no second replacement decision; a different one is refused.
    IF v_replaces IS NOT NULL AND cur.replaces_id IS DISTINCT FROM v_replaces THEN RETURN jsonb_build_object('ok', false, 'error', 'conflict'); END IF;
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
