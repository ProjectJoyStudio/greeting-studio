"""Verify scheduler auth without customer mutation. Refuses any due customer book.
MEMORY_BOOK_SCHEDULER_TEST=yes python3 tests/memory_book_renewal_scheduler.py
"""
import os,requests
if os.environ.get('MEMORY_BOOK_SCHEDULER_TEST')!='yes':raise SystemExit('Explicit scheduler test opt-in required')
base=os.environ['SUPABASE_URL'];key=os.environ['SUPABASE_SERVICE_ROLE_KEY'];h={'apikey':key,'Authorization':'Bearer '+key}
r=requests.get(base+'/rest/v1/memory_book_auto_renewals?enabled=eq.true&next_attempt_at=not.is.null&select=book_id',headers=h,timeout=40)
assert r.ok and r.json()==[],'Refuse processor test while books have active renewal work'
url='http://localhost:8080/api/public/memory-book-storage-renewal'
for token in [None,'wrong',os.environ['SUPABASE_PUBLISHABLE_KEY']]:
 r=requests.post(url,headers={'Authorization':'Bearer '+token} if token else {},timeout=45)
 assert r.status_code==401
print('PASS absent/incorrect/public-key authorization rejected')
r=requests.post(url,headers={'Authorization':'Bearer '+os.environ['LOVABLE_CRON_SECRET']},timeout=45)
assert r.status_code==200 and r.json()['checked']==0
print('PASS managed private credential accepted; empty queue, no billing')
