import { describe, expect, it } from 'vitest';
import { cardReferenceInput, cardReferenceProfile } from './photo-reference';
import type { CatalogModel } from '@/lib/admin/generators/catalog';
import { cardPhotoSettings, acceptsCardPhotos } from './photo-settings';
const model: CatalogModel = {provider:'Replicate',model:'fixture/model',name:'Fixture',description:null,capabilities:['image'],capabilitySource:null,pricing:null,origin:'listing',providerStatus:'listed',providerStatusNote:null,firstSeenAt:'2027-01-01',lastSeenAt:'2027-01-01',inputFields:{prompt:{type:'string'},input_images:{type:'array',itemFormat:'uri',maxItems:2},aspect_ratio:{type:'string',enum:['1:1']}},limits:{version:'exact-version'},outputKind:'uri_list'};
describe('Order 72.1 reference safeguards (not provider checks)',()=>{
  it('honours each model reference limit without dropping photos',()=>{
    const profile=cardReferenceProfile(model)!;
    expect(cardReferenceInput(profile,'card',['photo-a','photo-b'])['input_images']).toEqual(['photo-a','photo-b']);
    expect(()=>cardReferenceInput(profile,'card',['a','b','c'])).toThrow('photo_limits');
  });
  it('refuses unknown list limits and incompatible model schemas',()=>{
    expect(cardReferenceProfile({...model,inputFields:{...model.inputFields,input_images:{type:'array',itemFormat:'uri'}}})).toBeNull();
    expect(cardReferenceProfile({...model,inputFields:{prompt:{type:'string'}}})).toBeNull();
  });
  it('clamps administrator photo limits to the model limit',()=>{
    expect(cardPhotoSettings('added',{maxPhotos:5},1).maxPhotos).toBe(1);
    expect(acceptsCardPhotos(cardPhotoSettings('added',{references:true},1),2,2)).toBe(false);
  });
  it('preserves the five total face rule across multiple photographs',()=>{
    const settings=cardPhotoSettings('added',{references:true},8);
    expect(acceptsCardPhotos(settings,2,2+3)).toBe(true);
    expect(acceptsCardPhotos(settings,2,3+3)).toBe(false);
  });
});