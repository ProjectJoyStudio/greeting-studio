import type { PhotoCopyKey } from './photos-i18n';
/** Safe, fixed codes only: raw database or storage messages never reach the customer. */
const CODES = ['order_not_open','order_not_found','photo_count_unverified','photo_no_faces','photo_limits','photo_id_used','photo_not_found','photo_not_active','photo_not_owned','photo_unavailable','photo_resources','photo_format','r2_unavailable','photo_upload_failed','photo_reservation_failed','photo_storage_failed','photo_verification_failed','photo_save_failed','photo_processing_timeout'] as const;
export type PhotoErrorCode = (typeof CODES)[number];
/** Where the customer's upload stopped: on the device, while sending, or in the server's final check. */
export type PhotoUploadStage = 'prepare' | 'upload' | 'finish';
export function photoErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'object' && error && 'message' in error) return String((error as { message: unknown }).message);
  return String(error);
}
export function photoErrorCode(error: unknown): PhotoErrorCode | null {
  const message = photoErrorMessage(error);
  return CODES.find(code => message.includes(code)) ?? null;
}
const UPLOAD: readonly (PhotoErrorCode | null)[] = [null,'photo_upload_failed','photo_reservation_failed','photo_id_used'];
const STORAGE: readonly PhotoErrorCode[] = ['r2_unavailable','photo_unavailable','photo_resources','photo_format','photo_not_found','photo_storage_failed'];
const VERIFY: readonly PhotoErrorCode[] = ['photo_verification_failed','photo_not_owned'];
/** Customer message for a failed upload; face-count, no-face and limit messages keep their existing meaning. */
export function photoErrorCopy(stage: PhotoUploadStage, code: PhotoErrorCode | null): PhotoCopyKey {
  if (code === 'photo_processing_timeout') return 'temporaryError';
  if (code === 'photo_count_unverified') return 'unknown';
  if (code === 'photo_no_faces') return 'noFaces';
  if (code === 'photo_limits') return 'limitError';
  if (stage === 'prepare') return 'prepareError';
  if (stage === 'upload' && UPLOAD.includes(code)) return 'uploadError';
  if (code && STORAGE.includes(code)) return 'storageError';
  if (code && VERIFY.includes(code)) return 'verifyError';
  return 'error';
}
