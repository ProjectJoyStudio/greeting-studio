-- Project Joy Accounting, stage 5 (Order 35.4): financial documents.
-- One protected register of financial documents. The file itself lives in the existing two-storage system
-- (working area + independent reserve) under its own private folder system/accounting/documents/; this
-- migration holds the register, the links to financial records and the rules. Nothing here stores, copies
-- or deletes a file, creates a schedule, or changes a financial amount.

-- ---- Permissions: three more individual rights (viewing never includes downloading, linking or correcting) ----
CREATE OR REPLACE FUNCTION public.accounting_perms() RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT ARRAY['view_overview','view_income','view_income_details','view_expenses','view_expense_details','edit_records',
    'correct_records','confirm_reconciliations','view_charity','view_charity_details','view_documents','download_documents',
    'upload_documents','link_documents','correct_documents','export_reports','use_ai_assistant','manage_settings']
$$;

-- ---- Upload size limit, changed in the section; the server never accepts more than 20 MB ----
ALTER TABLE public.accounting_settings
  ADD COLUMN document_max_mb integer NOT NULL DEFAULT 10 CHECK (document_max_mb BETWEEN 1 AND 20);

-- ---- The register ----
CREATE TABLE public.accounting_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- An open key, like source types: a new kind of document needs no redesign.
  doc_type text NOT NULL CHECK (doc_type ~ '^[a-z][a-z0-9_]{1,39}$'),
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  doc_number text CHECK (doc_number IS NULL OR length(doc_number) BETWEEN 1 AND 120),
  issuer text CHECK (issuer IS NULL OR length(issuer) BETWEEN 1 AND 200),
  source_id uuid REFERENCES public.accounting_sources(id),
  document_date date,
  period_start date,
  period_end date,
  amount numeric CHECK (amount IS NULL OR amount >= 0),
  currency text CHECK (currency IS NULL OR currency ~ '^[A-Z]{3}$'),
  note text CHECK (note IS NULL OR length(note) <= 2000),
  -- The facts of the original file. They never change after registration.
  original_filename text NOT NULL CHECK (length(original_filename) BETWEEN 1 AND 255),
  file_ext text NOT NULL CHECK (file_ext IN ('pdf','jpg','png','csv','xlsx','xml')),
  size_bytes bigint NOT NULL CHECK (size_bytes > 0),
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  object_key text NOT NULL UNIQUE CHECK (object_key ~ '^system/accounting/documents/[0-9a-f-]{36}/original\.[a-z]{3,4}$'),
  -- awaiting_upload: registered, the file is not stored yet. stored: the working copy was verified.
  -- rejected: the file was refused; it never became a document.
  state text NOT NULL DEFAULT 'awaiting_upload' CHECK (state IN ('awaiting_upload','stored','rejected')),
  state_reason text,
  stored_at timestamptz,
  -- A replacement is a separate document with its own file; the replaced one stays.
  replaces_id uuid REFERENCES public.accounting_documents(id),
  client_key uuid NOT NULL UNIQUE,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  CHECK ((period_start IS NULL) = (period_end IS NULL) AND (period_start IS NULL OR period_start <= period_end)),
  CHECK ((amount IS NULL) = (currency IS NULL)),
  CHECK (replaces_id IS NULL OR replaces_id <> id)
);
-- The same file is one document; a refused file does not block a later correct upload.
CREATE UNIQUE INDEX accounting_documents_file ON public.accounting_documents (sha256) WHERE state <> 'rejected';
CREATE UNIQUE INDEX accounting_documents_replacement ON public.accounting_documents (replaces_id) WHERE replaces_id IS NOT NULL AND state <> 'rejected';
CREATE INDEX accounting_documents_uploaded ON public.accounting_documents (created_at DESC, id DESC);
CREATE INDEX accounting_documents_date ON public.accounting_documents (document_date);
CREATE INDEX accounting_documents_type ON public.accounting_documents (doc_type);
CREATE INDEX accounting_documents_source ON public.accounting_documents (source_id);

CREATE FUNCTION public.accounting_documents_guard() RETURNS trigger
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
  IF OLD.stored_at IS NOT NULL AND NEW.stored_at IS DISTINCT FROM OLD.stored_at THEN
    RAISE EXCEPTION 'the storage time of an accounting document cannot be changed';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER accounting_documents_guard BEFORE UPDATE OR DELETE ON public.accounting_documents
  FOR EACH ROW EXECUTE FUNCTION public.accounting_documents_guard();
CREATE TRIGGER accounting_documents_no_truncate BEFORE TRUNCATE ON public.accounting_documents
  FOR EACH STATEMENT EXECUTE FUNCTION public.accounting_documents_guard();

-- ---- Links. Records use the table prepared in stage 1; an ended link stays as history. ----
ALTER TABLE public.accounting_record_documents
  ADD COLUMN active boolean NOT NULL DEFAULT true,
  ADD COLUMN ended_at timestamptz,
  ADD COLUMN ended_by uuid,
  ADD COLUMN end_reason text,
  ADD CONSTRAINT accounting_record_documents_document_fk FOREIGN KEY (document_id) REFERENCES public.accounting_documents(id);

-- Provider Finance rows keep their own identifiers: a top-up by its id, a month of an account by the
-- account id and the first day of the month. Nothing of them is copied, and nothing there is changed.
CREATE TABLE public.accounting_document_targets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id uuid NOT NULL REFERENCES public.accounting_documents(id),
  target_kind text NOT NULL CHECK (target_kind IN ('provider_topup', 'provider_month')),
  target_id uuid NOT NULL,
  month date,
  active boolean NOT NULL DEFAULT true,
  ended_at timestamptz,
  ended_by uuid,
  end_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  CHECK ((target_kind = 'provider_month') = (month IS NOT NULL)),
  CHECK (month IS NULL OR extract(day FROM month) = 1)
);
CREATE UNIQUE INDEX accounting_document_targets_topup ON public.accounting_document_targets (document_id, target_id) WHERE target_kind = 'provider_topup';
CREATE UNIQUE INDEX accounting_document_targets_month ON public.accounting_document_targets (document_id, target_id, month) WHERE target_kind = 'provider_month';
CREATE INDEX accounting_document_targets_target ON public.accounting_document_targets (target_kind, target_id, month);

CREATE FUNCTION public.accounting_document_links_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  RAISE EXCEPTION 'document links are never removed; end the link instead';
END $$;
CREATE TRIGGER accounting_record_documents_keep BEFORE DELETE ON public.accounting_record_documents
  FOR EACH ROW EXECUTE FUNCTION public.accounting_document_links_guard();
CREATE TRIGGER accounting_document_targets_keep BEFORE DELETE ON public.accounting_document_targets
  FOR EACH ROW EXECUTE FUNCTION public.accounting_document_links_guard();

ALTER TABLE public.accounting_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.accounting_document_targets ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.accounting_documents, public.accounting_document_targets FROM public, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.accounting_documents, public.accounting_document_targets TO service_role;
GRANT UPDATE ON public.accounting_record_documents TO service_role;

-- ---- Helpers ----
CREATE FUNCTION public.accounting_document_date(p_text text) RETURNS date
LANGUAGE plpgsql IMMUTABLE SET search_path = public AS $$
BEGIN
  IF p_text IS NULL OR p_text !~ '^\d{4}-\d{2}-\d{2}$' THEN RETURN NULL; END IF;
  RETURN p_text::date;
EXCEPTION WHEN others THEN
  RETURN NULL;
END $$;

-- What the storage records say about one document. "protected" only when the working copy and the reserve
-- copy are both recorded present with the checksum of the registered file. This is about the file being
-- unchanged, never about the document being financially or legally correct.
CREATE FUNCTION public.accounting_document_status(p_state text, p_key text, p_sha text) RETURNS text
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT CASE
    WHEN p_state <> 'stored' THEN p_state
    WHEN NOT EXISTS (SELECT 1 FROM public.storage_placements p WHERE p.object_key = p_key AND p.role = 'primary'
                      AND p.status = 'present' AND p.checksum = 'sha256:' || p_sha) THEN 'primary_problem'
    WHEN EXISTS (SELECT 1 FROM public.storage_placements b WHERE b.object_key = p_key AND b.role = 'backup'
                  AND b.status = 'present' AND b.verified_at IS NOT NULL AND b.checksum = 'sha256:' || p_sha) THEN 'protected'
    WHEN EXISTS (SELECT 1 FROM public.storage_placements b WHERE b.object_key = p_key AND b.role = 'backup' AND b.status = 'failed') THEN 'backup_failed'
    ELSE 'backup_pending'
  END
$$;

-- A document never opens a record its reader may not see: each kind of record keeps its own right.
CREATE FUNCTION public.accounting_can_see_record(p_actor uuid, p_record uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.accounting_records r WHERE r.id = p_record AND (
    (r.nature IN ('monetary_income', 'customer_refund', 'payment_settlement', 'payment_fee') AND public.accounting_can(p_actor, 'view_income_details'))
    OR (r.nature IN ('monetary_payment', 'document_confirmed_expense', 'provider_reported_expense', 'estimated_cost', 'provider_topup', 'payment_fee')
        AND public.accounting_can(p_actor, 'view_expense_details'))
    OR (r.nature = 'document_confirmed_expense' AND r.period_start IS NOT NULL AND public.accounting_can(p_actor, 'view_expenses'))
    OR (r.nature = 'charity_bank_transfer' AND public.accounting_can(p_actor, 'view_charity_details'))))
$$;

-- NULL when the caller may use this target; otherwise the reason.
CREATE FUNCTION public.accounting_document_target_error(p_actor uuid, p_kind text, p_id uuid, p_month date) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF p_actor IS NULL OR p_id IS NULL OR p_kind IS NULL THEN RETURN 'invalid_target'; END IF;
  IF p_kind = 'record' THEN
    IF p_month IS NOT NULL THEN RETURN 'invalid_target'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.accounting_records r WHERE r.id = p_id) THEN RETURN 'target_not_found'; END IF;
    IF NOT public.accounting_can_see_record(p_actor, p_id) THEN RETURN 'forbidden'; END IF;
    RETURN NULL;
  ELSIF p_kind = 'provider_topup' THEN
    IF p_month IS NOT NULL THEN RETURN 'invalid_target'; END IF;
    IF NOT public.accounting_can(p_actor, 'view_expense_details') THEN RETURN 'forbidden'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.provider_finance_topups t WHERE t.id = p_id) THEN RETURN 'target_not_found'; END IF;
    RETURN NULL;
  ELSIF p_kind = 'provider_month' THEN
    IF p_month IS NULL OR extract(day FROM p_month) <> 1 OR p_month > current_date THEN RETURN 'invalid_target'; END IF;
    IF NOT public.accounting_can(p_actor, 'view_expenses') THEN RETURN 'forbidden'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.provider_finance_accounts a WHERE a.id = p_id) THEN RETURN 'target_not_found'; END IF;
    RETURN NULL;
  END IF;
  RETURN 'invalid_target';
END $$;

-- What a reader of a document may know about a linked record: its own figures only with the right for that
-- record; otherwise only that a link exists.
CREATE FUNCTION public.accounting_document_target_view(p_actor uuid, p_kind text, p_id uuid, p_month date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  base jsonb := jsonb_build_object('kind', p_kind, 'id', p_id, 'month', p_month);
  v jsonb;
BEGIN
  IF public.accounting_document_target_error(p_actor, p_kind, p_id, p_month) IS NOT NULL THEN
    RETURN jsonb_build_object('kind', p_kind, 'id', NULL, 'month', NULL, 'visible', false);
  END IF;
  IF p_kind = 'record' THEN
    SELECT jsonb_build_object('visible', true, 'nature', r.nature, 'amount', r.amount::text, 'currency', r.currency,
        'occurredAt', r.occurred_at, 'sourceName', s.name, 'reference', r.source_ref, 'periodStart', r.period_start,
        'out', r.is_void OR EXISTS (SELECT 1 FROM public.accounting_records c WHERE c.corrects_id = r.id))
      INTO v
      FROM public.accounting_records r LEFT JOIN public.accounting_sources s ON s.id = r.source_id WHERE r.id = p_id;
  ELSIF p_kind = 'provider_topup' THEN
    SELECT jsonb_build_object('visible', true, 'nature', NULL, 'amount', t.amount::text, 'currency', t.currency,
        'occurredAt', t.occurred_at, 'sourceName', a.provider_name || ' — ' || a.service_name, 'reference', t.transaction_ref,
        'periodStart', NULL, 'out', t.cancelled_at IS NOT NULL)
      INTO v
      FROM public.provider_finance_topups t LEFT JOIN public.provider_finance_accounts a ON a.id = t.account_id WHERE t.id = p_id;
  ELSE
    SELECT jsonb_build_object('visible', true, 'nature', NULL, 'amount', NULL, 'currency', NULL, 'occurredAt', NULL,
        'sourceName', a.provider_name || ' — ' || a.service_name, 'reference', NULL, 'periodStart', p_month, 'out', false)
      INTO v
      FROM public.provider_finance_accounts a WHERE a.id = p_id;
  END IF;
  RETURN base || coalesce(v, jsonb_build_object('visible', false));
END $$;

-- The metadata of a document, checked once for registration and for corrections.
CREATE FUNCTION public.accounting_document_meta(p_value jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path = public AS $$
DECLARE
  v_type text;
  v_title text;
  v_number text;
  v_issuer text;
  v_source text;
  v_date text;
  v_from text;
  v_to text;
  v_amount text;
  v_currency text;
  v_note text;
  d_date date;
  d_from date;
  d_to date;
BEGIN
  IF p_value IS NULL OR jsonb_typeof(p_value) <> 'object' OR length(p_value::text) > 12000 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END IF;
  v_type := p_value->>'docType';
  v_title := btrim(coalesce(p_value->>'title', ''));
  v_number := nullif(btrim(coalesce(p_value->>'number', '')), '');
  v_issuer := nullif(btrim(coalesce(p_value->>'issuer', '')), '');
  v_source := nullif(p_value->>'sourceId', '');
  v_date := nullif(p_value->>'documentDate', '');
  v_from := nullif(p_value->>'periodStart', '');
  v_to := nullif(p_value->>'periodEnd', '');
  v_amount := nullif(btrim(coalesce(p_value->>'amount', '')), '');
  v_currency := nullif(p_value->>'currency', '');
  v_note := nullif(btrim(coalesce(p_value->>'note', '')), '');
  IF v_type IS NULL OR v_type !~ '^[a-z][a-z0-9_]{1,39}$' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'doc_invalid_type');
  END IF;
  IF length(v_title) NOT BETWEEN 1 AND 200 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'doc_invalid_title');
  END IF;
  IF length(coalesce(v_number, '')) > 120 OR length(coalesce(v_issuer, '')) > 200 OR length(coalesce(v_note, '')) > 2000 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END IF;
  IF v_source IS NOT NULL THEN
    IF v_source !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      RETURN jsonb_build_object('ok', false, 'error', 'invalid_source');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.accounting_sources s WHERE s.id = v_source::uuid) THEN
      RETURN jsonb_build_object('ok', false, 'error', 'invalid_source');
    END IF;
  END IF;
  IF v_date IS NOT NULL THEN
    d_date := public.accounting_document_date(v_date);
    IF d_date IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'doc_invalid_date'); END IF;
  END IF;
  IF (v_from IS NULL) <> (v_to IS NULL) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'doc_invalid_period');
  END IF;
  IF v_from IS NOT NULL THEN
    d_from := public.accounting_document_date(v_from);
    d_to := public.accounting_document_date(v_to);
    IF d_from IS NULL OR d_to IS NULL OR d_from > d_to THEN
      RETURN jsonb_build_object('ok', false, 'error', 'doc_invalid_period');
    END IF;
  END IF;
  IF (v_amount IS NULL) <> (v_currency IS NULL) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'doc_invalid_amount');
  END IF;
  IF v_amount IS NOT NULL THEN
    IF v_amount !~ '^\d{1,12}(\.\d{1,4})?$' OR v_currency !~ '^[A-Z]{3}$' THEN
      RETURN jsonb_build_object('ok', false, 'error', 'doc_invalid_amount');
    END IF;
  END IF;
  RETURN jsonb_build_object('ok', true, 'meta', jsonb_build_object('docType', v_type, 'title', v_title, 'number', v_number,
    'issuer', v_issuer, 'sourceId', v_source, 'documentDate', d_date, 'periodStart', d_from, 'periodEnd', d_to,
    'amount', v_amount, 'currency', v_currency, 'note', v_note));
END $$;

-- Attaches one document to one target, or switches an ended link on again. NULL = done.
CREATE FUNCTION public.accounting_document_link_apply(p_actor uuid, p_doc uuid, p_kind text, p_id uuid, p_month date) RETURNS text
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  err text;
  was boolean;
BEGIN
  err := public.accounting_document_target_error(p_actor, p_kind, p_id, p_month);
  IF err IS NOT NULL THEN RETURN err; END IF;
  IF p_kind = 'record' THEN
    SELECT l.active INTO was FROM public.accounting_record_documents l WHERE l.record_id = p_id AND l.document_id = p_doc FOR UPDATE;
    IF NOT FOUND THEN
      BEGIN
        INSERT INTO public.accounting_record_documents (record_id, document_id, created_by) VALUES (p_id, p_doc, p_actor);
      EXCEPTION WHEN unique_violation THEN
        RETURN NULL;
      END;
    ELSIF was THEN
      RETURN NULL;
    ELSE
      UPDATE public.accounting_record_documents
         SET active = true, ended_at = NULL, ended_by = NULL, end_reason = NULL, created_at = now(), created_by = p_actor
       WHERE record_id = p_id AND document_id = p_doc;
    END IF;
  ELSE
    SELECT x.active INTO was FROM public.accounting_document_targets x
     WHERE x.document_id = p_doc AND x.target_kind = p_kind AND x.target_id = p_id AND x.month IS NOT DISTINCT FROM p_month FOR UPDATE;
    IF NOT FOUND THEN
      BEGIN
        INSERT INTO public.accounting_document_targets (document_id, target_kind, target_id, month, created_by)
        VALUES (p_doc, p_kind, p_id, p_month, p_actor);
      EXCEPTION WHEN unique_violation THEN
        RETURN NULL;
      END;
    ELSIF was THEN
      RETURN NULL;
    ELSE
      UPDATE public.accounting_document_targets
         SET active = true, ended_at = NULL, ended_by = NULL, end_reason = NULL, created_at = now(), created_by = p_actor
       WHERE document_id = p_doc AND target_kind = p_kind AND target_id = p_id AND month IS NOT DISTINCT FROM p_month;
    END IF;
  END IF;
  INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
  VALUES (p_actor, 'accounting.document_linked', 'accounting_document', p_doc::text, NULL,
    jsonb_build_object('kind', p_kind, 'target', p_id, 'month', p_month));
  RETURN NULL;
END $$;

-- ---- Registration: the metadata and the facts of the file, before any byte is stored ----
CREATE FUNCTION public.accounting_document_begin(p_actor uuid, p_value jsonb, p_client_key uuid) RETURNS jsonb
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
  IF jsonb_typeof(p_value->'size') IS DISTINCT FROM 'number' OR (p_value->>'size') !~ '^\d{1,12}$' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'doc_invalid_file');
  END IF;
  v_size := (p_value->>'size')::bigint;
  IF v_size < 1 OR v_sha IS NULL OR v_sha !~ '^[0-9a-f]{64}$' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'doc_invalid_file');
  END IF;
  SELECT s.document_max_mb INTO lim FROM public.accounting_settings s WHERE s.id;
  IF v_size > coalesce(lim, 10)::bigint * 1048576 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'doc_too_large', 'maxMb', coalesce(lim, 10));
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
        'documentId', CASE WHEN public.accounting_can(p_actor, 'view_documents') THEN cur.id END);
    END IF;
    nid := cur.id;
    resumed := true;
  ELSE
    BEGIN
      INSERT INTO public.accounting_documents (id, doc_type, title, doc_number, issuer, source_id, document_date, period_start, period_end,
        amount, currency, note, original_filename, file_ext, size_bytes, sha256, object_key, replaces_id, client_key, created_by, updated_by)
      VALUES (nid, meta->>'docType', meta->>'title', meta->>'number', meta->>'issuer', (meta->>'sourceId')::uuid,
        (meta->>'documentDate')::date, (meta->>'periodStart')::date, (meta->>'periodEnd')::date,
        (meta->>'amount')::numeric, meta->>'currency', meta->>'note', v_name, v_ext, v_size, v_sha,
        'system/accounting/documents/' || nid::text || '/original.' || v_ext, v_replaces, p_client_key, p_actor, p_actor);
    EXCEPTION WHEN unique_violation THEN
      RETURN jsonb_build_object('ok', false, 'error', 'doc_duplicate', 'documentId', NULL);
    END;
    INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
    VALUES (p_actor, CASE WHEN v_replaces IS NULL THEN 'accounting.document_registered' ELSE 'accounting.document_replacement_registered' END,
      'accounting_document', nid::text, NULL,
      meta || jsonb_build_object('fileName', v_name, 'ext', v_ext, 'size', v_size, 'sha256', v_sha, 'replaces', v_replaces));
    IF v_replaces IS NOT NULL THEN
      INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
      VALUES (p_actor, 'accounting.document_replaced', 'accounting_document', v_replaces::text, NULL, jsonb_build_object('replacedBy', nid));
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

-- The facts the server needs to store, recover or hand out one file. The storage address never leaves the server.
CREATE FUNCTION public.accounting_document_file(p_actor uuid, p_id uuid, p_purpose text) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  d public.accounting_documents;
  lim integer;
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
    IF d.state <> 'stored' THEN RETURN jsonb_build_object('ok', false, 'error', 'doc_not_stored'); END IF;
    INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
    VALUES (p_actor, 'accounting.document_downloaded', 'accounting_document', d.id::text, NULL,
      jsonb_build_object('fileName', d.original_filename, 'sha256', d.sha256));
  END IF;
  SELECT s.document_max_mb INTO lim FROM public.accounting_settings s WHERE s.id;
  RETURN jsonb_build_object('ok', true, 'key', d.object_key, 'fileName', d.original_filename, 'ext', d.file_ext,
    'size', d.size_bytes, 'sha256', d.sha256, 'state', d.state, 'maxBytes', coalesce(lim, 10)::bigint * 1048576);
END $$;

-- The outcome of storing: "stored" only when the storage records hold the working copy with the registered checksum.
CREATE FUNCTION public.accounting_document_mark(p_actor uuid, p_id uuid, p_state text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  d public.accounting_documents;
BEGIN
  IF p_actor IS NULL OR NOT public.accounting_can(p_actor, 'upload_documents') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF p_state IS NULL OR p_state NOT IN ('stored', 'rejected') OR (p_state = 'rejected' AND coalesce(p_reason, '') !~ '^[a-z_]{1,40}$') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END IF;
  SELECT * INTO d FROM public.accounting_documents x WHERE x.id = p_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
  IF d.state = p_state THEN RETURN jsonb_build_object('ok', true); END IF;
  IF d.state <> 'awaiting_upload' THEN RETURN jsonb_build_object('ok', false, 'error', 'conflict'); END IF;
  IF p_state = 'stored' AND NOT EXISTS (SELECT 1 FROM public.storage_placements p WHERE p.object_key = d.object_key
       AND p.role = 'primary' AND p.status = 'present' AND p.checksum = 'sha256:' || d.sha256) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'doc_not_verified');
  END IF;
  UPDATE public.accounting_documents
     SET state = p_state, state_reason = CASE WHEN p_state = 'rejected' THEN p_reason END,
         stored_at = CASE WHEN p_state = 'stored' THEN now() END, updated_at = now(), updated_by = p_actor
   WHERE id = p_id;
  INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
  VALUES (p_actor, CASE WHEN p_state = 'stored' THEN 'accounting.document_stored' ELSE 'accounting.document_rejected' END,
    'accounting_document', d.id::text, jsonb_build_object('state', d.state),
    jsonb_build_object('state', p_state, 'reason', CASE WHEN p_state = 'rejected' THEN p_reason END, 'sha256', d.sha256, 'size', d.size_bytes));
  RETURN jsonb_build_object('ok', true);
END $$;

CREATE FUNCTION public.accounting_document_recovery_note(p_actor uuid, p_id uuid, p_result jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF p_actor IS NULL OR NOT public.accounting_can(p_actor, 'upload_documents') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF p_result IS NULL OR jsonb_typeof(p_result) <> 'object' OR length(p_result::text) > 2000
     OR NOT EXISTS (SELECT 1 FROM public.accounting_documents d WHERE d.id = p_id) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END IF;
  INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
  VALUES (p_actor, 'accounting.document_storage_recovery', 'accounting_document', p_id::text, NULL, p_result);
  RETURN jsonb_build_object('ok', true);
END $$;

-- ---- Corrections of the metadata: the file never changes; the previous values stay in the action history ----
CREATE FUNCTION public.accounting_document_update(p_actor uuid, p_id uuid, p_value jsonb, p_reason text, p_expected_version integer) RETURNS jsonb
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

-- ---- Attaching and ending a link ----
CREATE FUNCTION public.accounting_document_link(p_actor uuid, p_doc uuid, p_kind text, p_target uuid, p_month date, p_active boolean, p_reason text) RETURNS jsonb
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

-- ---- Reading ----
CREATE FUNCTION public.accounting_document_row(d public.accounting_documents) RETURNS jsonb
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
    'version', d.version)
$$;

-- The register, filtered and paged in the database. Refused files are shown only when asked for.
CREATE FUNCTION public.accounting_documents_list(p_actor uuid, p_filter jsonb, p_limit integer, p_offset integer) RETURNS jsonb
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
  ) x
  WHERE (x.rn > off AND x.rn <= off + lim) OR x.rn = 1;
  SELECT s.document_max_mb INTO v_max FROM public.accounting_settings s WHERE s.id;
  RETURN jsonb_build_object('ok', true, 'rows', v_rows, 'total', v_total, 'limit', lim, 'maxMb', coalesce(v_max, 10));
END $$;

-- One document with its storage state, its links (current and ended) and its history. Opening it is
-- written to the action history, once per person and ten minutes.
CREATE FUNCTION public.accounting_document_get(p_actor uuid, p_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  d public.accounting_documents;
  v_links jsonb;
  v_history jsonb;
  v_storage jsonb;
BEGIN
  IF p_actor IS NULL OR NOT public.accounting_can(p_actor, 'view_documents') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  SELECT * INTO d FROM public.accounting_documents x WHERE x.id = p_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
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

  SELECT coalesce(jsonb_agg(jsonb_build_object('action', h.action, 'at', h.created_at, 'by', h.email,
      'previous', h.previous_data, 'next', h.new_data) ORDER BY h.created_at DESC, h.id DESC), '[]'::jsonb)
    INTO v_history
  FROM (
    SELECT a.id, a.action, a.created_at, a.previous_data, a.new_data, u.email
      FROM public.admin_audit_log a LEFT JOIN auth.users u ON u.id = a.actor_user_id
     WHERE a.entity_type = 'accounting_document' AND a.entity_id = p_id::text
       AND a.action NOT IN ('accounting.document_opened', 'accounting.document_linked', 'accounting.document_unlinked')
     ORDER BY a.created_at DESC, a.id DESC LIMIT 50
  ) h;

  SELECT jsonb_build_object(
      'primary', (SELECT jsonb_build_object('status', p.status, 'verifiedAt', p.verified_at, 'matches', p.checksum = 'sha256:' || d.sha256)
                    FROM public.storage_placements p WHERE p.object_key = d.object_key AND p.role = 'primary' LIMIT 1),
      'backup', (SELECT jsonb_build_object('status', b.status, 'verifiedAt', b.verified_at, 'matches', b.checksum = 'sha256:' || d.sha256)
                   FROM public.storage_placements b WHERE b.object_key = d.object_key AND b.role = 'backup' LIMIT 1))
    INTO v_storage;

  RETURN jsonb_build_object('ok', true, 'document', public.accounting_document_row(d), 'storage', v_storage, 'links', v_links,
    'history', v_history,
    'replaces', (SELECT jsonb_build_object('id', o.id, 'title', o.title) FROM public.accounting_documents o WHERE o.id = d.replaces_id),
    'replacedBy', (SELECT jsonb_build_object('id', n.id, 'title', n.title) FROM public.accounting_documents n
                    WHERE n.replaces_id = d.id AND n.state <> 'rejected' LIMIT 1));
END $$;

-- The supporting documents of the records a page shows, in one request. Targets the caller may not see are
-- left out; names and identifiers are given only with the right to view documents.
CREATE FUNCTION public.accounting_documents_for_targets(p_actor uuid, p_targets jsonb) RETURNS jsonb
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
    SELECT coalesce(jsonb_agg(jsonb_build_object('id', CASE WHEN v_named THEN d.id END, 'title', CASE WHEN v_named THEN d.title END,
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

CREATE FUNCTION public.accounting_document_limit_save(p_actor uuid, p_max_mb integer) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  cur integer;
BEGIN
  IF p_actor IS NULL OR NOT public.accounting_can(p_actor, 'manage_settings') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF p_max_mb IS NULL OR p_max_mb NOT BETWEEN 1 AND 20 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'doc_invalid_limit');
  END IF;
  SELECT s.document_max_mb INTO cur FROM public.accounting_settings s WHERE s.id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
  IF cur = p_max_mb THEN RETURN jsonb_build_object('ok', true); END IF;
  UPDATE public.accounting_settings SET document_max_mb = p_max_mb, updated_at = now(), updated_by = p_actor WHERE id;
  INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
  VALUES (p_actor, 'accounting.document_limit_changed', 'accounting_settings', 'documents',
    jsonb_build_object('maxMb', cur), jsonb_build_object('maxMb', p_max_mb));
  RETURN jsonb_build_object('ok', true);
END $$;

REVOKE ALL ON FUNCTION public.accounting_documents_guard(), public.accounting_document_links_guard(),
  public.accounting_document_date(text), public.accounting_document_status(text, text, text),
  public.accounting_can_see_record(uuid, uuid), public.accounting_document_target_error(uuid, text, uuid, date),
  public.accounting_document_target_view(uuid, text, uuid, date), public.accounting_document_meta(jsonb),
  public.accounting_document_link_apply(uuid, uuid, text, uuid, date), public.accounting_document_begin(uuid, jsonb, uuid),
  public.accounting_document_file(uuid, uuid, text), public.accounting_document_mark(uuid, uuid, text, text),
  public.accounting_document_recovery_note(uuid, uuid, jsonb), public.accounting_document_update(uuid, uuid, jsonb, text, integer),
  public.accounting_document_link(uuid, uuid, text, uuid, date, boolean, text), public.accounting_document_row(public.accounting_documents),
  public.accounting_documents_list(uuid, jsonb, integer, integer), public.accounting_document_get(uuid, uuid),
  public.accounting_documents_for_targets(uuid, jsonb), public.accounting_document_limit_save(uuid, integer) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.accounting_document_date(text), public.accounting_document_status(text, text, text),
  public.accounting_can_see_record(uuid, uuid), public.accounting_document_target_error(uuid, text, uuid, date),
  public.accounting_document_target_view(uuid, text, uuid, date), public.accounting_document_meta(jsonb),
  public.accounting_document_link_apply(uuid, uuid, text, uuid, date), public.accounting_document_begin(uuid, jsonb, uuid),
  public.accounting_document_file(uuid, uuid, text), public.accounting_document_mark(uuid, uuid, text, text),
  public.accounting_document_recovery_note(uuid, uuid, jsonb), public.accounting_document_update(uuid, uuid, jsonb, text, integer),
  public.accounting_document_link(uuid, uuid, text, uuid, date, boolean, text), public.accounting_document_row(public.accounting_documents),
  public.accounting_documents_list(uuid, jsonb, integer, integer), public.accounting_document_get(uuid, uuid),
  public.accounting_documents_for_targets(uuid, jsonb), public.accounting_document_limit_save(uuid, integer) TO service_role;
