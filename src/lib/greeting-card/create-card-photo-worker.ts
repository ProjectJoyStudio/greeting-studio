import { decode } from 'jpeg-js';
import { FACE_MODEL_URL, loadFaceClassifier } from './face-count';
import { countCreateCardFaces } from './create-card-face-count';

// No photo, face region or diagnostic leaves this private, one-photo worker.
self.onmessage = async (event: MessageEvent<ArrayBuffer>) => {
  try {
    const image=decode(new Uint8Array(event.data), {useTArray:true,formatAsRGBA:true,tolerantDecoding:false,maxResolutionInMP:1.1,maxMemoryUsageInMB:32});
    const faces=countCreateCardFaces(image.data,image.width,image.height,await loadFaceClassifier(FACE_MODEL_URL));
    self.postMessage({faces});
  } catch {
    self.postMessage({error:'photo_count_unverified'});
  }
};