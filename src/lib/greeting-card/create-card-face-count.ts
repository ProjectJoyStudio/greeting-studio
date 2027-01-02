import type { Classifier } from './face-count';

export const CARD_FACE_DETECTOR_VERSION = 2;
type Region = { row: number; col: number; size: number; score: number };

/** Close centres AND compatible overlapping regions, never proximity alone. */
export function sameCardFaceRegion(a: Region, b: Region): boolean {
  const small = Math.min(a.size, b.size), large = Math.max(a.size, b.size);
  const distance = Math.hypot(a.row - b.row, a.col - b.col);
  const rows = Math.max(0, Math.min(a.row+a.size/2,b.row+b.size/2)-Math.max(a.row-a.size/2,b.row-b.size/2));
  const cols = Math.max(0, Math.min(a.col+a.size/2,b.col+b.size/2)-Math.max(a.col-a.size/2,b.col-b.size/2));
  const overlap = rows*cols/(small*small);
  return overlap >= .55 && distance <= small*.3 && small/large >= .55
    || overlap >= .85 && distance <= small*.15;
}

/** Each scan window contributes once; weak clutter cannot borrow an accepted face's evidence. */
export function confirmedCardFaceRegions(candidates: Region[]): Region[] {
  const sorted = [...candidates].sort((a,b)=>b.score-a.score);
  const used = new Set<number>(), faces: Region[] = [];
  for (let i=0;i<sorted.length;i++) {
    if (used.has(i)) continue;
    const anchor = sorted[i]!;
    const evidence = new Map<string,Region>();
    for (let j=i;j<sorted.length;j++) {
      if (used.has(j)) continue;
      const region = sorted[j]!;
      if (!sameCardFaceRegion(anchor,region)) continue;
      used.add(j);
      // Repeated angle hits at the same location/scale are not independent evidence.
      const cell = Math.max(2,anchor.size*.08);
      const key = `${Math.round(region.row/cell)}:${Math.round(region.col/cell)}:${Math.round(Math.log(region.size)/Math.log(1.15))}`;
      const prior = evidence.get(key);
      if (!prior || region.score > prior.score) evidence.set(key,region);
    }
    const hits = [...evidence.values()];
    const score = hits.reduce((n,r)=>n+r.score,0);
    if (anchor.score < 2 || hits.length < 3 || score < 12) continue;
    if (!faces.some(face=>sameCardFaceRegion(face,anchor))) faces.push(anchor);
    if (faces.length > 50) throw new Error('photo_limits');
  }
  return faces;
}

/** Identical bounded pixels, resampling, roll scans and clustering on device and server. */
export function countCreateCardFaces(rgba: ArrayLike<number>, width: number, height: number, classify: Classifier): number {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width<1 || height<1 || width>1024 || height>1024 || rgba.length!==width*height*4) throw new Error('photo_resources');
  const scale=Math.min(1,768/Math.max(width,height));
  const w=Math.max(1,Math.round(width*scale)), h=Math.max(1,Math.round(height*scale));
  const gray=new Uint8Array(w*h);
  // Area averaging avoids the aliasing of the legacy nearest-pixel resize.
  for (let y=0;y<h;y++) for (let x=0;x<w;x++) {
    const x0=Math.floor(x*width/w), x1=Math.max(x0+1,Math.ceil((x+1)*width/w));
    const y0=Math.floor(y*height/h), y1=Math.max(y0+1,Math.ceil((y+1)*height/h));
    let sum=0, samples=0;
    for(let sy=y0;sy<Math.min(height,y1);sy++) for(let sx=x0;sx<Math.min(width,x1);sx++) {
      const i=4*(sy*width+sx), alpha=(rgba[i+3] ?? 255)/255;
      sum+=((2*rgba[i]!+7*rgba[i+1]!+rgba[i+2]!)/10)*alpha+255*(1-alpha);samples++;
    }
    gray[y*w+x]=Math.round(sum/samples);
  }
  const candidates: Region[]=[];
  const cx=(w-1)/2, cy=(h-1)/2;
  for (const angle of [0,-Math.PI/12,Math.PI/12]) {
    const cos=Math.cos(angle), sin=Math.sin(angle);
    const pixels=angle===0 ? gray : new Uint8Array(w*h);
    if (angle!==0) for(let y=0;y<h;y++) for(let x=0;x<w;x++) {
      const sx=Math.round(cx+cos*(x-cx)-sin*(y-cy));
      const sy=Math.round(cy+sin*(x-cx)+cos*(y-cy));
      pixels[y*w+x]=sx>=0 && sy>=0 && sx<w && sy<h ? gray[sy*w+sx]! : 255;
    }
    for(let size=24;size<=Math.min(w,h);size*=1.15) {
      const step=Math.max(2,Math.floor(size*.1)), edge=Math.ceil(size/2+1);
      for(let row=edge;row<=h-edge;row+=step) for(let col=edge;col<=w-edge;col+=step) {
        const score=classify(row,col,size,pixels,w);
        if(!Number.isFinite(score)) throw new Error('photo_count_unverified');
        if (score<=0) continue;
        const originalRow=cy+sin*(col-cx)+cos*(row-cy);
        const originalCol=cx+cos*(col-cx)-sin*(row-cy);
        // Do not count artificial rotated-image padding as a face.
        if(originalRow<size/2 || originalCol<size/2 || originalRow>h-size/2 || originalCol>w-size/2) continue;
        candidates.push({row:originalRow,col:originalCol,size,score});
        if(candidates.length>10000) throw new Error('photo_count_unverified');
      }
    }
  }
  return confirmedCardFaceRegions(candidates).length;
}