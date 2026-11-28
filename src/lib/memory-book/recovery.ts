import { z } from 'zod';
export const RESERVE_MS = 30 * 24 * 60 * 60 * 1000;
export const recoveryBookInput = z.object({ bookId: z.string().uuid() });
export const restorationInput = recoveryBookInput.extend({ requestKey:z.string().uuid(),offerCode:z.string().min(1).max(50),fee:z.number().int().min(1).max(100000),storagePrice:z.number().int().min(1).max(100000),confirmed:z.boolean() });
export function reserveEnd(expiration: string): string { return new Date(Date.parse(expiration)+RESERVE_MS).toISOString(); }
export function exactBookKey(userId:string,bookId:string,key:string):boolean {
 const prefix=`users/${userId}/memory-book/${bookId}/`;
 return key.startsWith(prefix) && key.length>prefix.length && !key.split('/').some(p=>p==='.' || p==='..' || !p) && !/[\\\x00-\x1f%]/.test(key);
}
export function restorationAvailable(enabled:boolean,fee:number|null,offer:{enabled:boolean;credits:number|null;service:string}):boolean {
 return enabled && fee!==null && fee>0 && offer.enabled && offer.credits!==null && offer.credits>0 && offer.service==='completed';
}
export function deletionRetry(error:string,attempts:number) {
 const review=/ownership|dependency|not_confirmed|delete_verify|not_verified|invalid|legacy|protected/.test(error) || attempts>=6;
 return {review, delay:Math.min(60_000*2**Math.max(0,attempts-1),6*60*60_000)};
}
