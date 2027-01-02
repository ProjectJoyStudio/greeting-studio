// Client-safe: the personal photographs named by one Live Cards request.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** At most eight distinct photo ids; anything else is refused instead of being dropped silently. */
export function parsePhotoIds(value: unknown): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > 8) throw new Error("photo_limits");
  const ids = value.map((id) => String(id).toLowerCase());
  if (ids.some((id) => !UUID.test(id)) || new Set(ids).size !== ids.length) throw new Error("photo_limits");
  return ids;
}
