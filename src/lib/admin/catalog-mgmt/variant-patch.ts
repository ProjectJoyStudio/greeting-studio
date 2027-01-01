import type { CardVariant } from './types';
import type { patchVariantShallow, SlugIdMap } from './repo';
/** Single and bulk shallow saves must persist the same fields. */
export function variantShallowPatch(patch: Partial<CardVariant>, maps: SlugIdMap | null): Parameters<typeof patchVariantShallow>[1] {
  const out: Parameters<typeof patchVariantShallow>[1] = {};
  if (patch.status !== undefined) { out.status = patch.status; out.is_hidden = patch.status === 'hidden'; out.is_archived = patch.status === 'archived'; }
  if (patch.isNew !== undefined) out.is_new = patch.isNew;
  if (patch.isPopular !== undefined) out.is_popular = patch.isPopular;
  if (patch.isRecommended !== undefined) out.is_recommended = patch.isRecommended;
  if (patch.allowSharing !== undefined) out.allow_sharing = patch.allowSharing;
  if (patch.allowDownloading !== undefined) out.allow_downloading = patch.allowDownloading;
  if (patch.displayOrder !== undefined) out.display_order = patch.displayOrder;
  if (patch.internalName !== undefined) out.internal_name = patch.internalName;
  if (patch.internalNotes !== undefined) out.internal_notes = patch.internalNotes ?? null;
  if (patch.publishAt !== undefined) out.publication_date = patch.publishAt ?? null;
  if (patch.backgroundId !== undefined) out.background_id = patch.backgroundId;
  if (patch.primaryOccasion !== undefined) out.primary_occasion_id = maps?.occasion.get(patch.primaryOccasion) ?? null;
  return out;
}
