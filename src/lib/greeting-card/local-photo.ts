import { optimizeImage, readImage } from '@/lib/personal-video/photo-tools';
import { countLocalFaces, loadFaceClassifier, FACE_MODEL_URL } from './face-count';
/** Local heuristic only, never server proof or a manual-count override. */
export async function prepareCardPhoto(file: File, onStage?: (stage: "prepare" | "detect") => void) {
  onStage?.('prepare');
  if (!['image/jpeg','image/png','image/webp'].includes(file.type) || file.size > 10*1024*1024) throw new Error('photo_resources');
  type Detector = { detect(image: HTMLImageElement): Promise<unknown[]> };
  const ctor = (window as unknown as { FaceDetector?: new (options: { fastMode: boolean; maxDetectedFaces: number }) => Detector }).FaceDetector;
  const image = await readImage(file);
  // Optimize first; detection never allocates a full-resolution canvas.
  const optimized = await optimizeImage(image);
  const bytes = Uint8Array.from(atob(optimized.base64), c => c.charCodeAt(0));
  const blob = new Blob([bytes], { type: 'image/jpeg' });
  const copy = await readImage(blob);
  onStage?.("detect");
  let faces = 0;
  if (ctor) { try { faces = (await new ctor({ fastMode: false, maxDetectedFaces: 51 }).detect(copy)).length; } catch { /* Local fallback below. */ } }
  try {
    const canvas=document.createElement('canvas');canvas.width=optimized.width;canvas.height=optimized.height;
    const ctx=canvas.getContext('2d');if(!ctx) throw new Error('photo_count_unverified');
    try { ctx.drawImage(copy,0,0); faces=Math.max(faces,countLocalFaces(ctx.getImageData(0,0,canvas.width,canvas.height).data,canvas.width,canvas.height,await loadFaceClassifier(FACE_MODEL_URL))); }
    finally { canvas.width=0;canvas.height=0; }
  } catch { if(!faces) throw new Error('photo_count_unverified'); }
  if (!faces) throw new Error('photo_no_faces');
  if (faces > 50) throw new Error('photo_limits');
  return { faces, blob };
}
