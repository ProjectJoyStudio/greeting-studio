import { describe, it, expect } from 'vitest';
import { genuineThumbnail, thumbnailDimensions } from './thumbnail-rules';
const original = { id: 'original', storage_bucket: 'r2', storage_path: 'system/catalog/original.png' };
const thumbnail = { id: 'thumbnail', storage_bucket: 'r2', storage_path: 'system/catalog/thumbnail.webp', width: 320, height: 400, file_size: 24000 };
describe('Catalog lightweight thumbnail rules', () => {
 it('rejects an original reused as a thumbnail ID', () => { expect(genuineThumbnail(original,{ ...thumbnail,id: original.id })).toBe(false); });
 it('rejects a different asset row pointing to the same original file', () => { expect(genuineThumbnail(original,{ ...thumbnail,storage_path: original.storage_path })).toBe(false); });
 it('accepts a distinct lightweight thumbnail', () => { expect(genuineThumbnail(original,thumbnail)).toBe(true); });
 it('rejects large or unknown thumbnail sizes', () => { expect(genuineThumbnail(original,{ ...thumbnail,file_size: 204801 })).toBe(false); expect(genuineThumbnail(original,{ ...thumbnail,file_size: null })).toBe(false); });
 it('preserves original proportions without upscaling', () => { expect(thumbnailDimensions(1600,800)).toEqual({ width: 400,height: 200 }); expect(thumbnailDimensions(200,100)).toEqual({ width: 200,height: 100 }); });
});
