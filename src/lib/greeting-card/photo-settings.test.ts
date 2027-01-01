import { describe, expect, it } from 'vitest';
import { acceptsCardPhotos, cardPhotoSettings } from './photo-settings';
import { RUNWARE_IMAGE_MODELS } from '@/lib/runware/catalog';
const compatible = Object.values(RUNWARE_IMAGE_MODELS).find(m=>m.supportsReferenceImages)!.key;
describe('Create Card photograph rules — Order 72', () => {
  it('accepts one group photograph containing five faces by default', () => {
    expect(acceptsCardPhotos(cardPhotoSettings(compatible),1,5)).toBe(true);
    expect(acceptsCardPhotos(cardPhotoSettings(compatible),1,6)).toBe(false);
  });
  it('allows five photographs, never six, with five total faces', () => {
    expect(acceptsCardPhotos(cardPhotoSettings(compatible),5,5)).toBe(true);
    expect(acceptsCardPhotos(cardPhotoSettings(compatible),6,5)).toBe(false);
  });
  it('does not send references to an unsupported adapter even if requested', () => {
    expect(acceptsCardPhotos(cardPhotoSettings('unsupported',{references:true}),1,1)).toBe(false);
  });
  it('preserves ordinary generation unless explicitly disabled', () => {
    expect(acceptsCardPhotos(cardPhotoSettings('unsupported'),0,0)).toBe(true);
    expect(acceptsCardPhotos(cardPhotoSettings('unsupported',{withoutPhotos:false}),0,0)).toBe(false);
  });
  it('never accepts missing or nonintegral face counts for photographs', () => {
    expect(acceptsCardPhotos(cardPhotoSettings(compatible),1,0)).toBe(false);
    expect(acceptsCardPhotos(cardPhotoSettings(compatible),1,1.5)).toBe(false);
  });
});
