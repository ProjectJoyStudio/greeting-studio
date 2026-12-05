export const MUSIC_PRODUCTS = ["create_card", "live_cards", "memory_book"] as const;
export type MusicProduct = typeof MUSIC_PRODUCTS[number];

/** Round-robin across products; oldest eligible request within each product. */
export function fairMusicBatch<T extends { product: string }>(rows: readonly T[], limit: number, lastProduct: string | null = null): T[] {
  const queues = MUSIC_PRODUCTS.map(product => rows.filter(row => row.product === product));
  const last = MUSIC_PRODUCTS.findIndex(product => product === lastProduct);
  const result: T[] = [];
  for (let round = 0; result.length < limit; round++) {
    let added = false;
    for (let offset = 1; offset <= MUSIC_PRODUCTS.length && result.length < limit; offset++) {
      const queue = queues[(last + offset) % MUSIC_PRODUCTS.length];
      const row = queue?.[round];
      if (row) { result.push(row); added = true; }
    }
    if (!added) break;
  }
  return result;
}