import {describe,expect,it} from 'vitest';
import {independentCardStatus,packageCompletion} from './card-order-policy';
const time = Date.parse('2027-01-02T18:00:00Z');
const blank = {delivered_at:null,deleted_at:null,permanently_deleted_at:null,purge_after:null,recovered_at:null};
describe('Order 79.1 independent administrator rules (execution not authorized)',()=>{
 it('one delivery leaves a three-generation purchase open with unused allowance',()=>{expect(packageCompletion(1,0,1,2)).toBe(false);});
 it('pending or unresolved reservations prevent package completion',()=>{expect(packageCompletion(0,1,0,3)).toBe(false);});
 it('unfinished cards prevent completion even when all allowance was used',()=>{expect(packageCompletion(0,0,1,3)).toBe(false);});
 it('an exhausted purchase is complete only when every generated card is terminal',()=>{expect(packageCompletion(0,0,0,3)).toBe(true);expect(packageCompletion(0,0,0,0)).toBe(false);});
 it('another card delivery does not complete an unfinished card',()=>{expect(independentCardStatus(blank,null,time)).toBe('unfinished');});
 it('sharing records handoff, not confirmed recipient receipt',()=>{expect(independentCardStatus({...blank,delivered_at:'2027-01-02T17:00:00Z'},'share',time)).toBe('shared');});
 it('expired and deleted cards retain distinct states',()=>{expect(independentCardStatus({...blank,deleted_at:'2027-01-01T00:00:00Z'},null,time)).toBe('deleted');expect(independentCardStatus({...blank,delivered_at:'2026-12-01T00:00:00Z',purge_after:'2026-12-08T00:00:00Z'},null,time)).toBe('expired');expect(independentCardStatus({...blank,permanently_deleted_at:'2027-01-01T00:00:00Z'},null,time)).toBe('unavailable');});
});
