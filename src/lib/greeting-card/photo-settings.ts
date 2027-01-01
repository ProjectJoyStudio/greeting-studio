import { RUNWARE_IMAGE_MODELS } from '@/lib/runware/catalog';
export interface CardPhotoSettings { references: boolean; maxPhotos: number; maxFaces: number; withoutPhotos: boolean }
// Reference compatibility comes from the existing adapter catalogue, not a model's name.
export function cardPhotoSettings(key: string, raw?: Partial<CardPhotoSettings>): CardPhotoSettings {
  const compatible = RUNWARE_IMAGE_MODELS[key]?.supportsReferenceImages === true;
  const whole = (v: unknown, fallback: number, max: number) => Number.isInteger(v) ? Math.max(1, Math.min(max, Number(v))) : fallback;
  return { references: compatible && raw?.references !== false, maxPhotos: whole(raw?.maxPhotos, 5, 8), maxFaces: whole(raw?.maxFaces, 5, 50), withoutPhotos: raw?.withoutPhotos !== false };
}
export function acceptsCardPhotos(settings: CardPhotoSettings, count: number, faces: number): boolean {
  if (!Number.isInteger(count) || !Number.isInteger(faces) || count < 0 || faces < 0) return false;
  return count === 0 ? settings.withoutPhotos : settings.references && count <= settings.maxPhotos && faces >= 1 && faces <= settings.maxFaces;
}
