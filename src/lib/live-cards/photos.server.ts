// Server-only: personal photographs of the Live Cards starting picture. Upload,
// face counting and verification are the shared Create Card mechanism
// (src/lib/greeting-card/photos.server.ts) with the "live_card" product.

/**
 * Checks the requested photographs before an attempt package is charged: every
 * file is verified again from storage, and at least one switched-on engine must
 * accept this number of photographs, faces and picture shape. Returns the
 * customer-facing code of the problem, or null when the request can proceed.
 */
export async function livePhotoProblem(userId: string, sessionId: string, photoIds: string[], aspectRatio: string): Promise<string | null> {
  if (!photoIds.length) return null;
  let references: { urls: string[]; faces: number };
  try {
    references = await (await import("@/lib/greeting-card/photos.server")).cardReferences(userId, sessionId, photoIds, "live_card");
  } catch (err) {
    return (await import("@/lib/greeting-card/photo-scope")).photoErrorCode(err);
  }
  try {
    const { engineKeys, photoEngines } = await import("./image-service/service.server");
    const { generatorOrder } = await import("@/lib/admin/generators/runtime.server");
    const order = await generatorOrder("live_cards.start_image", await engineKeys());
    return (await photoEngines(order, references, aspectRatio)).size ? null : "photo_model_unavailable";
  } catch {
    // Compatibility could not be read: nothing is charged for a request that may be refused.
    return "photo_count_unverified";
  }
}
