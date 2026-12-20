-- Project Joy Accounting, Order 35.4.2: final document management improvements.
-- Optional antivirus (off by default), resumable integrity verification, cancellation of unfinished
-- uploads, archiving, retention rules, deletion protection and manual permanent deletion by the Super
-- Administrator only. Nothing here stores, copies, scans or deletes a file, creates a schedule, or changes
-- a financial record or amount.

-- ---- Settings: antivirus scanning is off until the Super Administrator switches it on ----
ALTER TABLE public.accounting_settings ADD COLUMN antivirus_enabled boolean NOT NULL DEFAULT false;

-- ---- Documents: archive, the retention fixed for this document, permanent deletion ----
ALTER TABLE public.accounting_documents
  ADD COLUMN archived_at timestamptz,
  ADD COLUMN archived_by uuid,
  ADD COLUMN retention_configured boolean NOT NULL DEFAULT false,
  ADD COLUMN retention_indefinite boolean NOT NULL DEFAULT false,
  ADD COLUMN retention_until date,
  ADD COLUMN retention_basis jsonb,
  ADD COLUMN retention_fixed_at timestamptz,
  ADD COLUMN deletion_state text CHECK (deletion_state IS NULL OR deletion_state IN ('deleting', 'partial', 'deleted')),
  ADD COLUMN deleted_at timestamptz;
CREATE INDEX accounting_documents_archived ON public.accounting_documents (archived_at) WHERE archived_at IS NOT NULL;
CREATE INDEX accounting_documents_deletion ON public.accounting_documents (deletion_state) WHERE deletion_state IS NOT NULL;
-- The same file may be registered again once its earlier document was permanently deleted.
DROP INDEX public.accounting_documents_file;
CREATE UNIQUE INDEX accounting_documents_file ON public.accounting_documents (sha256)
  WHERE state <> 'rejected' AND deletion_state IS DISTINCT FROM 'deleted';

-- ---- Unfinished uploads: completion and cancellation exclude each other ----
ALTER TABLE public.accounting_document_uploads
  ADD COLUMN assembling_at timestamptz,
  ADD COLUMN cancel_state text CHECK (cancel_state IS NULL OR cancel_state IN ('cancelling', 'cancelled')),
  ADD COLUMN cancel_by uuid,
  ADD COLUMN cancel_at timestamptz;

-- ---- Integrity verification in steps: one checkpoint per document, bound to the stored object's identity ----
CREATE TABLE public.accounting_document_checks (
  document_id uuid PRIMARY KEY REFERENCES public.accounting_documents(id),
  purpose text NOT NULL CHECK (purpose IN ('upload', 'recheck')),
  object_etag text NOT NULL CHECK (length(object_etag) BETWEEN 1 AND 300),
  size_bytes bigint NOT NULL CHECK (size_bytes > 0),
  offset_bytes bigint NOT NULL DEFAULT 0 CHECK (offset_bytes >= 0),
  words jsonb,
  lease_token uuid,
  lease_until timestamptz,
  started_by uuid NOT NULL,
  started_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  result text CHECK (result IS NULL OR result IN ('match', 'mismatch')),
  checksum text,
  mismatches integer NOT NULL DEFAULT 0,
  resets integer NOT NULL DEFAULT 0,
  CHECK (offset_bytes <= size_bytes)
);

-- ---- Retention rules per kind of document. No period exists until the owner sets one. ----
CREATE TABLE public.accounting_document_retention (
  doc_type text PRIMARY KEY CHECK (doc_type ~ '^[a-z][a-z0-9_]{1,39}$'),
  active boolean NOT NULL DEFAULT true,
  indefinite boolean NOT NULL,
  period_months integer CHECK (period_months IS NULL OR period_months BETWEEN 1 AND 1200),
  start_basis text NOT NULL CHECK (start_basis IN ('document_date', 'period_end', 'stored_at')),
  from_year_end boolean NOT NULL DEFAULT false,
  version integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  CHECK (indefinite = (period_months IS NULL))
);

-- ---- Protection against deletion, placed and lifted only by the Super Administrator ----
CREATE TABLE public.accounting_document_holds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id uuid NOT NULL REFERENCES public.accounting_documents(id),
  kind text NOT NULL CHECK (kind IN ('tax', 'dispute', 'unpaid', 'reconciliation', 'other')),
  reason text NOT NULL CHECK (length(reason) BETWEEN 3 AND 500),
  placed_by uuid NOT NULL,
  placed_at timestamptz NOT NULL DEFAULT now(),
  released_at timestamptz,
  released_by uuid,
  release_reason text
);
CREATE INDEX accounting_document_holds_document ON public.accounting_document_holds (document_id);
CREATE UNIQUE INDEX accounting_document_holds_active ON public.accounting_document_holds (document_id, kind) WHERE released_at IS NULL;

-- ---- Permanent deletion: one auditable operation per document, the two storages recorded apart ----
CREATE TABLE public.accounting_document_deletions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id uuid NOT NULL UNIQUE REFERENCES public.accounting_documents(id),
  reason text NOT NULL,
  authorized_by uuid NOT NULL,
  authorized_at timestamptz NOT NULL DEFAULT now(),
  last_reason text,
  last_authorized_by uuid,
  last_authorized_at timestamptz,
  attempts integer NOT NULL DEFAULT 1,
  token uuid,
  lease_until timestamptz,
  primary_state text NOT NULL DEFAULT 'pending' CHECK (primary_state IN ('pending', 'verified_absent', 'failed', 'unknown')),
  primary_at timestamptz,
  backup_state text NOT NULL DEFAULT 'pending' CHECK (backup_state IN ('pending', 'verified_absent', 'failed', 'unknown')),
  backup_at timestamptz,
  last_error text,
  snapshot jsonb NOT NULL,
  completed_at timestamptz
);

ALTER TABLE public.accounting_document_checks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.accounting_document_retention ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.accounting_document_holds ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.accounting_document_deletions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.accounting_document_checks, public.accounting_document_retention, public.accounting_document_holds,
  public.accounting_document_deletions FROM public, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.accounting_document_checks, public.accounting_document_retention,
  public.accounting_document_holds, public.accounting_document_deletions TO service_role;

-- ---- Helpers ----
CREATE FUNCTION public.accounting_today() RETURNS date
LANGUAGE plpgsql STABLE SET search_path = public AS $$
DECLARE
  tz text;
BEGIN
  SELECT s.time_zone INTO tz FROM public.accounting_settings s WHERE s.id;
  BEGIN
    RETURN (now() AT TIME ZONE coalesce(tz, 'UTC'))::date;
  EXCEPTION WHEN OTHERS THEN
    RETURN (now() AT TIME ZONE 'UTC')::date;
  END;
END $$;

-- What the rule in force today says for this document. Nothing is assumed: without a rule there is no period.
CREATE FUNCTION public.accounting_document_retention_calc(d public.accounting_documents) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  r public.accounting_document_retention;
  v_start date;
  v_from date;
  v_basis jsonb;
BEGIN
  SELECT * INTO r FROM public.accounting_document_retention x WHERE x.doc_type = d.doc_type AND x.active;
  IF NOT FOUND THEN RETURN jsonb_build_object('configured', false); END IF;
  v_basis := jsonb_build_object('startBasis', r.start_basis, 'fromYearEnd', r.from_year_end, 'months', r.period_months, 'ruleVersion', r.version);
  IF r.indefinite THEN
    RETURN jsonb_build_object('configured', true, 'indefinite', true, 'until', NULL, 'basis', v_basis);
  END IF;
  v_start := CASE r.start_basis
    WHEN 'document_date' THEN d.document_date
    WHEN 'period_end' THEN d.period_end
    ELSE coalesce(d.stored_at, d.created_at)::date END;
  IF v_start IS NULL THEN
    RETURN jsonb_build_object('configured', true, 'indefinite', false, 'until', NULL, 'basis', v_basis || jsonb_build_object('start', NULL));
  END IF;
  v_from := CASE WHEN r.from_year_end THEN make_date(extract(year FROM v_start)::integer, 12, 31) ELSE v_start END;
  RETURN jsonb_build_object('configured', true, 'indefinite', false,
    'until', (v_from + make_interval(months => r.period_months))::date,
    'basis', v_basis || jsonb_build_object('start', v_start));
END $$;

-- The protection in force for this document: the one fixed for it, or today's rule when none was fixed yet.
CREATE FUNCTION public.accounting_document_retention_effective(d public.accounting_documents) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  c jsonb := public.accounting_document_retention_calc(d);
BEGIN
  IF d.retention_configured THEN
    RETURN jsonb_build_object('ruleActive', (c->>'configured')::boolean, 'fixed', true, 'indefinite', d.retention_indefinite,
      'until', d.retention_until, 'basis', d.retention_basis);
  END IF;
  RETURN jsonb_build_object('ruleActive', (c->>'configured')::boolean, 'fixed', false,
    'indefinite', coalesce((c->>'indefinite')::boolean, false), 'until', c->>'until', 'basis', c->'basis');
END $$;

-- Fixes today's rule on one document. A shorter protection replaces a longer one only when p_shorten is given.
-- An unknown starting date is missing information, not a period: filling it in or losing it is always taken over.
CREATE FUNCTION public.accounting_document_retention_apply(p_doc uuid, p_shorten boolean) RETURNS text
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  d public.accounting_documents;
  c jsonb;
  n_indef boolean;
  n_until date;
  weaker boolean;
  outcome text;
BEGIN
  SELECT * INTO d FROM public.accounting_documents x WHERE x.id = p_doc FOR UPDATE;
  IF NOT FOUND OR d.deletion_state = 'deleted' THEN RETURN 'none'; END IF;
  c := public.accounting_document_retention_calc(d);
  IF (c->>'configured')::boolean IS NOT TRUE THEN RETURN 'none'; END IF;
  n_indef := (c->>'indefinite')::boolean;
  n_until := (c->>'until')::date;
  IF NOT d.retention_configured THEN
    outcome := 'set';
  ELSIF d.retention_indefinite = n_indef AND d.retention_until IS NOT DISTINCT FROM n_until THEN
    RETURN 'same';
  ELSE
    weaker := (d.retention_indefinite AND NOT n_indef)
           OR (NOT d.retention_indefinite AND NOT n_indef AND d.retention_until IS NOT NULL AND n_until IS NOT NULL AND n_until < d.retention_until);
    IF weaker AND p_shorten IS NOT TRUE THEN RETURN 'kept'; END IF;
    outcome := CASE WHEN weaker THEN 'shortened' ELSE 'extended' END;
  END IF;
  UPDATE public.accounting_documents
     SET retention_configured = true, retention_indefinite = n_indef, retention_until = n_until,
         retention_basis = c->'basis', retention_fixed_at = now()
   WHERE id = p_doc;
  RETURN outcome;
END $$;

-- NULL when this document may be permanently deleted by hand now; otherwise the reason it may not.
-- The absence of a restriction is never proof that deleting is lawful: that judgement stays with the owner.
CREATE FUNCTION public.accounting_document_deletion_block(d public.accounting_documents) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  e jsonb;
BEGIN
  IF d.deletion_state = 'deleted' THEN RETURN 'deleted'; END IF;
  IF d.state = 'awaiting_upload' THEN RETURN 'not_stored'; END IF;
  IF d.object_key <> 'system/accounting/documents/' || d.id::text || '/original.' || d.file_ext THEN RETURN 'foreign_file'; END IF;
  IF EXISTS (SELECT 1 FROM public.accounting_documents o WHERE o.object_key = d.object_key AND o.id <> d.id) THEN RETURN 'shared_file'; END IF;
  IF EXISTS (SELECT 1 FROM public.accounting_document_holds h WHERE h.document_id = d.id AND h.released_at IS NULL) THEN RETURN 'hold'; END IF;
  e := public.accounting_document_retention_effective(d);
  IF (e->>'ruleActive')::boolean IS NOT TRUE THEN RETURN 'no_rule'; END IF;
  IF (e->>'indefinite')::boolean THEN RETURN 'indefinite'; END IF;
  IF (e->>'until') IS NULL THEN RETURN 'start_unknown'; END IF;
  IF (e->>'until')::date >= public.accounting_today() THEN RETURN 'retention_running'; END IF;
  IF EXISTS (SELECT 1 FROM public.accounting_document_checks c WHERE c.document_id = d.id AND c.lease_until > now()) THEN RETURN 'busy_check'; END IF;
  IF d.scan_state = 'scanning' AND d.scan_started_at > now() - interval '15 minutes' THEN RETURN 'busy_scan'; END IF;
  IF EXISTS (SELECT 1 FROM public.storage_placements p WHERE p.object_key = d.object_key AND p.backup_lease_until > now()) THEN RETURN 'busy_backup'; END IF;
  IF (d.replaces_id IS NOT NULL AND d.replace_applied_at IS NULL AND d.state = 'stored')
     OR EXISTS (SELECT 1 FROM public.accounting_documents n WHERE n.replaces_id = d.id AND n.state = 'awaiting_upload') THEN
    RETURN 'busy_replacement';
  END IF;
  IF EXISTS (SELECT 1 FROM public.accounting_document_uploads u WHERE u.document_id = d.id AND u.cancel_state = 'cancelling') THEN RETURN 'busy_upload'; END IF;
  RETURN NULL;
END $$;

-- ---- The security state a reader is shown ----
-- A threat found once stays a threat. With scanning switched off, a file no scan has passed is "not scanned":
-- never called safe, and not closed merely because no scanner is connected.
CREATE OR REPLACE FUNCTION public.accounting_document_security(p_state text, p_scan text, p_started timestamptz) RETURNS text
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT CASE
    WHEN p_state <> 'stored' THEN 'pending'
    WHEN p_scan IN ('infected', 'clean') THEN p_scan
    WHEN NOT coalesce((SELECT s.antivirus_enabled FROM public.accounting_settings s WHERE s.id), false) THEN 'not_scanned'
    WHEN p_scan = 'scanning' AND (p_started IS NULL OR p_started < now() - interval '15 minutes') THEN 'failed'
    ELSE p_scan
  END
$$;

-- ---- The storage state a reader is shown ----
CREATE OR REPLACE FUNCTION public.accounting_document_status(p_state text, p_key text, p_sha text) RETURNS text
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT CASE
    WHEN x.deletion_state = 'deleted' THEN 'deleted'
    WHEN x.deletion_state IS NOT NULL THEN 'deletion_incomplete'
    WHEN p_state = 'awaiting_upload' THEN CASE
      WHEN EXISTS (SELECT 1 FROM public.accounting_document_checks c WHERE c.document_id = x.id AND c.lease_until > now()) THEN 'verifying'
      WHEN EXISTS (SELECT 1 FROM public.accounting_document_checks c WHERE c.document_id = x.id AND c.completed_at IS NULL AND c.offset_bytes > 0)
        OR EXISTS (SELECT 1 FROM public.accounting_document_uploads u WHERE u.document_id = x.id AND u.assembled_at IS NOT NULL) THEN 'verification_interrupted'
      ELSE 'awaiting_upload' END
    WHEN p_state <> 'stored' THEN p_state
    WHEN NOT EXISTS (SELECT 1 FROM public.storage_placements p WHERE p.object_key = p_key AND p.role = 'primary'
                      AND p.status = 'present' AND p.checksum = 'sha256:' || p_sha) THEN 'primary_problem'
    WHEN EXISTS (SELECT 1 FROM public.storage_placements b WHERE b.object_key = p_key AND b.role = 'backup'
                  AND b.status = 'present' AND b.verified_at IS NOT NULL AND b.checksum = 'sha256:' || p_sha) THEN 'protected'
    WHEN EXISTS (SELECT 1 FROM public.storage_placements b WHERE b.object_key = p_key AND b.role = 'backup' AND b.status = 'failed') THEN 'backup_failed'
    WHEN EXISTS (SELECT 1 FROM public.storage_placements b WHERE b.object_key = p_key AND b.role = 'backup' AND b.status = 'copying'
                  AND (b.backup_lease_until > now() OR b.updated_at > now() - interval '10 minutes')) THEN 'backup_copying'
    WHEN EXISTS (SELECT 1 FROM public.storage_placements b WHERE b.object_key = p_key AND b.role = 'backup' AND b.status = 'copying') THEN 'backup_interrupted'
    ELSE 'backup_pending'
  END
  FROM (SELECT 1) one LEFT JOIN public.accounting_documents x ON x.object_key = p_key
$$;

CREATE OR REPLACE FUNCTION public.accounting_document_download_error(p_actor uuid, p_id uuid) RETURNS text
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
  IF d.deletion_state IS NOT NULL THEN RETURN 'doc_deleted'; END IF;
  IF d.state <> 'stored' THEN RETURN 'doc_not_stored'; END IF;
  v_security := public.accounting_document_security(d.state, d.scan_state, d.scan_started_at);
  -- A file a threat was found in stays closed, whatever the scanning setting is now.
  IF v_security = 'infected' THEN RETURN 'doc_threat'; END IF;
  -- With scanning switched on, only a passed scan opens the file; switched off, an unscanned file is open and named as such.
  IF v_security NOT IN ('clean', 'not_scanned') THEN RETURN 'doc_not_scanned'; END IF;
  RETURN NULL;
END $$;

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
  -- A threat found by a scan is never cleared.
  IF OLD.scan_state = 'infected' AND NEW.scan_state <> 'infected' THEN
    RAISE EXCEPTION 'a detected threat cannot be cleared';
  END IF;
  -- Permanent deletion is final; the record of the document stays.
  IF OLD.deletion_state = 'deleted' AND (NEW.deletion_state IS DISTINCT FROM 'deleted' OR NEW.deleted_at IS DISTINCT FROM OLD.deleted_at) THEN
    RAISE EXCEPTION 'a permanently deleted accounting document cannot be brought back';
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
  || jsonb_build_object('archivedAt', d.archived_at, 'deletionState', d.deletion_state, 'deletedAt', d.deleted_at,
    'holds', (SELECT count(*) FROM public.accounting_document_holds h WHERE h.document_id = d.id AND h.released_at IS NULL),
    'retention', public.accounting_document_retention_effective(d),
    'deletionBlock', public.accounting_document_deletion_block(d),
    'checkBytes', (SELECT c.offset_bytes FROM public.accounting_document_checks c WHERE c.document_id = d.id AND c.completed_at IS NULL),
    'backupBytes', (SELECT nullif(b.backup_diagnostics->>'copiedBytes', '')::bigint FROM public.storage_placements b
                     WHERE b.object_key = d.object_key AND b.role = 'backup' AND b.status = 'copying' LIMIT 1),
    'backupVerifiedBytes', (SELECT nullif(b.backup_diagnostics->>'verifiedBytes', '')::bigint FROM public.storage_placements b
                     WHERE b.object_key = d.object_key AND b.role = 'backup' AND b.status = 'copying' LIMIT 1),
    'uploadOpen', EXISTS (SELECT 1 FROM public.accounting_document_uploads u WHERE u.document_id = d.id AND u.assembled_at IS NULL AND u.cancel_state IS NULL))
$$;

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
  -- Nothing is stored, repaired, copied or read for a document whose permanent deletion has begun.
  IF d.deletion_state IS NOT NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'doc_deleted'); END IF;
  IF p_purpose = 'download' THEN
    err := public.accounting_document_download_error(p_actor, p_id);
    IF err IS NOT NULL THEN RETURN jsonb_build_object('ok', false, 'error', err); END IF;
    INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
    VALUES (p_actor, 'accounting.document_downloaded', 'accounting_document', d.id::text, NULL,
      jsonb_build_object('fileName', d.original_filename, 'sha256', d.sha256,
        'security', public.accounting_document_security(d.state, d.scan_state, d.scan_started_at)));
  END IF;
  SELECT s.document_limit_mb INTO lim FROM public.accounting_settings s WHERE s.id;
  RETURN jsonb_build_object('ok', true, 'key', d.object_key, 'fileName', d.original_filename, 'ext', d.file_ext,
    'size', d.size_bytes, 'sha256', d.sha256, 'state', d.state, 'maxBytes', lim::bigint * 1048576,
    'scan', d.scan_state,
    'uploadCancel', (SELECT u.cancel_state FROM public.accounting_document_uploads u WHERE u.document_id = d.id));
END $$;

CREATE OR REPLACE FUNCTION public.accounting_document_mark(p_actor uuid, p_id uuid, p_state text, p_reason text) RETURNS jsonb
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
  IF EXISTS (SELECT 1 FROM public.accounting_document_uploads u WHERE u.document_id = p_id AND u.cancel_state = 'cancelling') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'doc_upload_cancelled');
  END IF;
  -- "Stored" needs a finished check of the whole file by this server and the working copy recorded with the same checksum.
  -- An interrupted or unfinished check is never a success.
  IF p_state = 'stored' AND (
       NOT EXISTS (SELECT 1 FROM public.accounting_document_checks c WHERE c.document_id = p_id AND c.completed_at IS NOT NULL
                    AND c.result = 'match' AND c.checksum = d.sha256 AND c.size_bytes = d.size_bytes)
    OR NOT EXISTS (SELECT 1 FROM public.storage_placements p WHERE p.object_key = d.object_key
                    AND p.role = 'primary' AND p.status = 'present' AND p.checksum = 'sha256:' || d.sha256)) THEN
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
  IF p_state = 'stored' THEN
    PERFORM public.accounting_document_retention_apply(p_id, false);
    -- With scanning switched off, a stored replacement takes over its chosen links now; switched on, after its scan.
    PERFORM public.accounting_document_replacement_apply(p_id);
  END IF;
  RETURN jsonb_build_object('ok', true);
END $$;

CREATE OR REPLACE FUNCTION public.accounting_document_scan_claim(p_actor uuid, p_id uuid, p_token uuid) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  d public.accounting_documents;
BEGIN
  IF p_actor IS NULL OR NOT public.accounting_can(p_actor, 'upload_documents') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF p_token IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'invalid'); END IF;
  -- Switched off: no scan request is started.
  IF NOT coalesce((SELECT s.antivirus_enabled FROM public.accounting_settings s WHERE s.id), false) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'doc_scan_off');
  END IF;
  SELECT * INTO d FROM public.accounting_documents x WHERE x.id = p_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
  IF d.deletion_state IS NOT NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'doc_deleted'); END IF;
  IF d.state <> 'stored' THEN RETURN jsonb_build_object('ok', false, 'error', 'doc_not_stored'); END IF;
  -- A detected threat is final: the file is not scanned again into another state.
  IF d.scan_state = 'infected' THEN RETURN jsonb_build_object('ok', false, 'error', 'doc_threat'); END IF;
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

-- ---- The antivirus switch: the Super Administrator only ----
CREATE FUNCTION public.accounting_antivirus_save(p_actor uuid, p_enabled boolean) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  cur boolean;
  r record;
  n integer := 0;
BEGIN
  IF p_actor IS NULL OR NOT public.is_super_admin(p_actor) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF p_enabled IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'invalid'); END IF;
  SELECT s.antivirus_enabled INTO cur FROM public.accounting_settings s WHERE s.id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
  IF cur = p_enabled THEN RETURN jsonb_build_object('ok', true); END IF;
  UPDATE public.accounting_settings SET antivirus_enabled = p_enabled, updated_at = now(), updated_by = p_actor WHERE id;
  IF NOT p_enabled THEN
    -- Replacements that waited only for a scan take over the links their author chose and confirmed.
    FOR r IN SELECT d.id FROM public.accounting_documents d
              WHERE d.replaces_id IS NOT NULL AND d.replace_applied_at IS NULL AND d.state = 'stored' AND d.scan_state <> 'infected'
              ORDER BY d.created_at LIMIT 500 LOOP
      PERFORM public.accounting_document_replacement_apply(r.id);
      n := n + 1;
    END LOOP;
  END IF;
  INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
  VALUES (p_actor, 'accounting.antivirus_changed', 'accounting_settings', 'documents',
    jsonb_build_object('enabled', cur), jsonb_build_object('enabled', p_enabled, 'replacementsReleased', n));
  RETURN jsonb_build_object('ok', true);
END $$;

-- ---- Integrity verification in steps ----
CREATE FUNCTION public.accounting_document_check_claim(p_actor uuid, p_id uuid, p_purpose text, p_token uuid, p_etag text, p_size bigint) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  d public.accounting_documents;
  c public.accounting_document_checks;
BEGIN
  IF p_actor IS NULL OR NOT public.accounting_can(p_actor, 'upload_documents') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF p_purpose IS NULL OR p_purpose NOT IN ('upload', 'recheck') OR p_token IS NULL OR p_etag IS NULL
     OR length(p_etag) NOT BETWEEN 1 AND 300 OR p_size IS NULL OR p_size < 1 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END IF;
  SELECT * INTO d FROM public.accounting_documents x WHERE x.id = p_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
  IF d.deletion_state IS NOT NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'doc_deleted'); END IF;
  IF (p_purpose = 'upload' AND d.state <> 'awaiting_upload') OR (p_purpose = 'recheck' AND d.state <> 'stored') OR p_size <> d.size_bytes THEN
    RETURN jsonb_build_object('ok', false, 'error', 'conflict');
  END IF;
  IF EXISTS (SELECT 1 FROM public.accounting_document_uploads u WHERE u.document_id = p_id AND u.cancel_state = 'cancelling') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'doc_upload_cancelled');
  END IF;
  SELECT * INTO c FROM public.accounting_document_checks x WHERE x.document_id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    INSERT INTO public.accounting_document_checks (document_id, purpose, object_etag, size_bytes, lease_token, lease_until, started_by)
    VALUES (p_id, p_purpose, p_etag, p_size, p_token, now() + interval '5 minutes', p_actor);
    INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
    VALUES (p_actor, 'accounting.document_check_started', 'accounting_document', p_id::text, NULL, jsonb_build_object('purpose', p_purpose, 'size', p_size));
    RETURN jsonb_build_object('ok', true, 'offset', 0, 'words', NULL, 'mismatches', 0);
  END IF;
  -- Two workers never advance the same check.
  IF c.lease_until > now() THEN RETURN jsonb_build_object('ok', false, 'error', 'doc_check_busy'); END IF;
  -- A finished check of this very object is not repeated before the document is marked as stored.
  IF p_purpose = 'upload' AND c.purpose = 'upload' AND c.completed_at IS NOT NULL AND c.result = 'match'
     AND c.object_etag = p_etag AND c.size_bytes = p_size THEN
    RETURN jsonb_build_object('ok', true, 'done', true, 'offset', c.size_bytes, 'words', NULL, 'mismatches', c.mismatches);
  END IF;
  IF c.purpose <> p_purpose OR c.object_etag <> p_etag OR c.size_bytes <> p_size OR c.completed_at IS NOT NULL THEN
    -- Progress made on another object, or for another purpose, proves nothing about this one: it starts again.
    IF c.completed_at IS NULL AND c.offset_bytes > 0 AND (c.object_etag <> p_etag OR c.size_bytes <> p_size) THEN
      INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
      VALUES (p_actor, 'accounting.document_check_reset', 'accounting_document', p_id::text,
        jsonb_build_object('bytes', c.offset_bytes), jsonb_build_object('reason', 'object_changed'));
    END IF;
    UPDATE public.accounting_document_checks
       SET purpose = p_purpose, object_etag = p_etag, size_bytes = p_size, offset_bytes = 0, words = NULL, completed_at = NULL,
           result = NULL, checksum = NULL, resets = c.resets + 1, lease_token = p_token, lease_until = now() + interval '5 minutes',
           started_by = p_actor, started_at = now(), updated_at = now()
     WHERE document_id = p_id;
    INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
    VALUES (p_actor, 'accounting.document_check_started', 'accounting_document', p_id::text, NULL, jsonb_build_object('purpose', p_purpose, 'size', p_size));
    RETURN jsonb_build_object('ok', true, 'offset', 0, 'words', NULL, 'mismatches', c.mismatches);
  END IF;
  UPDATE public.accounting_document_checks SET lease_token = p_token, lease_until = now() + interval '5 minutes', updated_at = now()
   WHERE document_id = p_id;
  RETURN jsonb_build_object('ok', true, 'offset', c.offset_bytes, 'words', c.words, 'mismatches', c.mismatches);
END $$;

-- Saves progress. Only the worker holding the lease may, only forwards, and only at a point the calculation can resume from.
CREATE FUNCTION public.accounting_document_check_save(p_id uuid, p_token uuid, p_offset bigint, p_words jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  n integer;
BEGIN
  IF p_token IS NULL OR p_offset IS NULL OR p_offset % 64 <> 0 OR p_words IS NULL OR jsonb_typeof(p_words) <> 'array'
     OR jsonb_array_length(p_words) <> 8 OR length(p_words::text) > 200 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END IF;
  UPDATE public.accounting_document_checks
     SET offset_bytes = p_offset, words = p_words, lease_until = now() + interval '5 minutes', updated_at = now()
   WHERE document_id = p_id AND lease_token = p_token AND lease_until > now() AND completed_at IS NULL
     AND p_offset > offset_bytes AND p_offset <= size_bytes;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n = 0 THEN RETURN jsonb_build_object('ok', false, 'error', 'doc_check_lost'); END IF;
  RETURN jsonb_build_object('ok', true);
END $$;

-- Ends one step without an outcome: the progress stays, the next step continues from it.
CREATE FUNCTION public.accounting_document_check_release(p_id uuid, p_token uuid) RETURNS void
LANGUAGE sql SET search_path = public AS $$
  UPDATE public.accounting_document_checks SET lease_token = NULL, lease_until = NULL, updated_at = now()
   WHERE document_id = p_id AND lease_token = p_token
$$;

-- The outcome of a whole check. A checksum that differs voids the progress; it is never a success.
CREATE FUNCTION public.accounting_document_check_finish(p_actor uuid, p_id uuid, p_token uuid, p_checksum text, p_bytes bigint) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  d public.accounting_documents;
  c public.accounting_document_checks;
BEGIN
  IF p_actor IS NULL OR NOT public.accounting_can(p_actor, 'upload_documents') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF p_checksum IS NULL OR p_checksum !~ '^[0-9a-f]{64}$' THEN RETURN jsonb_build_object('ok', false, 'error', 'invalid'); END IF;
  SELECT * INTO d FROM public.accounting_documents x WHERE x.id = p_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
  SELECT * INTO c FROM public.accounting_document_checks x WHERE x.document_id = p_id FOR UPDATE;
  IF NOT FOUND OR c.lease_token IS DISTINCT FROM p_token OR c.completed_at IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'doc_check_lost');
  END IF;
  IF p_bytes IS DISTINCT FROM c.size_bytes OR c.size_bytes <> d.size_bytes THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END IF;
  IF p_checksum = d.sha256 THEN
    UPDATE public.accounting_document_checks
       SET completed_at = now(), result = 'match', checksum = p_checksum, offset_bytes = size_bytes, words = NULL,
           lease_token = NULL, lease_until = NULL, updated_at = now()
     WHERE document_id = p_id;
    INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
    VALUES (p_actor, 'accounting.document_check_completed', 'accounting_document', p_id::text, NULL,
      jsonb_build_object('purpose', c.purpose, 'sha256', p_checksum, 'size', c.size_bytes, 'restarts', c.resets));
    RETURN jsonb_build_object('ok', true, 'match', true, 'mismatches', c.mismatches);
  END IF;
  UPDATE public.accounting_document_checks
     SET result = 'mismatch', checksum = p_checksum, offset_bytes = 0, words = NULL, mismatches = c.mismatches + 1,
         lease_token = NULL, lease_until = NULL, updated_at = now()
   WHERE document_id = p_id;
  INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
  VALUES (p_actor, 'accounting.document_check_mismatch', 'accounting_document', p_id::text,
    jsonb_build_object('sha256', d.sha256), jsonb_build_object('purpose', c.purpose, 'computed', p_checksum, 'attempt', c.mismatches + 1));
  RETURN jsonb_build_object('ok', true, 'match', false, 'mismatches', c.mismatches + 1);
END $$;

-- ---- Unfinished uploads: completion and cancellation ----
CREATE FUNCTION public.accounting_document_upload_assemble_claim(p_actor uuid, p_id uuid) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  d public.accounting_documents;
  u public.accounting_document_uploads;
BEGIN
  IF p_actor IS NULL OR NOT public.accounting_can(p_actor, 'upload_documents') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  SELECT * INTO d FROM public.accounting_documents x WHERE x.id = p_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
  IF d.state <> 'awaiting_upload' THEN RETURN jsonb_build_object('ok', false, 'error', 'conflict'); END IF;
  SELECT * INTO u FROM public.accounting_document_uploads x WHERE x.document_id = p_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'doc_needs_file'); END IF;
  IF u.cancel_state IS NOT NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'doc_upload_cancelled'); END IF;
  UPDATE public.accounting_document_uploads SET assembling_at = now() WHERE document_id = p_id;
  RETURN jsonb_build_object('ok', true);
END $$;

-- Claims the cancellation of one unfinished upload. It never touches a stored document.
CREATE FUNCTION public.accounting_document_upload_cancel_claim(p_actor uuid, p_id uuid, p_confirmed boolean) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  d public.accounting_documents;
  u public.accounting_document_uploads;
  has boolean;
BEGIN
  IF p_actor IS NULL OR NOT public.accounting_can(p_actor, 'upload_documents') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF p_confirmed IS NOT TRUE THEN RETURN jsonb_build_object('ok', false, 'error', 'confirmation_required'); END IF;
  SELECT * INTO d FROM public.accounting_documents x WHERE x.id = p_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
  -- One's own unfinished upload, or with the right to correct documents.
  IF d.created_by <> p_actor AND NOT public.accounting_can(p_actor, 'correct_documents') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF NOT public.accounting_document_visible(p_actor, p_id) THEN RETURN jsonb_build_object('ok', false, 'error', 'forbidden'); END IF;
  IF d.state <> 'awaiting_upload' THEN RETURN jsonb_build_object('ok', false, 'error', 'doc_upload_completed'); END IF;
  IF EXISTS (SELECT 1 FROM public.accounting_document_checks c WHERE c.document_id = p_id AND c.lease_until > now()) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'doc_check_busy');
  END IF;
  SELECT * INTO u FROM public.accounting_document_uploads x WHERE x.document_id = p_id FOR UPDATE;
  has := FOUND;
  IF has THEN
    IF u.assembled_at IS NOT NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'doc_upload_completed'); END IF;
    IF u.assembling_at > now() - interval '10 minutes' THEN RETURN jsonb_build_object('ok', false, 'error', 'doc_upload_completing'); END IF;
    UPDATE public.accounting_document_uploads SET cancel_state = 'cancelling', cancel_by = p_actor, cancel_at = now() WHERE document_id = p_id;
  END IF;
  INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
  VALUES (p_actor, 'accounting.document_upload_cancel_started', 'accounting_document', p_id::text, NULL, jsonb_build_object('session', has));
  RETURN jsonb_build_object('ok', true, 'key', d.object_key, 'uploadId', CASE WHEN has THEN u.upload_id END);
END $$;

CREATE FUNCTION public.accounting_document_upload_cancel_finish(p_actor uuid, p_id uuid, p_result text) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  d public.accounting_documents;
BEGIN
  IF p_actor IS NULL OR NOT public.accounting_can(p_actor, 'upload_documents') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF p_result IS NULL OR p_result NOT IN ('aborted', 'object_exists', 'failed') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END IF;
  SELECT * INTO d FROM public.accounting_documents x WHERE x.id = p_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
  IF d.state <> 'awaiting_upload' THEN RETURN jsonb_build_object('ok', false, 'error', 'conflict'); END IF;
  IF p_result = 'aborted' THEN
    UPDATE public.accounting_document_uploads SET cancel_state = 'cancelled', cancel_by = p_actor, cancel_at = now() WHERE document_id = p_id;
    UPDATE public.accounting_documents SET state = 'rejected', state_reason = 'upload_cancelled', updated_at = now(), updated_by = p_actor WHERE id = p_id;
    INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
    VALUES (p_actor, 'accounting.document_upload_cancelled', 'accounting_document', p_id::text,
      jsonb_build_object('state', 'awaiting_upload'), jsonb_build_object('state', 'rejected', 'reason', 'upload_cancelled'));
    RETURN jsonb_build_object('ok', true);
  END IF;
  UPDATE public.accounting_document_uploads SET cancel_state = NULL WHERE document_id = p_id AND cancel_state = 'cancelling';
  INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
  VALUES (p_actor, 'accounting.document_upload_cancel_failed', 'accounting_document', p_id::text, NULL, jsonb_build_object('result', p_result));
  RETURN jsonb_build_object('ok', false, 'error', CASE WHEN p_result = 'object_exists' THEN 'doc_upload_completed' ELSE 'doc_cancel_failed' END);
END $$;

-- ---- Archive ----
CREATE FUNCTION public.accounting_document_archive(p_actor uuid, p_id uuid, p_archive boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  d public.accounting_documents;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
BEGIN
  IF p_actor IS NULL OR NOT public.accounting_can(p_actor, 'correct_documents') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF p_archive IS NULL OR length(coalesce(v_reason, '')) > 500 THEN RETURN jsonb_build_object('ok', false, 'error', 'invalid'); END IF;
  SELECT * INTO d FROM public.accounting_documents x WHERE x.id = p_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
  IF NOT public.accounting_document_visible(p_actor, p_id) THEN RETURN jsonb_build_object('ok', false, 'error', 'forbidden'); END IF;
  IF d.deletion_state = 'deleted' THEN RETURN jsonb_build_object('ok', false, 'error', 'doc_deleted'); END IF;
  IF (d.archived_at IS NOT NULL) = p_archive THEN RETURN jsonb_build_object('ok', true); END IF;
  -- Only the place in the list changes: the file, its copies, its links and its history stay as they are.
  UPDATE public.accounting_documents
     SET archived_at = CASE WHEN p_archive THEN now() END, archived_by = CASE WHEN p_archive THEN p_actor END
   WHERE id = p_id;
  INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
  VALUES (p_actor, CASE WHEN p_archive THEN 'accounting.document_archived' ELSE 'accounting.document_unarchived' END,
    'accounting_document', p_id::text, jsonb_build_object('archived', NOT p_archive), jsonb_build_object('archived', p_archive, 'reason', v_reason));
  RETURN jsonb_build_object('ok', true);
END $$;

-- ---- Retention rules: the Super Administrator only ----
CREATE FUNCTION public.accounting_document_retention_save(p_actor uuid, p_doc_type text, p_value jsonb, p_shorten boolean, p_reason text, p_expected_version integer) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  cur public.accounting_document_retention;
  had boolean;
  v_active boolean;
  v_indef boolean;
  v_months integer;
  v_basis text;
  v_year_end boolean;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  prev jsonb;
  nxt jsonb;
  r record;
  o text;
  n_set integer := 0;
  n_ext integer := 0;
  n_kept integer := 0;
  n_short integer := 0;
BEGIN
  IF p_actor IS NULL OR NOT public.is_super_admin(p_actor) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF p_doc_type IS NULL OR p_doc_type !~ '^[a-z][a-z0-9_]{1,39}$' OR p_value IS NULL OR jsonb_typeof(p_value) <> 'object' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END IF;
  IF jsonb_typeof(p_value->'active') IS DISTINCT FROM 'boolean' OR jsonb_typeof(p_value->'indefinite') IS DISTINCT FROM 'boolean'
     OR jsonb_typeof(p_value->'fromYearEnd') IS DISTINCT FROM 'boolean' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END IF;
  v_active := (p_value->>'active')::boolean;
  v_indef := (p_value->>'indefinite')::boolean;
  v_year_end := (p_value->>'fromYearEnd')::boolean;
  v_basis := p_value->>'startBasis';
  IF v_basis IS NULL OR v_basis NOT IN ('document_date', 'period_end', 'stored_at') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END IF;
  IF v_indef THEN
    v_months := NULL;
  ELSE
    IF coalesce(p_value->>'months', '') !~ '^\d{1,4}$' OR (p_value->>'months')::integer NOT BETWEEN 1 AND 1200 THEN
      RETURN jsonb_build_object('ok', false, 'error', 'doc_retention_period');
    END IF;
    v_months := (p_value->>'months')::integer;
  END IF;
  -- Shortening the protection of documents already held is a deliberate act with a stated reason.
  IF p_shorten IS TRUE AND length(coalesce(v_reason, '')) NOT BETWEEN 5 AND 500 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'reason_required');
  END IF;
  SELECT * INTO cur FROM public.accounting_document_retention x WHERE x.doc_type = p_doc_type FOR UPDATE;
  had := FOUND;
  IF had AND cur.version IS DISTINCT FROM p_expected_version THEN RETURN jsonb_build_object('ok', false, 'error', 'conflict'); END IF;
  IF NOT had AND coalesce(p_expected_version, 0) <> 0 THEN RETURN jsonb_build_object('ok', false, 'error', 'conflict'); END IF;
  nxt := jsonb_build_object('active', v_active, 'indefinite', v_indef, 'months', v_months, 'startBasis', v_basis, 'fromYearEnd', v_year_end);
  IF had THEN
    prev := jsonb_build_object('active', cur.active, 'indefinite', cur.indefinite, 'months', cur.period_months,
      'startBasis', cur.start_basis, 'fromYearEnd', cur.from_year_end);
    UPDATE public.accounting_document_retention
       SET active = v_active, indefinite = v_indef, period_months = v_months, start_basis = v_basis, from_year_end = v_year_end,
           version = cur.version + 1, updated_at = now(), updated_by = p_actor
     WHERE doc_type = p_doc_type;
  ELSE
    INSERT INTO public.accounting_document_retention (doc_type, active, indefinite, period_months, start_basis, from_year_end, updated_by)
    VALUES (p_doc_type, v_active, v_indef, v_months, v_basis, v_year_end, p_actor);
  END IF;
  IF v_active THEN
    FOR r IN SELECT d.id FROM public.accounting_documents d WHERE d.doc_type = p_doc_type AND d.deletion_state IS DISTINCT FROM 'deleted' LOOP
      o := public.accounting_document_retention_apply(r.id, p_shorten IS TRUE);
      IF o = 'set' THEN n_set := n_set + 1;
      ELSIF o = 'extended' THEN n_ext := n_ext + 1;
      ELSIF o = 'kept' THEN n_kept := n_kept + 1;
      ELSIF o = 'shortened' THEN n_short := n_short + 1;
      END IF;
    END LOOP;
  END IF;
  INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
  VALUES (p_actor, 'accounting.document_retention_changed', 'accounting_document_retention', p_doc_type, prev,
    nxt || jsonb_build_object('shortenExisting', p_shorten IS TRUE, 'reason', v_reason,
      'documentsSet', n_set, 'documentsExtended', n_ext, 'documentsKeptLonger', n_kept, 'documentsShortened', n_short));
  RETURN jsonb_build_object('ok', true, 'set', n_set, 'extended', n_ext, 'kept', n_kept, 'shortened', n_short);
END $$;

-- ---- Protection against deletion: the Super Administrator only ----
CREATE FUNCTION public.accounting_document_hold_set(p_actor uuid, p_id uuid, p_kind text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  d public.accounting_documents;
  v_reason text := btrim(coalesce(p_reason, ''));
  hid uuid;
BEGIN
  IF p_actor IS NULL OR NOT public.is_super_admin(p_actor) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF p_kind IS NULL OR p_kind NOT IN ('tax', 'dispute', 'unpaid', 'reconciliation', 'other') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END IF;
  IF length(v_reason) NOT BETWEEN 3 AND 500 THEN RETURN jsonb_build_object('ok', false, 'error', 'reason_required'); END IF;
  SELECT * INTO d FROM public.accounting_documents x WHERE x.id = p_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
  IF d.deletion_state IS NOT NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'doc_deleted'); END IF;
  IF EXISTS (SELECT 1 FROM public.accounting_document_holds h WHERE h.document_id = p_id AND h.kind = p_kind AND h.released_at IS NULL) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'doc_hold_exists');
  END IF;
  INSERT INTO public.accounting_document_holds (document_id, kind, reason, placed_by) VALUES (p_id, p_kind, v_reason, p_actor) RETURNING id INTO hid;
  INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
  VALUES (p_actor, 'accounting.document_hold_placed', 'accounting_document', p_id::text, NULL, jsonb_build_object('kind', p_kind, 'reason', v_reason));
  RETURN jsonb_build_object('ok', true, 'id', hid);
END $$;

CREATE FUNCTION public.accounting_document_hold_release(p_actor uuid, p_hold uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  h public.accounting_document_holds;
  v_reason text := btrim(coalesce(p_reason, ''));
BEGIN
  IF p_actor IS NULL OR NOT public.is_super_admin(p_actor) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF length(v_reason) NOT BETWEEN 3 AND 500 THEN RETURN jsonb_build_object('ok', false, 'error', 'reason_required'); END IF;
  SELECT * INTO h FROM public.accounting_document_holds x WHERE x.id = p_hold FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
  IF h.released_at IS NOT NULL THEN RETURN jsonb_build_object('ok', true); END IF;
  UPDATE public.accounting_document_holds SET released_at = now(), released_by = p_actor, release_reason = v_reason WHERE id = p_hold;
  INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
  VALUES (p_actor, 'accounting.document_hold_released', 'accounting_document', h.document_id::text,
    jsonb_build_object('kind', h.kind, 'reason', h.reason), jsonb_build_object('reason', v_reason));
  RETURN jsonb_build_object('ok', true);
END $$;

-- ---- Permanent deletion: by hand, by the Super Administrator, one document at a time ----
CREATE FUNCTION public.accounting_document_delete_claim(p_actor uuid, p_id uuid, p_reason text, p_confirmation text, p_token uuid) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  d public.accounting_documents;
  op public.accounting_document_deletions;
  had boolean;
  blk text;
  v_reason text := btrim(coalesce(p_reason, ''));
  v_links jsonb;
  v_snapshot jsonb;
  oid uuid;
BEGIN
  IF p_actor IS NULL OR NOT public.is_super_admin(p_actor) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF p_token IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'invalid'); END IF;
  -- The exact word, in every language of the site.
  IF p_confirmation IS DISTINCT FROM 'DELETE' THEN RETURN jsonb_build_object('ok', false, 'error', 'confirmation_required'); END IF;
  IF length(v_reason) NOT BETWEEN 5 AND 500 THEN RETURN jsonb_build_object('ok', false, 'error', 'reason_required'); END IF;
  SELECT * INTO d FROM public.accounting_documents x WHERE x.id = p_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
  IF d.deletion_state = 'deleted' THEN RETURN jsonb_build_object('ok', false, 'error', 'doc_deleted'); END IF;
  blk := public.accounting_document_deletion_block(d);
  IF blk IS NOT NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'doc_delete_blocked', 'reason', blk); END IF;
  SELECT * INTO op FROM public.accounting_document_deletions x WHERE x.document_id = p_id FOR UPDATE;
  had := FOUND;
  IF had AND op.lease_until > now() THEN RETURN jsonb_build_object('ok', false, 'error', 'doc_delete_busy'); END IF;
  SELECT coalesce(jsonb_agg(k.j), '[]'::jsonb) INTO v_links FROM (
    SELECT jsonb_build_object('kind', 'record', 'id', l.record_id, 'month', NULL, 'active', l.active) AS j
      FROM public.accounting_record_documents l WHERE l.document_id = p_id
    UNION ALL
    SELECT jsonb_build_object('kind', t.target_kind, 'id', t.target_id, 'month', t.month, 'active', t.active)
      FROM public.accounting_document_targets t WHERE t.document_id = p_id
  ) k;
  IF had THEN
    oid := op.id;
    UPDATE public.accounting_document_deletions
       SET token = p_token, lease_until = now() + interval '15 minutes', attempts = op.attempts + 1,
           last_reason = v_reason, last_authorized_by = p_actor, last_authorized_at = now(), last_error = NULL
     WHERE id = op.id;
  ELSE
    v_snapshot := jsonb_build_object('documentId', d.id, 'title', d.title, 'docType', d.doc_type, 'number', d.doc_number,
      'issuer', d.issuer, 'documentDate', d.document_date, 'fileName', d.original_filename, 'ext', d.file_ext, 'size', d.size_bytes,
      'sha256', d.sha256, 'replacesId', d.replaces_id, 'storedAt', d.stored_at, 'retention', public.accounting_document_retention_effective(d),
      'links', v_links);
    INSERT INTO public.accounting_document_deletions (document_id, reason, authorized_by, token, lease_until, snapshot)
    VALUES (p_id, v_reason, p_actor, p_token, now() + interval '15 minutes', v_snapshot) RETURNING id INTO oid;
  END IF;
  UPDATE public.accounting_documents SET deletion_state = 'deleting' WHERE id = p_id;
  -- A download pass that was made but not used yet opens nothing any more.
  DELETE FROM public.accounting_document_tickets k WHERE k.document_id = p_id AND k.used_at IS NULL;
  INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
  VALUES (p_actor, 'accounting.document_deletion_authorized', 'accounting_document', p_id::text, NULL,
    jsonb_build_object('reason', v_reason, 'attempt', CASE WHEN had THEN op.attempts + 1 ELSE 1 END, 'fileName', d.original_filename,
      'sha256', d.sha256, 'links', v_links));
  RETURN jsonb_build_object('ok', true, 'operation', oid, 'key', d.object_key,
    'primary', CASE WHEN had THEN op.primary_state ELSE 'pending' END, 'backup', CASE WHEN had THEN op.backup_state ELSE 'pending' END);
END $$;

-- Records what the two storages answered. "Deleted" exists only when both were confirmed empty.
CREATE FUNCTION public.accounting_document_delete_finish(p_actor uuid, p_operation uuid, p_token uuid, p_primary text, p_backup text, p_error text, p_touched boolean) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  op public.accounting_document_deletions;
  d public.accounting_documents;
  v_primary text;
  v_backup text;
  v_error text := left(nullif(regexp_replace(coalesce(p_error, ''), '[[:cntrl:]]', ' ', 'g'), ''), 300);
  outcome text;
BEGIN
  IF p_actor IS NULL OR NOT public.is_super_admin(p_actor) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF p_primary IS NULL OR p_primary NOT IN ('pending', 'verified_absent', 'failed', 'unknown')
     OR p_backup IS NULL OR p_backup NOT IN ('pending', 'verified_absent', 'failed', 'unknown') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END IF;
  SELECT * INTO op FROM public.accounting_document_deletions x WHERE x.id = p_operation FOR UPDATE;
  IF NOT FOUND OR op.token IS DISTINCT FROM p_token OR op.completed_at IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'conflict');
  END IF;
  SELECT * INTO d FROM public.accounting_documents x WHERE x.id = op.document_id FOR UPDATE;
  -- A storage once confirmed empty stays recorded as empty.
  v_primary := CASE WHEN op.primary_state = 'verified_absent' THEN 'verified_absent' ELSE p_primary END;
  v_backup := CASE WHEN op.backup_state = 'verified_absent' THEN 'verified_absent' ELSE p_backup END;
  outcome := CASE
    WHEN v_primary = 'verified_absent' AND v_backup = 'verified_absent' THEN 'deleted'
    WHEN p_touched IS TRUE OR op.primary_state <> 'pending' OR op.backup_state <> 'pending'
      OR v_primary = 'verified_absent' OR v_backup = 'verified_absent' THEN 'partial'
    ELSE 'not_started' END;
  IF outcome = 'not_started' THEN
    -- Nothing was touched in either storage: the document stays exactly as it was.
    v_primary := 'pending';
    v_backup := 'pending';
  END IF;
  UPDATE public.accounting_document_deletions
     SET primary_state = v_primary, backup_state = v_backup,
         primary_at = CASE WHEN v_primary = 'verified_absent' THEN coalesce(primary_at, now()) END,
         backup_at = CASE WHEN v_backup = 'verified_absent' THEN coalesce(backup_at, now()) END,
         last_error = v_error, token = NULL, lease_until = NULL,
         completed_at = CASE WHEN outcome = 'deleted' THEN now() END
   WHERE id = op.id;
  IF outcome = 'deleted' THEN
    UPDATE public.accounting_documents SET deletion_state = 'deleted', deleted_at = now() WHERE id = d.id;
    UPDATE public.storage_placements SET status = 'deleted', verified_at = NULL WHERE object_key = d.object_key;
  ELSIF outcome = 'partial' THEN
    UPDATE public.accounting_documents SET deletion_state = 'partial' WHERE id = d.id;
  ELSE
    UPDATE public.accounting_documents SET deletion_state = NULL WHERE id = d.id;
  END IF;
  INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
  VALUES (p_actor, CASE outcome WHEN 'deleted' THEN 'accounting.document_deleted' WHEN 'partial' THEN 'accounting.document_deletion_incomplete'
      ELSE 'accounting.document_deletion_not_started' END,
    'accounting_document', d.id::text, NULL,
    jsonb_build_object('primary', v_primary, 'backup', v_backup, 'error', v_error, 'attempt', op.attempts,
      'reason', coalesce(op.last_reason, op.reason), 'authorizedAt', coalesce(op.last_authorized_at, op.authorized_at)));
  RETURN jsonb_build_object('ok', true, 'result', outcome, 'primary', v_primary, 'backup', v_backup);
END $$;

-- ---- Reading the retention rules ----
CREATE FUNCTION public.accounting_document_retention_list(p_actor uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF p_actor IS NULL OR NOT (public.accounting_can(p_actor, 'manage_settings') OR public.accounting_can(p_actor, 'view_documents')) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  RETURN jsonb_build_object('ok', true,
    'antivirus', coalesce((SELECT s.antivirus_enabled FROM public.accounting_settings s WHERE s.id), false),
    'rules', coalesce((SELECT jsonb_agg(jsonb_build_object('docType', r.doc_type, 'active', r.active, 'indefinite', r.indefinite,
        'months', r.period_months, 'startBasis', r.start_basis, 'fromYearEnd', r.from_year_end, 'version', r.version,
        'updatedAt', r.updated_at,
        'documents', (SELECT count(*) FROM public.accounting_documents d WHERE d.doc_type = r.doc_type AND d.deletion_state IS DISTINCT FROM 'deleted'))
        ORDER BY r.doc_type) FROM public.accounting_document_retention r), '[]'::jsonb),
    'usedTypes', coalesce((SELECT jsonb_agg(DISTINCT d.doc_type) FROM public.accounting_documents d), '[]'::jsonb));
END $$;


-- ---- The existing rules, with the new checks ----
CREATE OR REPLACE FUNCTION public.accounting_documents_list(p_actor uuid, p_filter jsonb, p_limit integer, p_offset integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
  f_view text;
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
  f_view := nullif(f->>'view', '');
  IF f_view IS NOT NULL AND f_view NOT IN ('active', 'archived', 'protected', 'eligible', 'deleting', 'deleted', 'all') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END IF;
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

  -- The ordinary list holds the active documents; the documents of one record are shown whatever their place.
  f_view := coalesce(f_view, CASE WHEN f_kind IS NOT NULL THEN 'all' ELSE 'active' END);

  SELECT coalesce(jsonb_agg(public.accounting_document_row(x.doc) ORDER BY x.rn) FILTER (WHERE x.rn > off AND x.rn <= off + lim), '[]'::jsonb),
         coalesce(max(x.total), 0)
    INTO v_rows, v_total
  FROM (
    SELECT d AS doc, count(*) OVER () AS total, row_number() OVER (ORDER BY d.created_at DESC, d.id DESC) AS rn
      FROM public.accounting_documents d
     WHERE (d.state <> 'rejected' OR f_status = 'rejected' OR f_view IN ('eligible', 'deleting', 'deleted'))
       AND CASE f_view
             WHEN 'active' THEN d.archived_at IS NULL AND d.deletion_state IS NULL
             WHEN 'archived' THEN d.archived_at IS NOT NULL AND d.deletion_state IS DISTINCT FROM 'deleted'
             WHEN 'protected' THEN d.deletion_state IS DISTINCT FROM 'deleted'
               AND EXISTS (SELECT 1 FROM public.accounting_document_holds h WHERE h.document_id = d.id AND h.released_at IS NULL)
             WHEN 'eligible' THEN d.deletion_state IS NULL AND public.accounting_document_deletion_block(d) IS NULL
             WHEN 'deleting' THEN d.deletion_state IN ('deleting', 'partial')
             WHEN 'deleted' THEN d.deletion_state = 'deleted'
             ELSE true END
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
  RETURN jsonb_build_object('ok', true, 'rows', v_rows, 'total', v_total, 'limit', lim, 'maxMb', v_max,
    'antivirus', coalesce((SELECT s.antivirus_enabled FROM public.accounting_settings s WHERE s.id), false));
END $function$;

CREATE OR REPLACE FUNCTION public.accounting_document_get(p_actor uuid, p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
                    WHERE n.replaces_id = d.id AND n.state <> 'rejected' LIMIT 1))
    || jsonb_build_object(
      'antivirus', coalesce((SELECT s.antivirus_enabled FROM public.accounting_settings s WHERE s.id), false),
      'archivedBy', (SELECT u.email FROM auth.users u WHERE u.id = d.archived_by),
      'holds', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', h.id, 'kind', h.kind, 'reason', h.reason, 'placedAt', h.placed_at,
            'placedBy', (SELECT u.email FROM auth.users u WHERE u.id = h.placed_by), 'releasedAt', h.released_at,
            'releasedBy', (SELECT u.email FROM auth.users u WHERE u.id = h.released_by), 'releaseReason', h.release_reason)
            ORDER BY (h.released_at IS NULL) DESC, h.placed_at DESC), '[]'::jsonb)
          FROM (SELECT * FROM public.accounting_document_holds x WHERE x.document_id = p_id ORDER BY (x.released_at IS NULL) DESC, x.placed_at DESC LIMIT 50) h),
      'deletion', (SELECT jsonb_build_object('reason', coalesce(o.last_reason, o.reason), 'firstReason', o.reason,
            'authorizedAt', o.authorized_at, 'authorizedBy', (SELECT u.email FROM auth.users u WHERE u.id = o.authorized_by),
            'lastAuthorizedAt', o.last_authorized_at, 'lastAuthorizedBy', (SELECT u.email FROM auth.users u WHERE u.id = o.last_authorized_by),
            'attempts', o.attempts, 'primary', o.primary_state, 'primaryAt', o.primary_at, 'backup', o.backup_state, 'backupAt', o.backup_at,
            'error', o.last_error, 'completedAt', o.completed_at, 'busy', coalesce(o.lease_until > now(), false))
          FROM public.accounting_document_deletions o WHERE o.document_id = p_id),
      'check', (SELECT jsonb_build_object('purpose', c.purpose, 'bytes', c.offset_bytes, 'size', c.size_bytes, 'busy', coalesce(c.lease_until > now(), false),
            'updatedAt', c.updated_at, 'completedAt', c.completed_at, 'result', c.result, 'mismatches', c.mismatches, 'restarts', c.resets)
          FROM public.accounting_document_checks c WHERE c.document_id = p_id),
      'backupProgress', (SELECT jsonb_build_object('status', b.status, 'stage', b.backup_stage,
            'copiedBytes', nullif(b.backup_diagnostics->>'copiedBytes', '')::bigint,
            'verifiedBytes', nullif(b.backup_diagnostics->>'verifiedBytes', '')::bigint,
            'busy', coalesce(b.backup_lease_until > now(), false), 'attempts', b.backup_retry_count, 'error', b.last_error, 'updatedAt', b.updated_at)
          FROM public.storage_placements b WHERE b.object_key = d.object_key AND b.role = 'backup' LIMIT 1));
END $function$;

CREATE OR REPLACE FUNCTION public.accounting_document_link(p_actor uuid, p_doc uuid, p_kind text, p_target uuid, p_month date, p_active boolean, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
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
  -- No new association is made with a document whose permanent deletion has begun.
  IF p_active AND d.deletion_state IS NOT NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'doc_deleted'); END IF;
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
END $function$;

CREATE OR REPLACE FUNCTION public.accounting_document_update(p_actor uuid, p_id uuid, p_value jsonb, p_reason text, p_expected_version integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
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
  IF d.deletion_state IS NOT NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'doc_deleted'); END IF;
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
  -- A corrected date may lengthen the fixed retention; it never shortens it.
  PERFORM public.accounting_document_retention_apply(p_id, false);
  RETURN jsonb_build_object('ok', true, 'version', d.version + 1);
END $function$;

CREATE OR REPLACE FUNCTION public.accounting_document_begin(p_actor uuid, p_value jsonb, p_client_key uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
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
    IF NOT FOUND OR prior.state <> 'stored' OR prior.deletion_state IS NOT NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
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
  SELECT * INTO cur FROM public.accounting_documents d WHERE d.sha256 = v_sha AND d.state <> 'rejected' AND d.deletion_state IS DISTINCT FROM 'deleted';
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
END $function$;

CREATE OR REPLACE FUNCTION public.accounting_document_replacement_apply(p_doc uuid)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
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
  IF NOT FOUND OR d.replaces_id IS NULL OR d.replace_applied_at IS NOT NULL OR d.state <> 'stored' OR d.deletion_state IS NOT NULL
     -- Scanning switched on: only a passed scan. Switched off: an unscanned file may take over, a file with a detected threat never.
     OR public.accounting_document_security(d.state, d.scan_state, d.scan_started_at) NOT IN ('clean', 'not_scanned') THEN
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
END $function$;

CREATE OR REPLACE FUNCTION public.accounting_document_upload_session(p_actor uuid, p_id uuid, p_upload_id text, p_part_size bigint, p_part_count integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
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
  IF EXISTS (SELECT 1 FROM public.accounting_document_uploads u WHERE u.document_id = p_id AND u.cancel_state IS NOT NULL) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'doc_upload_cancelled');
  END IF;
  had := EXISTS (SELECT 1 FROM public.accounting_document_uploads u WHERE u.document_id = p_id);
  INSERT INTO public.accounting_document_uploads (document_id, upload_id, part_size, part_count, started_by)
  VALUES (p_id, p_upload_id, p_part_size, p_part_count, p_actor)
  ON CONFLICT (document_id) DO UPDATE
    SET upload_id = EXCLUDED.upload_id, part_size = EXCLUDED.part_size, part_count = EXCLUDED.part_count,
        started_by = EXCLUDED.started_by, started_at = now(), restarts = public.accounting_document_uploads.restarts + 1, assembled_at = NULL, assembling_at = NULL;
  INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
  VALUES (p_actor, CASE WHEN had THEN 'accounting.document_upload_restarted' ELSE 'accounting.document_upload_started' END,
    'accounting_document', p_id::text, NULL, jsonb_build_object('parts', p_part_count, 'partSize', p_part_size));
  RETURN jsonb_build_object('ok', true);
END $function$;

REVOKE ALL ON FUNCTION public.accounting_today(), public.accounting_document_retention_calc(public.accounting_documents),
  public.accounting_document_retention_effective(public.accounting_documents), public.accounting_document_retention_apply(uuid, boolean),
  public.accounting_document_deletion_block(public.accounting_documents), public.accounting_antivirus_save(uuid, boolean),
  public.accounting_document_check_claim(uuid, uuid, text, uuid, text, bigint), public.accounting_document_check_save(uuid, uuid, bigint, jsonb),
  public.accounting_document_check_release(uuid, uuid), public.accounting_document_check_finish(uuid, uuid, uuid, text, bigint),
  public.accounting_document_upload_assemble_claim(uuid, uuid), public.accounting_document_upload_cancel_claim(uuid, uuid, boolean),
  public.accounting_document_upload_cancel_finish(uuid, uuid, text), public.accounting_document_archive(uuid, uuid, boolean, text),
  public.accounting_document_retention_save(uuid, text, jsonb, boolean, text, integer), public.accounting_document_hold_set(uuid, uuid, text, text),
  public.accounting_document_hold_release(uuid, uuid, text), public.accounting_document_delete_claim(uuid, uuid, text, text, uuid),
  public.accounting_document_delete_finish(uuid, uuid, uuid, text, text, text, boolean), public.accounting_document_retention_list(uuid) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.accounting_today(), public.accounting_document_retention_calc(public.accounting_documents),
  public.accounting_document_retention_effective(public.accounting_documents), public.accounting_document_retention_apply(uuid, boolean),
  public.accounting_document_deletion_block(public.accounting_documents), public.accounting_antivirus_save(uuid, boolean),
  public.accounting_document_check_claim(uuid, uuid, text, uuid, text, bigint), public.accounting_document_check_save(uuid, uuid, bigint, jsonb),
  public.accounting_document_check_release(uuid, uuid), public.accounting_document_check_finish(uuid, uuid, uuid, text, bigint),
  public.accounting_document_upload_assemble_claim(uuid, uuid), public.accounting_document_upload_cancel_claim(uuid, uuid, boolean),
  public.accounting_document_upload_cancel_finish(uuid, uuid, text), public.accounting_document_archive(uuid, uuid, boolean, text),
  public.accounting_document_retention_save(uuid, text, jsonb, boolean, text, integer), public.accounting_document_hold_set(uuid, uuid, text, text),
  public.accounting_document_hold_release(uuid, uuid, text), public.accounting_document_delete_claim(uuid, uuid, text, text, uuid),
  public.accounting_document_delete_finish(uuid, uuid, uuid, text, text, text, boolean), public.accounting_document_retention_list(uuid) TO service_role;
