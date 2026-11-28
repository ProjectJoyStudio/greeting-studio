"""Exact production SQL on a disposable local PostgreSQL database, never the connected DB.
MEMORY_BOOK_RENEWAL_ISOLATED=yes python3 tests/run-memory-book-renewal.py
"""
import os, subprocess, uuid, json
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
if os.environ.get('MEMORY_BOOK_RENEWAL_ISOLATED')!='yes': raise SystemExit('Explicit isolated-test opt-in required')
root=Path(__file__).resolve().parent.parent
database='renewal_test_'+uuid.uuid4().hex[:12]
subprocess.run(['psql','-h','/tmp/mb-admin/socket','-p','55438','-U','lovable','-d','postgres','-v','ON_ERROR_STOP=1','-c','CREATE DATABASE '+database],check=True,capture_output=True)
cmd=['psql','-h','/tmp/mb-admin/socket','-p','55438','-U','lovable','-d',database,'-X','-v','ON_ERROR_STOP=1','-At']
def sql(s):
 r=subprocess.run(cmd,input=s,text=True,capture_output=True)
 if r.returncode: raise AssertionError(r.stderr)
 return r.stdout.strip().splitlines()[-1] if r.stdout.strip() else ''
def check(name,value):
 assert value,name
 print('PASS',name)
def rpc(name,args):
 vals=','.join('NULL' if x is None else 'true' if x is True else 'false' if x is False else str(x) if isinstance(x,int) else "'"+str(x).replace("'","''")+"'" for x in args)
 return json.loads(sql('SELECT public.'+name+'('+vals+');'))
sql((root/'tests/sql/memory-book-renewal-fixture.sql').read_text())
base=(root/'drizzle/migrations/0013_memory_book_storage_offers.sql').read_text()
sql(base[base.index('CREATE TABLE public.memory_book_storage_offers'):base.index('INSERT INTO public.memory_book_storage_offers')])
a=base[base.index('CREATE TABLE public.memory_book_storage_purchases'):]
sql(a)
sql((root/'drizzle/migrations/0027_memory_book_auto_renewal.sql').read_text())
sql((root/'drizzle/migrations/0028_memory_book_renewal_notice_identity.sql').read_text())
sql((root/'drizzle/migrations/0029_memory_book_renewal_failure_bounds.sql').read_text())
u=str(uuid.uuid4());other=str(uuid.uuid4())
sql(f"INSERT INTO public.profiles VALUES('{u}','ru');INSERT INTO public.credit_wallets(user_id,balance,purchased_balance) VALUES('{u}',100,100);INSERT INTO public.memory_book_storage_offers(code,service,duration_months,credits,enabled) VALUES('year','completed',12,4,true),('half','completed',6,NULL,false);")
def fixture(days=.25,paid=True):
 b=str(uuid.uuid4());end=sql(f"SELECT (now()+interval '{days} days')::text;")
 sql(f"INSERT INTO public.memory_book_projects VALUES('{b}','{u}','completed',now(),now(),'{end}',now());")
 if paid: sql(f"INSERT INTO public.memory_book_storage_purchases(user_id,book_id,offer_code,service,credits,new_expires_at,purchase_key) VALUES('{u}','{b}','year','completed',4,'{end}','seed-{b}');")
 return b,end
def enable(b,offer='year',price=4,confirm=True,user=u,assets=True):
 v=str(uuid.uuid4());return rpc('save_memory_book_auto_renewal',[user,b,True,offer,price,confirm,v,assets]),v
def balance(): return int(sql(f"SELECT balance+purchased_balance FROM public.credit_wallets WHERE user_id='{u}';"))
b,end=fixture();check('OFF by default',sql('SELECT count(*) FROM public.memory_book_auto_renewals;')=='0')
check('explicit consent required',enable(b,confirm=False)[0]['error']=='consent_required')
check('foreign owner rejected',enable(b,user=other)[0]['error']=='not_found')
check('missing price blocks six months',enable(b,'half',0)[0]['error']=='offer_unavailable')
check('physical asset gate',enable(b,assets=False)[0]['error']=='assets_unavailable')
r,v=enable(b);check('explicit opt-in',r['ok'])
check('cancel does not alter deadline',rpc('save_memory_book_auto_renewal',[u,b,False,'year',4,False,v,False])['ok'] and sql(f"SELECT retention_expires_at='{end}' FROM public.memory_book_projects WHERE id='{b}';")=='t')
check('stale/cancelled consent cannot charge',rpc('renew_memory_book_storage',[b,end,v,True])['error']=='stale')
r,v=enable(b);check('new consent',r['ok'])
sql("UPDATE public.memory_book_storage_offers SET credits=5 WHERE code='year';")
before=balance();check('price increase capped',rpc('renew_memory_book_storage',[b,end,v,True])['error']=='price_changed' and balance()==before)
sql("UPDATE public.memory_book_storage_offers SET credits=3 WHERE code='year';")
r,v=enable(b,price=3);check('lower saved Admin price',r['ok'])
with ThreadPoolExecutor(max_workers=8) as p: out=list(p.map(lambda _:rpc('renew_memory_book_storage',[b,end,v,True]),range(8)))
check('8 concurrent calls exactly one debit/extension',sum(x.get('charged',0) for x in out)==3 and balance()==before-3 and sql(f"SELECT count(*) FROM public.memory_book_renewal_cycles WHERE book_id='{b}';")=='1')
check('repeat same cycle',rpc('renew_memory_book_storage',[b,end,v,True])['repeated'] and balance()==before-3)
check('successful audit',sql(f"SELECT count(*) FROM public.memory_book_renewal_events WHERE book_id='{b}' AND kind='success';")=='1')
check('successful notice dedup',sql(f"SELECT count(*) FROM public.notification_jobs WHERE payload->>'book_id'='{b}' AND notification_type='memory_book_success';")=='1')
sql("UPDATE public.memory_book_storage_offers SET credits=4 WHERE code='year';")
b2,e2=fixture();r,v2=enable(b2);sql(f"UPDATE public.credit_wallets SET balance=0,purchased_balance=0 WHERE user_id='{u}';")
check('insufficient credits no purchase',rpc('renew_memory_book_storage',[b2,e2,v2,True])['error']=='insufficient_credits' and balance()==0 and sql(f"SELECT count(*) FROM public.memory_book_storage_purchases WHERE book_id='{b2}';")=='1')
check('insufficient notice',sql(f"SELECT count(*) FROM public.notification_jobs WHERE notification_type='memory_book_insufficient_credits' AND payload->>'book_id'='{b2}';")=='1')
for i in range(2):
 sql(f"UPDATE public.memory_book_auto_renewals SET next_attempt_at=now() WHERE book_id='{b2}';")
 rpc('renew_memory_book_storage',[b2,e2,v2,True])
check('3 attempts bounded',sql(f"SELECT attempts=3 AND next_attempt_at IS NULL FROM public.memory_book_auto_renewals WHERE book_id='{b2}';")=='t')
check('duplicate failure notices prevented',sql(f"SELECT count(*) FROM public.notification_jobs WHERE notification_type='memory_book_insufficient_credits' AND payload->>'book_id'='{b2}';")=='1')
sql(f"UPDATE public.credit_wallets SET balance=100 WHERE user_id='{u}';")
b3,e3=fixture();r,v3=enable(b3);sql("UPDATE public.memory_book_storage_offers SET enabled=false WHERE code='year';")
check('disabled offer no debit',rpc('renew_memory_book_storage',[b3,e3,v3,True])['error']=='offer_unavailable' and balance()==100)
sql("UPDATE public.memory_book_storage_offers SET enabled=true WHERE code='year';UPDATE public.memory_book_storage_offers SET credits=6,enabled=true WHERE code='half';")
b4,e4=fixture();r,v4=enable(b4,'half',6);check('six-month selection configured only',r['ok']);r=rpc('renew_memory_book_storage',[b4,e4,v4,True]);check('six calendar months',r['ok'] and sql(f"SELECT new_expires_at=cycle_end+interval '6 months' FROM public.memory_book_renewal_cycles WHERE book_id='{b4}';")=='t')
check('end of month six months',sql("SELECT '2026-08-31 12:00Z'::timestamptz+interval '6 months'='2027-02-28 12:00Z'::timestamptz;")=='t')
check('leap year twelve months',sql("SELECT '2028-02-29 12:00Z'::timestamptz+interval '12 months'='2029-02-28 12:00Z'::timestamptz;")=='t')
nb,ne=fixture(paid=False);check('included storage never enrolled',enable(nb)[0]['error']=='paid_storage_required')
eb,ee=fixture(-1);check('historical expired never enrolled',enable(eb)[0]['error']=='expired')
rb,re=fixture(15);r,rv=enable(rb);check('not yet due',rpc('renew_memory_book_storage',[rb,re,rv,True])['error']=='not_due')
sql(f"UPDATE public.memory_book_projects SET retention_expires_at=now()+interval '14 days' WHERE id='{rb}';")
sql('SELECT public.memory_book_storage_reminders();');sql('SELECT public.memory_book_storage_reminders();')
check('reminder scheduling + dedup',sql(f"SELECT count(*) FROM public.notification_jobs WHERE notification_type='memory_book_reminder' AND payload->>'book_id'='{rb}';")=='1')
fb,fe=fixture();r,fv=enable(fb);before=balance()
sql("CREATE FUNCTION public.test_reject_cycle() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'injected_after_debit'; END $$;CREATE TRIGGER test_reject BEFORE INSERT ON public.memory_book_renewal_cycles FOR EACH ROW EXECUTE FUNCTION public.test_reject_cycle();")
try: rpc('renew_memory_book_storage',[fb,fe,fv,True]);raise AssertionError('injection did not fail')
except AssertionError as e: assert 'injected_after_debit' in str(e)
check('post-debit failure rolls back wallet + deadline + purchase',balance()==before and sql(f"SELECT retention_expires_at='{fe}' FROM public.memory_book_projects WHERE id='{fb}';")=='t' and sql(f"SELECT count(*) FROM public.memory_book_storage_purchases WHERE book_id='{fb}';")=='1')
sql(f"SELECT public.record_memory_book_renewal_failure('{fb}','{fe}','{fv}');")
check('unexpected failure recorded with bounded retry',sql(f"SELECT attempts=1 AND last_error='failed' AND next_attempt_at>now() FROM public.memory_book_auto_renewals WHERE book_id='{fb}';")=='t')
sql(f"SELECT public.record_memory_book_renewal_failure('{fb}','{fe}','{fv}');")
check('duplicate failure callback cannot consume another attempt',sql(f"SELECT attempts FROM public.memory_book_auto_renewals WHERE book_id='{fb}';")=='1')
check('scheduler tables inaccessible',sql("SELECT has_table_privilege('authenticated','public.memory_book_renewal_dispatch_config','SELECT');")=='f')
check('customer cannot invoke debit',sql("SELECT has_function_privilege('authenticated','public.renew_memory_book_storage(uuid,timestamptz,uuid,boolean)','EXECUTE');")=='f')
print('Isolated PostgreSQL checks complete')
