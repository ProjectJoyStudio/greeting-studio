/** Transport-only retry identity. Accounting and operation state live exclusively in Lovable Cloud. */
export function hasImageRequest(product: string, sessionKey: string): boolean {
  return Boolean(window.sessionStorage.getItem(`image-request:${product}:${sessionKey}`));
}

export function imageRequestId(product: string, sessionKey: string): string {
  const key = `image-request:${product}:${sessionKey}`;
  const prior = window.sessionStorage.getItem(key);
  if (prior) return prior;
  const id = crypto.randomUUID();
  // Fail closed if the retry identity cannot survive refresh in this tab.
  window.sessionStorage.setItem(key, id);
  return id;
}

export function finishImageRequest(product: string, sessionKey: string, errorCode?: string) {
  if (errorCode && ["generation_pending", "generation_queued", "generation_uncertain", "attempt_reservation_failed", "request_conflict"].includes(errorCode)) return;
  window.sessionStorage.removeItem(`image-request:${product}:${sessionKey}`);
}