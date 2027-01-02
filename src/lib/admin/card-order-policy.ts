/** Independent card behavior never depends on another card's delivery or selection. */
export function independentCardStatus(card: { delivered_at: string | null; deleted_at: string | null; permanently_deleted_at: string | null; purge_after: string | null; recovered_at: string | null }, channel: string | null, now: number): 'unavailable' | 'expired' | 'deleted' | 'downloaded' | 'shared' | 'restored' | 'unfinished' {
  if (card.permanently_deleted_at) return 'unavailable';
  if ((card.delivered_at || card.deleted_at) && card.purge_after && Date.parse(card.purge_after)<=now) return 'expired';
  if (card.deleted_at) return 'deleted';
  if (card.delivered_at) return channel === 'share' ? 'shared' : 'downloaded';
  if (card.recovered_at) return 'restored';
  return 'unfinished';
}
export function packageCompletion(remaining: number, pending: number, unfinished: number, generated: number): boolean {
  return generated>0 && remaining===0 && pending===0 && unfinished===0;
}
