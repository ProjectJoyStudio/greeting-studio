import { describe, expect, it } from 'vitest';
import { confirmedCardFaceRegions, sameCardFaceRegion } from './create-card-face-count';

// Retained regression cases only; execution requires separate owner approval.
const face = (col: number) => [
  {row:100,col,size:60,score:6},
  {row:102,col:col+2,size:64,score:5},
  {row:98,col:col-2,size:68,score:5},
];
describe('Create Card region counting (Order 81)',()=>{
  it('counts overlapping supported regions of one face once',()=>{
    expect(confirmedCardFaceRegions(face(100))).toHaveLength(1);
  });
  it('does not merge genuinely separate adjacent faces',()=>{
    expect(confirmedCardFaceRegions([...face(100),...face(132)])).toHaveLength(2);
    expect(sameCardFaceRegion(face(100)[0]!,face(132)[0]!)).toBe(false);
  });
  it('does not count an isolated weak background hit as another face',()=>{
    expect(confirmedCardFaceRegions([...face(100),{row:200,col:200,size:35,score:1}])).toHaveLength(1);
  });
  it('does not multiply repeated scan evidence',()=>{
    const single={row:100,col:100,size:60,score:6};
    expect(confirmedCardFaceRegions([single,single,single,single])).toHaveLength(0);
  });
  it('counts all five supported faces in one group photograph',()=>{
    expect(confirmedCardFaceRegions([80,160,240,320,400].flatMap(face))).toHaveLength(5);
  });
});