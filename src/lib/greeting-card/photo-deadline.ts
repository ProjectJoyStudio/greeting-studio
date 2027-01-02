/** UI deadline only, never an automatic replay of a server operation. */
export async function photoDeadline<T>(operation: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([operation,new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(new Error('photo_processing_timeout')),60000);})]);
  } finally { if(timer) clearTimeout(timer); }
}