import { optimizeImage, readImage } from '@/lib/personal-video/photo-tools';
/** Local heuristic only, never server proof or a manual-count override. */
export async function prepareCardPhoto(file: File) {
  if (!['image/jpeg','image/png','image/webp'].includes(file.type) || file.size > 10*1024*1024) throw new Error('photo_resources');
  type Detector = { detect(image: HTMLImageElement): Promise<unknown[]> };
  const ctor = (window as unknown as { FaceDetector?: new (options: { fastMode: boolean; maxDetectedFaces: number }) => Detector }).FaceDetector;
  if (!ctor) throw new Error('photo_count_unverified');
  const image = await readImage(file);
  let faces: number;
  try { faces = (await new ctor({ fastMode: false, maxDetectedFaces: 51 }).detect(image)).length; }
  catch { throw new Error('photo_count_unverified'); }
  if (!faces) throw new Error('photo_no_faces');
  if (faces > 50) throw new Error('photo_limits');
  const optimized = await optimizeImage(image);
  const bytes = Uint8Array.from(atob(optimized.base64), c => c.charCodeAt(0));
  return { faces, blob: new Blob([bytes], { type: 'image/jpeg' }) };
}
