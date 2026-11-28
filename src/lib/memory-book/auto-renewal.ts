import type { Database } from '@/integrations/supabase/types';
import { offerAvailable, type StorageOffer } from './storage-offers';
export type AutoRenewal = Database['public']['Tables']['memory_book_auto_renewals']['Row'];
export type RenewalEvent = Database['public']['Tables']['memory_book_renewal_events']['Row'];
export function renewalOfferAvailable(o: StorageOffer) {
  return o.service === 'completed' && o.durationDays === 0 && [6,12].includes(o.durationMonths) && offerAvailable(o);
}
export function renewalPriceAuthorized(current: number | null, maximum: number | null) {
  return current !== null && maximum !== null && Number.isInteger(current) && current > 0 && current <= maximum;
}
export function nextRenewalAt(expiry: string) { return new Date(Date.parse(expiry)-86400000).toISOString(); }
