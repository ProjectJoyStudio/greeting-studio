// Client-safe: the products that share one personal-photograph mechanism.
export const PHOTO_PRODUCTS = ['create_card','live_card'] as const;
export type PhotoProduct = (typeof PHOTO_PRODUCTS)[number];
/** The customer-facing photo code of a failed validation; anything unexpected reads as "count not verified". */
export function photoErrorCode(error: unknown): 'photo_limits' | 'photo_no_faces' | 'photo_count_unverified' {
  const message = error instanceof Error ? error.message : '';
  return message.includes('photo_limits') ? 'photo_limits' : message.includes('photo_no_faces') ? 'photo_no_faces' : 'photo_count_unverified';
}
