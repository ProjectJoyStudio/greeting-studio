// Local bounded detector adapted from Nenad Markus's MIT-licensed pico.js.
// Source: https://github.com/nenadmarkus/picojs (pico.js and readme.md).
// MIT cascade: pico/6ed0feb156a66965b0383fa0e1f5cf2573239567/core/facefinder_2013.
// Copyright (c) 2013 Nenad Markus. License: /licenses/create-card-face-detector.txt.
import modelAsset from '@/assets/create-card-facefinder-mit.bin.asset.json';
export const FACE_MODEL_URL = modelAsset.url;
export type Classifier = (row: number, col: number, size: number, pixels: Uint8Array, stride: number) => number;
export async function loadFaceClassifier(url: string): Promise<Classifier> {
  const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error('photo_count_unverified');
  const buffer = await response.arrayBuffer();
  const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', buffer)), b => b.toString(16).padStart(2,'0')).join('');
  if (digest !== 'c6c95d512eefccffcea6e709eb526b3825745c1baa7d98309e117d778d9fd19e') throw new Error('photo_count_unverified');
  const view = new DataView(buffer); const bytes = new Int8Array(buffer);
  const depth = view.getInt32(8,true), trees = view.getInt32(12,true), leaves = 2 ** depth;
  const leafScale=view.getInt32(16,true);
  if (view.getInt32(0,true)!==6 || depth!==6 || trees < 1 || trees > 4096 || leafScale<=0 || buffer.byteLength!==24+trees*448) throw new Error('photo_count_unverified');
  const codes = new Int8Array(trees * leaves * 4), predictions = new Int16Array(trees * leaves), thresholds = new Int32Array(trees), tau=new Int8Array(trees*leaves);
  let offset = 24;
  for (let tree=0; tree<trees; tree++) {
    codes.set(bytes.subarray(offset,offset+4*leaves-4),tree*4*leaves+4); offset += 4*leaves-4;
    tau.set(bytes.subarray(offset,offset+leaves),tree*leaves);offset+=leaves;
    for(let leaf=0;leaf<leaves;leaf++) { predictions[tree*leaves+leaf]=view.getInt16(offset,true);offset+=2; }
    thresholds[tree]=view.getInt32(offset,true);offset+=4;
  }
  return (row,col,size,pixels,stride) => {
    let score=0;
    for(let tree=0;tree<trees;tree++) {
      let node=1; const root=tree*4*leaves;
      for(let level=0;level<depth;level++) {
        const code=root+4*node;
        const a=((256*row+codes[code]!*size)>>8)*stride+((256*col+codes[code+1]!*size)>>8);
        const b=((256*row+codes[code+2]!*size)>>8)*stride+((256*col+codes[code+3]!*size)>>8);
        node=2*node+Number(pixels[a]!-pixels[b]!<=tau[tree*leaves+node]!);
      }
      score+=predictions[tree*leaves+node-leaves]!;
      if(score<=thresholds[tree]!) return -1;
    }
    return (score-thresholds[trees-1]!)/leafScale;
  };
}
type Detection = [number,number,number,number];
/** Bounded to a 640px grid; same algorithm on browser pixels and server JPEG pixels. */
export function countLocalFaces(rgba: ArrayLike<number>, width: number, height: number, classify: Classifier): number {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width<1 || height<1 || width>1024 || height>1024 || rgba.length!==width*height*4) throw new Error('photo_resources');
  const scale=Math.min(1,640/Math.max(width,height)), w=Math.max(1,Math.round(width*scale)), h=Math.max(1,Math.round(height*scale));
  const gray=new Uint8Array(w*h);
  for(let y=0;y<h;y++) for(let x=0;x<w;x++) {
    const i=4*(Math.min(height-1,Math.floor(y/scale))*width+Math.min(width-1,Math.floor(x/scale)));
    gray[y*w+x]=(2*rgba[i]!+7*rgba[i+1]!+rgba[i+2]!)/10;
  }
  const detections: Detection[]=[];
  for(let size=24;size<=Math.min(w,h);size*=1.15) {
    const step=Math.max(2,Math.floor(size*.1)), edge=Math.floor(size/2+1);
    for(let row=edge;row<=h-edge;row+=step) for(let col=edge;col<=w-edge;col+=step) {
      const score=classify(row,col,size,gray,w);
      if(score>0) { detections.push([row,col,size,score]); if(detections.length>10000) throw new Error('photo_count_unverified'); }
    }
  }
  detections.sort((a,b)=>b[3]-a[3]); const assigned=new Set<number>(); let count=0;
  for(let i=0;i<detections.length;i++) {
    if(assigned.has(i)) continue;
    const a=detections[i]!; let score=0;
    for(let j=i;j<detections.length;j++) {
      const b=detections[j]!;
      const rows=Math.max(0,Math.min(a[0]+a[2]/2,b[0]+b[2]/2)-Math.max(a[0]-a[2]/2,b[0]-b[2]/2));
      const cols=Math.max(0,Math.min(a[1]+a[2]/2,b[1]+b[2]/2)-Math.max(a[1]-a[2]/2,b[1]-b[2]/2));
      const area=rows*cols;
      if(area/(a[2]*a[2]+b[2]*b[2]-area)>.2) { assigned.add(j);score+=b[3]; }
    }
    if(score>5) count++;
    if(count>50) throw new Error('photo_limits');
  }
  return count;
}