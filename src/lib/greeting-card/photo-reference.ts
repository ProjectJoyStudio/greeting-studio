import type { CatalogModel } from '@/lib/admin/generators/catalog';
export interface CardReferenceProfile {
  version: string;
  field: string;
  many: boolean;
  max: number;
  min: number;
  constants: Record<string,string | number>;
}
/** Only provider-published cached schema, never a guessed model-name capability. */
/** Picture sizes for models that take width and height instead of a named shape. */
const SIZES: Record<string,[number,number]> = {'1:1':[1024,1024],'4:5':[896,1120],'9:16':[768,1344],'16:9':[1344,768],'2:3':[832,1248],'3:2':[1248,832]};
export function cardReferenceProfile(model: CatalogModel | null, aspectRatio = '1:1'): CardReferenceProfile | null {
  const fields=model?.inputFields, version=model?.limits?.version;
  if(!fields || !version || !['uri','uri_list'].includes(model?.outputKind ?? '') || fields['prompt']?.type!=='string') return null;
  const list=['input_images','image_input','reference_images'].find(name=>fields[name]?.type==='array' && fields[name]?.itemFormat==='uri');
  const single=['input_image','reference_image','image'].find(name=>fields[name]?.type==='string' && fields[name]?.format==='uri');
  const field=list ?? single;
  if(!field) return null;
  const max=list ? fields[field]?.maxItems : 1;
  if(!Number.isInteger(max) || !max || max<1) return null;
  const constants: Record<string,string | number>={};
  const size=SIZES[aspectRatio];
  const fits=(name: string, value: number)=>['integer','number'].includes(fields[name]?.type ?? '') && (fields[name]?.min ?? 0)<=value && (fields[name]?.max ?? Infinity)>=value;
  // The requested shape is sent exactly or the model is not used; it is never replaced by another shape.
  if(fields['aspect_ratio']?.enum?.includes(aspectRatio)) constants['aspect_ratio']=aspectRatio;
  else if(size && fields['width'] && fields['height'] && fits('width',size[0]) && fits('height',size[1])) { constants['width']=size[0];constants['height']=size[1]; }
  else return null;
  const format=['output_format','format'].find(name=>fields[name]?.enum?.some(v=>['webp','png','jpg','jpeg'].includes(String(v))));
  if(format) constants[format]=String(fields[format]!.enum!.find(v=>['webp','png','jpg','jpeg'].includes(String(v))));
  const mapped=new Set(['prompt',field,...Object.keys(constants)]);
  if(Object.entries(fields).some(([name,f])=>f.required && f.default===undefined && !mapped.has(name))) return null;
  const min=Math.max(fields[field]?.required ? 1 : 0,fields[field]?.minItems ?? 0);
  if(min>Math.min(8,max)) return null;
  return {version,field,many:Boolean(list),max:Math.min(8,max),min,constants};
}
export function cardReferenceInput(profile: CardReferenceProfile, prompt: string, urls: string[]): Record<string,unknown> {
  if(!urls.length || urls.length>profile.max || urls.length<profile.min || urls.some(u=>!u)) throw new Error('photo_limits');
  return {prompt,...profile.constants,[profile.field]:profile.many ? urls : urls[0]};
}