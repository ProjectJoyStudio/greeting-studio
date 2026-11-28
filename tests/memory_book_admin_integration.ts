// Disposable book rows only; no payments, storage actions or customer balances.
import { supabaseAdmin } from "@/integrations/supabase/client.server";
const db = supabaseAdmin;
const actor = "ddb9c1b8-8531-4371-a5f0-ef1f10089632";
const owner = crypto.randomUUID();
const ids: string[] = [];
const check = (name: string, ok: boolean) => { console.log(`${ok ? "PASS" : "FAIL"} ${name}`); if (!ok) throw new Error(name); };
async function book(status = "active", end = "2027-01-31T12:00:00Z") {
 const id=crypto.randomUUID(); ids.push(id);
 const {error}=await db.from("memory_book_projects").insert({id,user_id:actor,package_code:"mb_5",leaves:5,internal_pages:10,video_capacity:2,credits_spent:35,status,purchase_key:`admin-test-${id}`,expires_at:end, ...(status==='completed' ? { completed_at: new Date().toISOString(), retention_expires_at:end } : {})});
 if(error) throw error; return id;
}
async function call(id:string, period="week", confirm=false, expected:string|null=null, request=crypto.randomUUID(), who=actor, verified=true) {
 const {data,error}=await db.rpc("admin_extend_memory_book",{_actor:who,_book:id,_request:request,_period:period,_reason:"Disposable admin integration test",_confirm:confirm,_expected:expected as never,_assets_verified:verified});
 return {result:data as unknown as {ok:boolean;error?:string;previous:string;expiresAt:string;repeated?:boolean},error};
}
async function snapshot(){ return JSON.stringify({wallets:(await db.from("credit_wallets").select("*").order("user_id")).data,tx:(await db.from("credit_transactions").select("id").order("id")).data,purchases:(await db.from("memory_book_storage_purchases").select("*").order("id")).data,protected:(await db.from("memory_book_projects").select("*").in("id",["8ce42f28-414a-4c21-ae45-3eddaf2d418a","cb891cbc-a2b6-4fd1-b530-ecb4a41332f3"]).order("id")).data,placements:(await db.from("storage_placements").select("*").order("id")).data}); }
const before=await snapshot();
try {
 const w=await book();
 const preview=await call(w);
 check("preview adds exactly 7 days",preview.result.expiresAt==="2027-02-07T12:00:00+00:00");
 check("preview does not update deadline",(await db.from("memory_book_projects").select("expires_at").eq("id",w).single()).data?.expires_at==="2027-01-31T12:00:00+00:00");
 const key=crypto.randomUUID();
 const replies=await Promise.all([call(w,"week",true,preview.result.previous,key),call(w,"week",true,preview.result.previous,key)]);
 check("concurrent identical requests extend once",replies.every((r)=>r.result.ok)&&replies.filter((r)=>r.result.repeated).length===1);
 check("same key produces one immutable entitlement",(await db.from("memory_book_admin_extensions").select("id").eq("request_key",key)).data?.length===1);
 check("conflicting key reuse refused",(await call(w,"month",true,preview.result.previous,key)).result.error==="request_conflict");
 check("stale confirmation refused",(await call(w,"week",true,preview.result.previous)).result.error==="date_changed");
 check("unauthorized actor refused",Boolean((await call(w,"week",true,preview.result.previous,crypto.randomUUID(),owner)).error));
 check("long working extension refused",(await call(w,"year")).result.error==="invalid");
 const c=await book("completed");
 const cp=await call(c,"month");
 check("one month clamps end of month",cp.result.expiresAt==="2027-02-28T12:00:00+00:00");
 const half=await call(c,"half_year");
 check("six months calculated correctly",half.result.expiresAt==="2027-07-31T12:00:00+00:00");
 check("completed extension requires verified assets",(await call(c,"year",false,null,crypto.randomUUID(),actor,false)).result.error==="assets_unavailable");
 const year=await call(c,"year");
 check("one year calculated correctly",year.result.expiresAt==="2028-01-31T12:00:00+00:00");
 const saved=await call(c,"half_year",true,half.result.previous);
 check("completed free extension persists",saved.result.ok&&(await db.from("memory_book_projects").select("retention_expires_at").eq("id",c).single()).data?.retention_expires_at===half.result.expiresAt);
 const expired=await book("completed","2026-01-01T00:00:00Z");
 check("expired book refuses date-only restoration",(await call(expired,"year")).result.error==="expired");
 const {data:entries}=await db.from("memory_book_admin_extensions").select("*").eq("book_id",c);
 const entry=entries?.[0];
 check("free support status, reason, actor and customer recorded",entry?.kind==="free_admin_extension"&&entry.actor_user_id===actor&&entry.user_id===actor&&entry.reason==="Disposable admin integration test");
 if(entry) check("entitlement history cannot be rewritten",Boolean((await db.from("memory_book_admin_extensions").update({reason:"changed"}).eq("id",entry.id)).error));
 check("administrative history recorded",(await db.from("admin_audit_log").select("id").eq("entity_id",c).eq("action","memory_book.access_extended")).data?.length===1);
 const {data:offer}=await db.from("memory_book_storage_offers").select("*").eq("code","completed_half_year").single();
 check("new six-month offer unpriced and disabled",offer?.duration_months===6&&offer.credits===null&&!offer.enabled);
 const {data:p}=await db.rpc("purchase_memory_book_storage",{_user_id:actor,_book_id:c,_offer_code:"completed_half_year",_expected_price:1,_purchase_key:crypto.randomUUID(),_assets_verified:true});
 check("unavailable six-month purchase refused without debit",(p as {error?:string})?.error==="offer_unavailable");
 check("customer credits, payments, protected books and placements unchanged",before===await snapshot());
} finally {
 for(const id of ids) { const {error}=await db.from("memory_book_projects").delete().eq("id",id); if(error) throw error; }
}
