"""Production recovery SQL on a random disposable LOCAL PostgreSQL database only.
MEMORY_BOOK_RECOVERY_ISOLATED=yes python3 tests/run-memory-book-recovery.py
"""
import os,subprocess,uuid,json
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
if os.environ.get('MEMORY_BOOK_RECOVERY_ISOLATED')!='yes':raise SystemExit('Isolated test opt-in required')
root=Path(__file__).resolve().parent.parent
name='recovery_test_'+uuid.uuid4().hex[:12]
base=['psql','-h','/tmp/mb-admin/socket','-p','55438','-U','lovable']
subprocess.run(base+['-d','postgres','-c','CREATE DATABASE '+name],check=True,capture_output=True)
cmd=base+['-d',name,'-X','-v','ON_ERROR_STOP=1','-At']
def sql(s):
 r=subprocess.run(cmd,input=s,text=True,capture_output=True)
 if r.returncode:raise AssertionError(r.stderr)
 return r.stdout.strip().splitlines()[-1] if r.stdout.strip() else ''
def rpc(n,a):
 vals=','.join('NULL' if x is None else 'true' if x is True else 'false' if x is False else str(x) if isinstance(x,int) else "'"+str(x).replace("'","''")+"'" for x in a)
 value=sql('SELECT public.'+n+'('+vals+');')
 return True if value=='t' else False if value=='f' else json.loads(value)
count=0
def check(n,c):
 global count
 assert c,n
 count+=1;print('PASS',n)
try:
 sql((root/'tests/sql/memory-book-renewal-fixture.sql').read_text())
 sql("CREATE FUNCTION public.is_super_admin(uuid) RETURNS boolean LANGUAGE sql AS $$ SELECT false $$;ALTER TABLE public.memory_book_projects ADD COLUMN storage_version integer DEFAULT 2;CREATE TABLE public.memory_book_admin_extensions(book_id uuid,user_id uuid,service text,new_expires_at timestamptz);CREATE TABLE public.memory_book_storage_operations(book_id uuid PRIMARY KEY,user_id uuid,stage text,activated_at timestamptz,lease_until timestamptz);CREATE TABLE public.storage_platform_state(scope text,mode text);CREATE TABLE public.storage_placements(object_key text,project_id uuid,user_id uuid,backup_lease_until timestamptz);CREATE TABLE public.memory_book_video_jobs(id uuid,book_id uuid,status text);")
 for t in ['memory_book_pages','memory_book_materials','memory_book_designs','memory_book_music_variants','memory_book_page_backgrounds','media_assets','pvg_projects','pvg_scenes','pvg_videos','pvg_voiceovers','user_greeting_cards','live_card_animations','live_greeting_cards','catalog_backgrounds','catalog_card_variants','memory_book_decorations','music_tracks']:
  sql('CREATE TABLE public.'+t+'(id uuid,book_id uuid,path text);')
 s=(root/'drizzle/migrations/0013_memory_book_storage_offers.sql').read_text();sql(s[s.index('CREATE TABLE public.memory_book_storage_offers'):s.index('INSERT INTO public.memory_book_storage_offers')]);sql(s[s.index('CREATE TABLE public.memory_book_storage_purchases'):])
 for n in ['0027_memory_book_auto_renewal.sql','0028_memory_book_renewal_notice_identity.sql','0029_memory_book_renewal_failure_bounds.sql','0031_memory_book_recovery_lifecycle.sql','0032_memory_book_recovery_deletion_fences.sql','0033_memory_book_recovery_finalization_checks.sql','0034_memory_book_restoration_result_binding.sql','0035_memory_book_restoration_replay_binding.sql']:sql((root/'drizzle/migrations'/n).read_text())
 u=str(uuid.uuid4());other=str(uuid.uuid4())
 sql(f"INSERT INTO public.profiles VALUES('{u}','ru');INSERT INTO public.credit_wallets(user_id,balance,purchased_balance) VALUES('{u}',1000,1000);INSERT INTO public.memory_book_storage_offers(code,service,duration_months,credits,enabled) VALUES('year','completed',12,4,true);")
 def book(days=-1,disposable=True):
  b=str(uuid.uuid4());end=sql(f"SELECT (now()+interval '{days} days')::text;")
  sql(f"INSERT INTO public.memory_book_projects(id,user_id,status,completed_at,expires_at,retention_expires_at) VALUES('{b}','{u}','completed',now()-interval '40 days',now(),'{end}');INSERT INTO public.memory_book_recovery(book_id,user_id,disposable) VALUES('{b}','{u}',{str(disposable).lower()});")
  return b,end
 def balance():return int(sql(f"SELECT balance+purchased_balance FROM public.credit_wallets WHERE user_id='{u}';"))
 def enter(b):return rpc('enter_memory_book_reserve',[b])
 def begin(b,fee=7,confirm=True,user=u,key=None):return rpc('begin_memory_book_restoration',[user,b,key or str(uuid.uuid4()),'year',fee,4,confirm])
 def approve(b):sql(f"INSERT INTO public.memory_book_storage_operations VALUES('{b}','{u}','cleanup_completed',now(),NULL);UPDATE public.memory_book_recovery SET deletion_approved=true WHERE book_id='{b}';")
 def claim(b,token=None):return rpc('claim_memory_book_expiration_delete',[b,token or str(uuid.uuid4())])
 check('real deletion disabled and restoration unpriced',sql('SELECT NOT deletion_enabled AND deletion_paused AND NOT restoration_enabled AND restoration_credits IS NULL FROM public.memory_book_recovery_settings;')=='t')
 b,end=book(2);check('valid storage stays active',enter(b)['error']=='valid_storage' and rpc('memory_book_lifecycle_access',[b])['allowed'])
 b,end=book();sql(f"INSERT INTO public.memory_book_storage_purchases(user_id,book_id,offer_code,service,credits,new_expires_at,purchase_key) VALUES('{u}','{b}','year','completed',4,now()+interval '6 months','paid-{b}');")
 check('new paid entitlement prevents outdated expiry',enter(b)['error']=='valid_storage' and rpc('memory_book_lifecycle_access',[b])['allowed'])
 b,end=book();sql(f"INSERT INTO public.memory_book_admin_extensions VALUES('{b}','{u}','completed',now()+interval '1 year');");check('free Admin entitlement prevents outdated expiry',enter(b)['error']=='valid_storage')
 b,end=book(-.01);v=str(uuid.uuid4());sql(f"INSERT INTO public.memory_book_auto_renewals(book_id,user_id,enabled,offer_code,quoted_price,max_price,consent_at,consent_version,cycle_end,next_attempt_at) VALUES('{b}','{u}',true,'year',4,4,now()-interval '1 day','{v}','{end}',now());");check('pending paid renewal prevents reserve',enter(b)['error']=='renewal_pending')
 b,end=book();check('expired book enters reserve',enter(b)['state']=='reserve');check('reserve exactly 720 hours from authoritative expiration',sql(f"SELECT reserve_started_at='{end}' AND reserve_until=reserve_started_at+interval '720 hours' FROM public.memory_book_recovery WHERE book_id='{b}';")=='t');check('reserve replays never reset deadline',enter(b)['repeated']);check('owner/view/media access gate denies reserve',not rpc('memory_book_lifecycle_access',[b])['allowed'])
 check('missing restoration price blocks purchase',begin(b)['error']=='offer_unavailable')
 check('explicit customer authorization required',begin(b,confirm=False)['error']=='consent_required')
 sql('UPDATE public.memory_book_recovery_settings SET restoration_credits=7,restoration_enabled=true;')
 check('saved Admin price authoritative',begin(b,fee=8)['error']=='price_changed')
 check('foreign owner refused',begin(b,user=other)['error']=='not_found')
 sql('UPDATE public.memory_book_recovery_settings SET restoration_enabled=false;');check('disabled restoration blocks',begin(b)['error']=='offer_unavailable');sql('UPDATE public.memory_book_recovery_settings SET restoration_enabled=true;')
 p=begin(b);before=balance();check('durable operation before any debit',p['state']=='checking' and balance()==before)
 check('restoration in progress blocks another charge',begin(b)['error']=='busy')
 fail=rpc('finish_memory_book_restoration',[p['operation_id'],False]);check('failed file verification never charges',fail['error']=='assets_unavailable' and balance()==before)
 p=begin(b);out=[]
 with ThreadPoolExecutor(max_workers=8) as pool:out=list(pool.map(lambda _:rpc('finish_memory_book_restoration',[p['operation_id'],True]),range(8)))
 check('8 concurrent restorations exactly one debit',all(x['ok'] for x in out) and balance()==before-11)
 check('one real storage purchase',sql(f"SELECT count(*) FROM public.memory_book_storage_purchases WHERE book_id='{b}';")=='1')
 check('restored access and defined new year',rpc('memory_book_lifecycle_access',[b])['allowed'] and sql(f"SELECT retention_expires_at>now()+interval '364 days' FROM public.memory_book_projects WHERE id='{b}';")=='t')
 check('replay does not recharge',rpc('finish_memory_book_restoration',[p['operation_id'],True])['repeated'] and balance()==before-11)
 b,end=book();enter(b);p=begin(b);sql(f"UPDATE public.credit_wallets SET reserved=balance+purchased_balance WHERE user_id='{u}';");before=balance();check('reserved credits unavailable; no charge',rpc('finish_memory_book_restoration',[p['operation_id'],True])['error']=='insufficient_credits' and balance()==before);sql(f"UPDATE public.credit_wallets SET reserved=0 WHERE user_id='{u}';")
 b,end=book(-31);enter(b);check('restoration after 30 days refused',begin(b)['error']=='expired');approve(b);check('expired reserve eligible disposable deletion',claim(b)['ok'])
 token=str(uuid.uuid4());b,end=book(-31);enter(b);approve(b);check('one lease wins',claim(b,token)['ok'] and claim(b)['error']=='busy')
 sql(f"UPDATE public.memory_book_recovery SET inventory='[\"users/{u}/memory-book/{b}/completed/image.png\"]',inventory_ready=true WHERE book_id='{b}';")
 check('finalization waits for both physical audits',not rpc('finish_memory_book_expiration_delete',[b,token]))
 key=f'users/{u}/memory-book/{b}/completed/image.png';sql(f"INSERT INTO public.memory_book_deletion_objects(book_id,object_key,provider,state,verified_at) VALUES('{b}','{key}','r2','verified_absent',now());")
 check('R2 absence alone insufficient',not rpc('finish_memory_book_expiration_delete',[b,token]));sql(f"INSERT INTO public.memory_book_deletion_objects(book_id,object_key,provider,state,verified_at) VALUES('{b}','{key}','b2','verified_absent',now());")
 check('both providers audit permits finalization',rpc('finish_memory_book_expiration_delete',[b,token]))
 b,end=book(-31);enter(b);approve(b);sql(f"UPDATE public.memory_book_recovery SET protected=true WHERE book_id='{b}';");check('Admin protection blocks deletion',claim(b)['error']=='protected')
 b,end=book(-31);enter(b);approve(b);sql(f"UPDATE public.memory_book_projects SET storage_version=1 WHERE id='{b}';");check('legacy book protected',claim(b)['error']=='legacy_protected')
 b,end=book(-31);enter(b);approve(b);sql("INSERT INTO public.storage_platform_state VALUES('global','emergency');");check('emergency blocks deletion',claim(b)['error']=='emergency');sql("DELETE FROM public.storage_platform_state WHERE scope='global';")
 b,end=book(-31,False);check('real books dry-run no transition',enter(b)['dry_run'] and sql(f"SELECT state FROM public.memory_book_recovery WHERE book_id='{b}';")=='active')
 for protected in ['8ce42f28-414a-4c21-ae45-3eddaf2d418a','cb891cbc-a2b6-4fd1-b530-ecb4a41332f3']:
  sql(f"INSERT INTO public.memory_book_projects(id,user_id,status,completed_at,retention_expires_at) VALUES('{protected}','{u}','completed',now(),now()-interval '60 days');")
  check('protected ID '+protected,enter(protected)['error']=='protected')
 b,end=book(-31);enter(b);approve(b);key=f'users/{u}/memory-book/{b}/completed/x.png';sql(f"INSERT INTO public.memory_book_materials VALUES('{uuid.uuid4()}','{uuid.uuid4()}','{key}');")
 check('other-book dependency detected',rpc('memory_book_recovery_dependencies',[b,key])==1)
 check('private RPCs not customer executable',sql("SELECT NOT has_function_privilege('authenticated','public.finish_memory_book_restoration(uuid,boolean)','execute') AND NOT has_function_privilege('anon','public.enter_memory_book_reserve(uuid)','execute');")=='t')
 check('deduplicated reserve notification',sql(f"SELECT count(*) FROM public.notification_jobs WHERE payload->>'book_id'='{b}' AND notification_type='memory_book_reserve';")=='1')
 print('TOTAL',count,'passed')
finally:
 subprocess.run(base+['-d','postgres','-c','DROP DATABASE '+name],check=True,capture_output=True)
