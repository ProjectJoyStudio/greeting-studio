"""Live backend tests ONLY on disposable users, books and wallets; no media writes.
MEMORY_BOOK_RENEWAL_TEST_WRITE=yes python3 tests/memory_book_renewal_integration.py --keep-for-browser
"""
import os,json,uuid,secrets,sys
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime,timedelta,timezone
import requests
ROOT=Path('/tmp/browser/renewal');ROOT.mkdir(parents=True,exist_ok=True)
STATE=ROOT/'private-fixtures.json'
BASE=os.environ['SUPABASE_URL'].rstrip('/');KEY=os.environ['SUPABASE_SERVICE_ROLE_KEY']
HEAD={'apikey':KEY,'Authorization':'Bearer '+KEY,'Content-Type':'application/json','Prefer':'return=representation'}
def req(method,path,body=None,headers=None,allow=False):
 r=requests.request(method,BASE+path,json=body,headers=headers or HEAD,timeout=45)
 if not allow and not r.ok: raise AssertionError(f'{method} {path.split("?")[0]}: {r.status_code}')
 return r

def rows(t,q=''):return req('GET','/rest/v1/'+t+'?'+q).json()
def rpc(n,a):return req('POST','/rest/v1/rpc/'+n,a).json()
def check(n,c):
 assert c,n
 print('PASS',n)
def cleanup(s):
 for uid in s['users']:
  req('DELETE','/rest/v1/notification_jobs?user_id=eq.'+uid)
  req('DELETE','/rest/v1/memory_book_projects?user_id=eq.'+uid)
  req('DELETE','/rest/v1/credit_transactions?user_id=eq.'+uid)
  req('DELETE','/rest/v1/credit_wallets?user_id=eq.'+uid)
  req('DELETE','/auth/v1/admin/users/'+uid)
 STATE.unlink(missing_ok=True)
if '--cleanup' in sys.argv:cleanup(json.loads(STATE.read_text()));print('Disposable data removed');sys.exit()
if os.environ.get('MEMORY_BOOK_RENEWAL_TEST_WRITE')!='yes':raise SystemExit('Explicit disposable-test opt-in required')
s={'users':[]}
try:
 for i in range(2):
  email='memory-book-renewal-'+str(uuid.uuid4())+'@example.invalid';password=secrets.token_urlsafe(32)
  u=req('POST','/auth/v1/admin/users',{'email':email,'password':password,'email_confirm':True}).json();s['users'].append(u['id'])
  if i==0:
   s['session']=req('POST','/auth/v1/token?grant_type=password',{'email':email,'password':password}).json()
  STATE.write_text(json.dumps(s));STATE.chmod(0o600)
 owner,other=s['users'];cust={**HEAD,'Authorization':'Bearer '+s['session']['access_token']}
 if not rows('credit_wallets','user_id=eq.'+owner):
  req('POST','/rest/v1/credit_wallets',{'user_id':owner,'balance':100,'purchased_balance':0,'is_test':True})
 else:
  req('PATCH','/rest/v1/credit_wallets?user_id=eq.'+owner,{'balance':100,'purchased_balance':0,'is_test':True})
 offer=rows('memory_book_storage_offers','code=eq.completed_year')[0];price=offer['credits'];assert offer['enabled'] and price>0
 def fixture(days=.25,paid=True):
  b=str(uuid.uuid4());end=(datetime.now(timezone.utc)+timedelta(days=days)).isoformat()
  req('POST','/rest/v1/memory_book_projects',{'id':b,'user_id':owner,'package_code':'mb_5','leaves':5,'internal_pages':10,'video_capacity':2,'credits_spent':0,'status':'completed','purchase_key':'disposable-'+b,'completed_at':datetime.now(timezone.utc).isoformat(),'retention_expires_at':end})
  if paid:req('POST','/rest/v1/memory_book_storage_purchases',{'user_id':owner,'book_id':b,'offer_code':'completed_year','service':'completed','credits':price,'new_expires_at':end,'purchase_key':'disposable-seed-'+b})
  return b,end
 def enable(b,enabled=True,uid=owner,confirm=True,assets=True,code='completed_year',quoted=price,version=None):
  v=version or str(uuid.uuid4());a={'_user':uid,'_book':b,'_enabled':enabled,'_offer':code,'_price':quoted,'_confirm':confirm,'_version':v,'_assets_verified':assets};return rpc('save_memory_book_auto_renewal',a),v
 def renew(b,e,v,assets=True):return rpc('renew_memory_book_storage',{'_book':b,'_cycle':e,'_version':v,'_assets_verified':assets})
 def balance():return rows('credit_wallets','user_id=eq.'+owner)[0]['balance']
 b,e=fixture();check('default OFF',not rows('memory_book_auto_renewals','book_id=eq.'+b))
 check('explicit opt-in required',enable(b,confirm=False)[0]['error']=='consent_required')
 check('owner rechecked',enable(b,uid=other)[0]['error']=='not_found')
 check('unpriced half-year blocked',enable(b,code='completed_half_year',quoted=0)[0]['error']=='offer_unavailable')
 check('physical verification required',enable(b,assets=False)[0]['error']=='assets_unavailable')
 r,v=enable(b);check('customer consent stored',r['ok'] and rows('memory_book_auto_renewals','book_id=eq.'+b)[0]['max_price']==price)
 check('disable leaves purchased date',enable(b,False)[0]['ok'] and rows('memory_book_projects','id=eq.'+b)[0]['retention_expires_at']==e.replace('+00:00','+00:00'))
 check('cancelled cycle cannot charge',renew(b,e,v)['error']=='stale' and balance()==100)
 r,v=enable(b)
 with ThreadPoolExecutor(max_workers=8) as p:out=list(p.map(lambda _:renew(b,e,v),range(8)))
 check('eight concurrent renewals one charged total',sum(x.get('charged',0) for x in out)==price and balance()==100-price)
 check('one matching paid extension',len(rows('memory_book_renewal_cycles','book_id=eq.'+b))==1 and len(rows('memory_book_storage_purchases','book_id=eq.'+b))==2)
 check('repeat cycle no debit',renew(b,e,v)['repeated'] and balance()==100-price)
 check('credit accounting reused',sum(x['amount'] for x in rows('credit_transactions','user_id=eq.'+owner))==-price)
 check('success audit and notice',len(rows('memory_book_renewal_events','book_id=eq.'+b+'&kind=eq.success'))==1 and len(rows('notification_jobs','user_id=eq.'+owner+'&notification_type=eq.memory_book_success'))==1)
 check('next date persisted',rows('memory_book_auto_renewals','book_id=eq.'+b)[0]['next_attempt_at'] is not None)
 for name,a in [('renew_memory_book_storage',{'_book':b,'_cycle':e,'_version':v,'_assets_verified':True}),('save_memory_book_auto_renewal',{'_user':owner,'_book':b,'_enabled':True,'_offer':'completed_year','_price':price,'_confirm':True,'_version':str(uuid.uuid4()),'_assets_verified':True})]:
  check('customer cannot bypass server '+name,not req('POST','/rest/v1/rpc/'+name,a,headers=cust,allow=True).ok)
 secret_read=req('GET','/rest/v1/memory_book_renewal_dispatch_config?select=secret',headers=cust,allow=True)
 check('scheduler secret unreadable',not secret_read.ok or secret_read.json()==[])
 req('PATCH','/rest/v1/credit_wallets?user_id=eq.'+owner,{'balance':0})
 b2,e2=fixture();r,v2=enable(b2);check('insufficient balance preserves date',renew(b2,e2,v2)['error']=='insufficient_credits' and balance()==0 and len(rows('memory_book_storage_purchases','book_id=eq.'+b2))==1)
 check('insufficient notice delivered in app',len(rows('notification_jobs','user_id=eq.'+owner+'&notification_type=eq.memory_book_insufficient_credits'))==1)
 rpc('memory_book_storage_reminders',{});rpc('memory_book_storage_reminders',{})
 check('reminders deduplicated',len(rows('notification_jobs','user_id=eq.'+owner+'&notification_type=eq.memory_book_reminder'))==1)
 nb,ne=fixture(paid=False);check('included-only not eligible',enable(nb)[0]['error']=='paid_storage_required')
 eb,ee=fixture(-1);check('historical expired not enrolled',enable(eb)[0]['error']=='expired')
 req('PATCH','/rest/v1/credit_wallets?user_id=eq.'+owner,{'balance':30})
 ui,ue=fixture(30);s['browser_book']=ui;s['browser_expiry']=ue;s['insufficient_book']=b2
 STATE.write_text(json.dumps(s));STATE.chmod(0o600)
 if '--keep-for-browser' not in sys.argv:cleanup(s)
 print('Live disposable checks complete')
except Exception:
 cleanup(s)
 raise
