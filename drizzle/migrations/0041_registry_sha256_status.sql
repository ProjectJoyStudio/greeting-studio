CREATE OR REPLACE VIEW public.storage_file_registry WITH (security_invoker = true) AS
SELECT f.product, f.project_id, f.owner_user_id, f.file_id, f.source_table, f.category, f.stage, f.bucket, f.object_path,
  f.created_at, f.delivered_at, f.delivery_status, f.recycle_deadline, f.deleted_at, f.permanently_deleted,
  CASE WHEN f.bucket = 'r2' THEN 'r2' ELSE 'lovable_cloud' END AS primary_provider,
  CASE WHEN f.bucket = 'r2' THEN coalesce(r2.status, 'unknown')
       WHEN o.id IS NOT NULL THEN 'present_recorded' ELSE 'not_found' END AS primary_status,
  CASE WHEN f.bucket = 'r2' THEN r2.verified_at ELSE NULL END AS primary_verified_at,
  CASE WHEN f.bucket = 'r2' THEN r2.size_bytes ELSE nullif(o.metadata->>'size','')::bigint END AS size_bytes,
  CASE WHEN f.bucket = 'r2' THEN 'b2' ELSE NULL END AS backup_provider,
  CASE WHEN f.bucket <> 'r2' THEN 'not_configured'
       WHEN b2.status IS NULL THEN 'missing'
       WHEN b2.status = 'present' AND b2.verified_at IS NOT NULL AND b2.checksum LIKE 'sha256:%' THEN 'verified'
       WHEN b2.status = 'present' AND b2.verified_at IS NOT NULL THEN 'size_only'
       WHEN b2.status = 'present' THEN 'unknown'
       WHEN b2.status IN ('pending','copying') THEN 'pending'
       ELSE b2.status END AS backup_status,
  b2.verified_at AS backup_verified_at,
  CASE WHEN f.owner_user_id IS NULL THEN 'needs_review'
       WHEN position(f.owner_user_id::text IN coalesce(f.object_path,'')) = 0 THEN 'needs_review'
       ELSE 'consistent' END AS ownership_state,
  CASE WHEN f.permanently_deleted THEN 'permanently_deleted' WHEN f.deleted_at IS NOT NULL THEN 'in_recycle_bin'
       WHEN f.bucket = 'r2' AND r2.status = 'deleted' THEN 'deleted' ELSE 'active' END AS cleanup_state,
  CASE WHEN f.bucket <> 'r2' THEN 'not_applicable'
       WHEN r2.checksum LIKE 'sha256:%' AND b2.checksum LIKE 'sha256:%' AND r2.checksum = b2.checksum THEN 'match'
       WHEN r2.checksum LIKE 'sha256:%' AND b2.checksum LIKE 'sha256:%' THEN 'mismatch'
       ELSE 'not_verified' END AS sha256_state,
  CASE WHEN f.bucket = 'r2' THEN b2.backup_retry_count ELSE NULL END AS backup_retry_count,
  CASE WHEN f.bucket = 'r2' THEN b2.last_error ELSE NULL END AS backup_last_error
FROM public.storage_file_refs f
LEFT JOIN storage.objects o ON f.bucket <> 'r2' AND o.bucket_id = f.bucket AND o.name = f.object_path
LEFT JOIN public.storage_placements r2 ON f.bucket = 'r2' AND r2.object_key = f.object_path AND r2.provider = 'r2'
LEFT JOIN public.storage_placements b2 ON f.bucket = 'r2' AND b2.object_key = f.object_path AND b2.provider = 'b2';
REVOKE ALL ON public.storage_file_registry FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.storage_file_registry TO service_role;