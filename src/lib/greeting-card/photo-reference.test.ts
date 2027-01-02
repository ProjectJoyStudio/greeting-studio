import { describe, expect, it } from 'vitest';
import { cardReferenceInput, cardReferenceProfile } from './photo-reference';
import type { CatalogModel } from '@/lib/admin/generators/catalog';
import { cardPhotoSettings, acceptsCardPhotos } from './photo-settings';
import { parsePhotoIds } from '@/lib/live-cards/photo-ids';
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
describe('Order 73 Live Cards photo requests (not provider checks)',()=>{
  const wide: CatalogModel={...model,inputFields:{...model.inputFields,aspect_ratio:{type:'string',enum:['1:1','9:16']}}};
  it('sends the requested picture shape exactly or refuses the model',()=>{
    expect(cardReferenceProfile(wide,'9:16')!.constants['aspect_ratio']).toBe('9:16');
    expect(cardReferenceProfile(wide,'16:9')).toBeNull();
    expect(cardReferenceProfile(model,'4:5')).toBeNull();
  });
  it('keeps the Create Card square default unchanged',()=>{
    expect(cardReferenceProfile(wide)!.constants['aspect_ratio']).toBe('1:1');
  });
  it('refuses malformed or repeated photo ids instead of dropping them',()=>{
    const a='11111111-1111-4111-8111-111111111111', b='22222222-2222-4222-8222-222222222222';
    expect(parsePhotoIds(undefined)).toEqual([]);
    expect(parsePhotoIds([a,b])).toEqual([a,b]);
    expect(()=>parsePhotoIds([a,a])).toThrow('photo_limits');
    expect(()=>parsePhotoIds([a,'not-an-id'])).toThrow('photo_limits');
    expect(()=>parsePhotoIds(Array.from({length:9},(_,i)=>`${i}1111111-1111-4111-8111-111111111111`))).toThrow('photo_limits');
  });
  it('keeps the default of five photographs and five faces in total',()=>{
    const settings=cardPhotoSettings('added',undefined,8);
    expect([settings.maxPhotos,settings.maxFaces]).toEqual([5,5]);
    expect(acceptsCardPhotos(settings,0,0)).toBe(true);
    expect(acceptsCardPhotos(settings,6,5)).toBe(false);
  });
});
