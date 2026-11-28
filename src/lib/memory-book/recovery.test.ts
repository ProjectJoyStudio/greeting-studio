import { describe,it,expect } from 'vitest';
import { reserveEnd,exactBookKey,restorationAvailable,deletionRetry,RESERVE_MS } from './recovery';
describe('30-day recovery rules',()=>{
 it('exactly 30 days, including DST and year boundaries',()=>{expect(RESERVE_MS).toBe(2592000000);expect(reserveEnd('2026-12-15T21:41:00Z')).toBe('2027-01-14T21:41:00.000Z');expect(reserveEnd('2026-03-20T12:00:00Z')).toBe('2026-04-19T12:00:00.000Z');});
 it('unpriced restoration is unavailable',()=>expect(restorationAvailable(true,null,{enabled:true,credits:4,service:'completed'})).toBe(false));
 it('disabled restoration is unavailable',()=>expect(restorationAvailable(false,7,{enabled:true,credits:4,service:'completed'})).toBe(false));
 it('requires a priced enabled completed offer',()=>{expect(restorationAvailable(true,7,{enabled:true,credits:4,service:'completed'})).toBe(true);expect(restorationAvailable(true,7,{enabled:false,credits:4,service:'completed'})).toBe(false);expect(restorationAvailable(true,7,{enabled:true,credits:3,service:'working'})).toBe(false);});
 it('deletes only the exact book namespace',()=>{expect(exactBookKey('u','b','users/u/memory-book/b/completed/image.png')).toBe(true);for(const key of ['users/u/memory-book/other/completed/image.png','users/u/memory-book/b/../image','users/u/memory-book/b/%2e/image','system/image','users/u/memory-book/b/'])expect(exactBookKey('u','b',key)).toBe(false);});
 it('ambiguous absence and ownership need review',()=>{expect(deletionRetry('delete_not_confirmed',1).review).toBe(true);expect(deletionRetry('ownership_invalid',1).review).toBe(true);});
 it('temporary failures have bounded retries',()=>{expect(deletionRetry('network_timeout',1)).toEqual({review:false,delay:60000});expect(deletionRetry('network_timeout',6).review).toBe(true);});
});
