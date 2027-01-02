import { functionsWith, type CustomGeneratorRecord } from '@/lib/admin/generators/custom';
import type { GeneratorControlSettings } from '@/lib/admin/generators/settings';
import { readCatalogModel } from '@/lib/admin/generators/catalog.server';
import { cardReferenceProfile } from './photo-reference';
import { cardPhotoSettings } from './photo-settings';
/** Refresh photo-only capabilities from existing metadata; no provider calls or activation. */
export async function applyCardPhotoCapabilities(settings: GeneratorControlSettings, custom: CustomGeneratorRecord[], raw: unknown) {
  const stored = raw as Partial<GeneratorControlSettings> | null;
  // Create Card and Live Cards keep separate limits for the same model.
  for(const [functionId,field] of [['greeting_cards.image','cardPhotos'],['live_cards.start_image','livePhotos']] as const) {
    const candidates=functionsWith(custom).find(f=>f.id===functionId)?.candidates ?? [];
    for(const gen of candidates) {
      const entry=settings.generators[gen.key]; if(!entry) continue;
      const profile=gen.provider==='Replicate' ? cardReferenceProfile(await readCatalogModel('Replicate',gen.model)) : null;
      const previous=stored?.generators?.[gen.key]?.[field];
      const photo=profile ? cardPhotoSettings(gen.key,previous,profile.max) : cardPhotoSettings(gen.key,previous);
      if(profile) photo.minPhotos=Math.max(1,profile.min);
      entry[field]=photo;
    }
  }
  return settings;
}