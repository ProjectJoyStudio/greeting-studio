import { RUNWARE_IMAGE_MODELS } from '@/lib/runware/catalog';
export interface CardPhotoSettings { references: boolean; maxPhotos: number; maxFaces: number; withoutPhotos: boolean; adapterLimit?: number; minPhotos?: number }
// Reference compatibility comes from the existing adapter catalogue, not a model's name.
export function cardPhotoSettings(key: string, raw?: Partial<CardPhotoSettings>, adapterLimit = RUNWARE_IMAGE_MODELS[key]?.supportsReferenceImages ? 8 : 0): CardPhotoSettings {
  const compatible = adapterLimit > 0;
  const whole = (v: unknown, fallback: number, max: number) => Number.isInteger(v) ? Math.max(1, Math.min(max, Number(v))) : fallback;
  const maximum=Math.max(1,Math.min(8,adapterLimit || 8));
  return { references: compatible && raw?.references !== false, maxPhotos: whole(raw?.maxPhotos, Math.min(5,maximum), maximum), maxFaces: whole(raw?.maxFaces, 5, 50), withoutPhotos: raw?.withoutPhotos !== false, adapterLimit, minPhotos: 1 };
}
export function acceptsCardPhotos(settings: CardPhotoSettings, count: number, faces: number): boolean {
  if (!Number.isInteger(count) || !Number.isInteger(faces) || count < 0 || faces < 0) return false;
  return count === 0 ? settings.withoutPhotos : settings.references && count >= (settings.minPhotos ?? 1) && count <= settings.maxPhotos && faces >= 1 && faces <= settings.maxFaces;
}
