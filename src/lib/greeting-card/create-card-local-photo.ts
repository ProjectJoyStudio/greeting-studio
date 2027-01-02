import { readImage } from '@/lib/personal-video/photo-tools';

/** A bounded worker can be stopped on timeout or workspace departure. */
async function countPhoto(blob: Blob, signal?: AbortSignal): Promise<number> {
  const bytes=await blob.arrayBuffer();
  signal?.throwIfAborted();
  return new Promise((resolve,reject)=>{
    const worker=new Worker(new URL('./create-card-photo-worker.ts',import.meta.url),{type:'module'});
    let done=false;
    const finish=(faces: number | null, code='photo_count_unverified')=>{
      if(done) return;done=true;clearTimeout(timer);signal?.removeEventListener('abort',abort);worker.terminate();
      if(faces===null) reject(new Error(code)); else resolve(faces);
    };
    const abort=()=>finish(null);
    const timer=setTimeout(()=>finish(null,'photo_processing_timeout'),30000);
    signal?.addEventListener('abort',abort,{once:true});
    worker.onerror=()=>finish(null);
    worker.onmessage=(event: MessageEvent<{faces?:number}>)=>{
      const faces=event.data.faces;
      finish(typeof faces==='number' && Number.isInteger(faces) && faces>=0 && faces<=50 ? faces : null);
    };
    worker.postMessage(bytes,[bytes]);
  });
}

/** Browser orientation is baked once into JPEG; both stages decode those exact bytes with jpeg-js. */
export async function prepareCreateCardPhoto(file: File, onStage?: (stage:'prepare'|'detect')=>void, signal?: AbortSignal) {
  onStage?.('prepare');
  if(!['image/jpeg','image/png','image/webp'].includes(file.type) || file.size>10*1024*1024) throw new Error('photo_resources');
  const image=await readImage(file);signal?.throwIfAborted();
  const scale=Math.min(1,1024/Math.max(image.naturalWidth,image.naturalHeight));
  const canvas=document.createElement('canvas');
  canvas.width=Math.max(1,Math.round(image.naturalWidth*scale));canvas.height=Math.max(1,Math.round(image.naturalHeight*scale));
  let blob: Blob;
  try {
    const ctx=canvas.getContext('2d');if(!ctx) throw new Error('photo_resources');
    ctx.fillStyle='#ffffff';ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.drawImage(image,0,0,canvas.width,canvas.height);
    blob=await new Promise<Blob>((resolve,reject)=>canvas.toBlob(b=>b ? resolve(b) : reject(new Error('photo_format')),'image/jpeg',.86));
  } finally { canvas.width=0;canvas.height=0; }
  signal?.throwIfAborted();onStage?.('detect');
  const faces=await countPhoto(blob,signal);
  if(!faces) throw new Error('photo_no_faces');
  return {faces,blob};
}