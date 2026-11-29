"""Product pricing (Create Card, Live Cards, PVG) on a disposable local PostgreSQL copy of the
deployed functions and table structure — never the connected database.
PRODUCT_PRICING_ISOLATED=yes PP_DB=pp1 python3 tests/run-product-pricing.py
"""
import os, subprocess, uuid, json
from concurrent.futures import ThreadPoolExecutor
if os.environ.get('PRODUCT_PRICING_ISOLATED') != 'yes': raise SystemExit('Explicit isolated-test opt-in required')
DB = os.environ.get('PP_DB', 'pp1')
cmd = ['psql', '-h', '/tmp/pp/socket', '-p', '55440', '-U', 'lovable', '-d', DB, '-X', '-v', 'ON_ERROR_STOP=1', '-At']
def sql(s, uid=None):
    pre = f"SET test.uid='{uid}';" if uid else ''
    r = subprocess.run(cmd, input=pre + s, text=True, capture_output=True)
    if r.returncode: return 'ERROR:' + r.stderr.strip()
    out = [x for x in r.stdout.strip().splitlines() if x != 'SET']
    return out[-1] if out else ''
def j(s, uid=None):
    out = sql(s, uid)
    if out.startswith('ERROR:'): raise AssertionError(out)
    return json.loads(out)
fails = 0
def check(name, ok):
    global fails
    print(('PASS ' if ok else 'FAIL ') + name)
    if not ok: fails += 1

sql("""INSERT INTO public.tariff_settings(product,key,credits) VALUES
 ('create_card','attempt_pack_credits',4),('create_card','attempts_per_pack',3),
 ('live_card','attempt_pack_credits',4),('live_card','attempts_per_pack',3),
 ('live_card','animation_3s',2),('live_card','animation_5s',4),('live_card','animation_7s',6),
 ('live_card','animation_regeneration',2),('live_card','max_regenerations',5),
 ('pvg','scene_pack_credits',5),('pvg','scene_attempts_per_pack',3),('pvg','final_per_second',1),('pvg','final_regeneration',5)
 ON CONFLICT DO NOTHING;
INSERT INTO public.product_retention_settings(product,key) SELECT p,k FROM unnest(ARRAY['create_card','live_card','pvg']) p, unnest(ARRAY['drafts_days','temporary_days','delivered_days','delivery_safety_hours']) k ON CONFLICT DO NOTHING;""")
u = str(uuid.uuid4()); admin = str(uuid.uuid4())
sql(f"INSERT INTO public.credit_wallets(user_id,balance) VALUES('{u}',200);INSERT INTO public.test_admins VALUES('{admin}');")
bal = lambda: int(sql(f"SELECT balance FROM public.credit_wallets WHERE user_id='{u}'"))
tx = lambda: int(sql(f"SELECT count(*) FROM public.credit_transactions WHERE user_id='{u}'"))
def set_price(product, prices, uid=admin):
    return sql(f"SELECT public.admin_save_product_tariffs('{product}','{json.dumps(prices)}'::jsonb)", uid)

# 1 existing prices unchanged
check('starting prices equal the current prices', sql("SELECT string_agg(product||'.'||key||'='||credits, ',' ORDER BY product,key) FROM public.tariff_settings") ==
  'create_card.attempt_pack_credits=4,create_card.attempts_per_pack=3,live_card.animation_3s=2,live_card.animation_5s=4,live_card.animation_7s=6,live_card.animation_regeneration=2,live_card.attempt_pack_credits=4,live_card.attempts_per_pack=3,live_card.max_regenerations=5,pvg.final_per_second=1,pvg.final_regeneration=5,pvg.scene_attempts_per_pack=3,pvg.scene_pack_credits=5')

# Admin access
check('customer cannot change prices', set_price('create_card', {'attempt_pack_credits': 1}, u).startswith('ERROR') and sql("SELECT credits FROM public.tariff_settings WHERE product='create_card' AND key='attempt_pack_credits'") == '4')
check('anonymous cannot change prices', set_price('create_card', {'attempt_pack_credits': 1}, '').startswith('ERROR'))
check('negative price rejected', set_price('create_card', {'attempt_pack_credits': -1}).startswith('ERROR'))
check('zero paid price rejected', set_price('live_card', {'animation_3s': 0}).startswith('ERROR'))
check('fractional price rejected', set_price('pvg', {'final_per_second': 1.5}).startswith('ERROR'))
check('unknown key rejected', set_price('pvg', {'scene_sounds': 3}).startswith('ERROR'))
check('Memory Book keys cannot be changed here', set_price('memory_book', {'package_mb_5': 1}).startswith('ERROR'))

# Create Card
s1 = 'card-' + uuid.uuid4().hex[:6]
b0, t0 = bal(), tx()
r = j(f"SELECT public.buy_card_attempt_pack('{u}','{s1}',4,3,true)")
check('Create Card pack charged 4', r['ok'] and r['charged'] == 4 and bal() == b0 - 4 and tx() == t0 + 1)
with ThreadPoolExecutor(max_workers=6) as p:
    out = list(p.map(lambda _: j(f"SELECT public.buy_card_attempt_pack('{u}','{s1}',4,3,false)"), range(6)))
check('double-click while attempts remain charges nothing', sum(x.get('charged', 0) for x in out) == 0 and bal() == b0 - 4)
check('admin saves new Create Card price/quantity', set_price('create_card', {'attempt_pack_credits': 6, 'attempts_per_pack': 5}) == '')
check('existing entitlement unchanged after quantity change', sql(f"SELECT paid_attempts||'/'||paid_credits FROM public.user_card_attempt_sessions WHERE session_key='{s1}'") == '3/4')
for _ in range(3): j(f"SELECT public.consume_card_attempt('{u}','{s1}',NULL,5,1)")
check('only the 3 purchased attempts can be used', j(f"SELECT public.consume_card_attempt('{u}','{s1}',NULL,5,1)")['ok'] is False)
b1 = bal()
r = j(f"SELECT public.buy_card_attempt_pack('{u}','{s1}',4,3,false)")
check('outdated quote rejected with new price', r['error'] == 'price_changed' and r['price'] == 6 and r['attempts'] == 5 and bal() == b1)
r = j(f"SELECT public.buy_card_attempt_pack('{u}','{s1}',6,5,false)")
check('renewed confirmation charges new price', r['ok'] and r['charged'] == 6 and bal() == b1 - 6 and sql(f"SELECT paid_attempts||'/'||paid_credits FROM public.user_card_attempt_sessions WHERE session_key='{s1}'") == '8/10')
check('transaction records the price and quantity', sql(f"SELECT metadata->>'price'||'/'||(metadata->>'attempts') FROM public.credit_transactions WHERE user_id='{u}' ORDER BY created_at DESC LIMIT 1") == '6/5')
set_price('create_card', {'attempt_pack_credits': 4, 'attempts_per_pack': 3})

# Live Cards image packs
s2 = 'live-' + uuid.uuid4().hex[:6]; b2 = bal()
with ThreadPoolExecutor(max_workers=8) as p:
    out = list(p.map(lambda _: j(f"SELECT public.buy_live_card_attempt_pack('{u}','{s2}',4,3)"), range(8)))
check('Live Card image pack: 8 parallel clicks = one charge', sum(x.get('charged', 0) for x in out) == 4 and bal() == b2 - 4)
set_price('live_card', {'attempts_per_pack': 4, 'attempt_pack_credits': 5})
check('Live entitlement keeps 3 attempts', sql(f"SELECT paid_attempts FROM public.live_card_attempt_sessions WHERE session_key='{s2}'") == '3')
for _ in range(3): j(f"SELECT public.consume_live_card_attempt('{u}','{s2}',4)")
check('Live 4th attempt blocked', j(f"SELECT public.consume_live_card_attempt('{u}','{s2}',4)")['ok'] is False)
check('Live old quote rejected', j(f"SELECT public.buy_live_card_attempt_pack('{u}','{s2}',4,3)")['error'] == 'price_changed')
b3 = bal()
check('Live new pack at new price', j(f"SELECT public.buy_live_card_attempt_pack('{u}','{s2}',5,4)")['charged'] == 5 and bal() == b3 - 5)
set_price('live_card', {'attempts_per_pack': 3, 'attempt_pack_credits': 4})

# Live animations
for sec, price in ((3, 2), (5, 4), (7, 6)):
    b = bal(); r = j(f"SELECT public.charge_live_card_animation_priced('{u}',{sec},false,{price})")
    check(f'Live first animation {sec}s = {price}', r['ok'] and bal() == b - price)
b = bal(); r = j(f"SELECT public.charge_live_card_animation_priced('{u}',5,true,2)")
check('Live regeneration = 2', r['ok'] and bal() == b - 2)
check('unsupported 4s length rejected', j(f"SELECT public.charge_live_card_animation_priced('{u}',4,false,4)")['error'] == 'invalid_duration')
set_price('live_card', {'animation_5s': 9})
b = bal()
check('Live animation stale quote rejected', j(f"SELECT public.charge_live_card_animation_priced('{u}',5,false,4)")['error'] == 'price_changed' and bal() == b)
r = j(f"SELECT public.charge_live_card_animation_priced('{u}',5,false,9)")
check('Live animation new price', r['ok'] and bal() == b - 9)
ref = j(f"SELECT public.refund_live_card_charge('{u}','{r['charge_id']}','test')")
check('Live failure refund returns the recorded charge once', bal() == b and j(f"SELECT public.refund_live_card_charge('{u}','{r['charge_id']}','test')").get('refunded', 0) in (0, None))
set_price('live_card', {'animation_5s': 4})

# PVG
p_id = str(uuid.uuid4()); person = str(uuid.uuid4()); scene = str(uuid.uuid4())
sql(f"INSERT INTO public.pvg_projects(id,user_id,video_duration_seconds) VALUES('{p_id}','{u}',10);")
b = bal()
with ThreadPoolExecutor(max_workers=6) as p:
    out = list(p.map(lambda _: j(f"SELECT public.buy_pvg_scene_pack('{u}','{p_id}',5)"), range(6)))
check('PVG scene pack: parallel clicks = one charge of 5', sum(x.get('charged', 0) for x in out) == 5 and bal() == b - 5)
set_price('pvg', {'scene_attempts_per_pack': 6, 'scene_pack_credits': 7})
check('PVG scene entitlement keeps 3', sql(f"SELECT scene_paid_attempts||'/'||scene_paid_credits FROM public.pvg_projects WHERE id='{p_id}'") == '3/5')
set_price('pvg', {'scene_attempts_per_pack': 3, 'scene_pack_credits': 5})
sql(f"INSERT INTO public.pvg_people(id,project_id,user_id,role) VALUES('{person}','{p_id}','{u}','speaker');INSERT INTO public.pvg_scenes(id,project_id,user_id,status) VALUES('{scene}','{p_id}','{u}','ready');")
snap = json.dumps({'scene_id': scene, 'speaker_id': person, 'route': 'person', 'duration': 10, 'prompt': 'x', 'audioUrl': 'a', 'imageUrl': 'i', 'seed': 1, 'audioSeconds': 9})
check('PVG final price in DB 10s = 10', sql("SELECT public.pvg_final_price(10,false)") == '10' and sql("SELECT public.pvg_final_price(5,true)") == '5')
b = bal()
check('PVG purchase without confirmed price refused', j(f"SELECT public.purchase_pvg_final_video('{u}','{p_id}',NULL,'{snap}'::jsonb)")['error'] == 'price_changed' and bal() == b)
set_price('pvg', {'final_per_second': 2})
r = j(f"SELECT public.purchase_pvg_final_video('{u}','{p_id}',NULL,'{snap}'::jsonb,10)")
check('PVG stale per-second quote rejected, shows 20', r['error'] == 'price_changed' and r['price'] == 20 and bal() == b)
with ThreadPoolExecutor(max_workers=6) as p:
    out = list(p.map(lambda _: j(f"SELECT public.purchase_pvg_final_video('{u}','{p_id}',NULL,'{snap}'::jsonb,20)"), range(6)))
vid = next(x['video_id'] for x in out if x.get('ok'))
check('PVG per-second price charged atomically once', bal() == b - 20 and sql(f"SELECT count(*) FROM public.pvg_videos WHERE project_id='{p_id}'") == '1' and sql(f"SELECT credits_charged FROM public.pvg_videos WHERE id='{vid}'") == '20')
set_price('pvg', {'final_per_second': 1})
check('earlier purchase not recalculated', sql(f"SELECT credits_charged FROM public.pvg_videos WHERE id='{vid}'") == '20')
sql(f"UPDATE public.pvg_videos SET status='ready' WHERE id='{vid}'")
b = bal()
r = j(f"SELECT public.purchase_pvg_final_video('{u}','{p_id}','{vid}','{snap}'::jsonb,5)")
check('PVG repeated video at regeneration price 5', r.get('ok') and bal() == b - 5)
vid2 = r['video_id']
sql(f"UPDATE public.pvg_videos SET status='failed' WHERE id='{vid2}'")
rf = sql(f"SELECT public.refund_pvg_video_credits('{vid2}','test')")
check('PVG failure refund returns the recorded 5', bal() == b, ) if not rf.startswith('ERROR') else check('PVG failure refund (signature differs: ' + rf[:80] + ')', False)

# Retention
check('retention: customer cannot save', sql("SELECT public.admin_save_product_retention('pvg','{\"drafts_days\":5}'::jsonb)", u).startswith('ERROR'))
check('retention: admin saves values', sql("SELECT public.admin_save_product_retention('pvg','{\"drafts_days\":30,\"delivery_safety_hours\":48}'::jsonb)", admin) == '' and sql("SELECT value FROM public.product_retention_settings WHERE product='pvg' AND key='drafts_days'") == '30')
check('retention: out of range rejected', sql("SELECT public.admin_save_product_retention('pvg','{\"delivery_safety_hours\":5000}'::jsonb)", admin).startswith('ERROR'))
check('retention: can be cleared', sql("SELECT public.admin_save_product_retention('pvg','{\"drafts_days\":null}'::jsonb)", admin) == '' and sql("SELECT value IS NULL FROM public.product_retention_settings WHERE product='pvg' AND key='drafts_days'") == 't')
check('retention: never marked enforced', sql("UPDATE public.product_retention_settings SET enforced=true").startswith('ERROR'))
check('audit rows written for every admin change', int(sql("SELECT count(*) FROM public.admin_audit_log WHERE action IN ('product.tariffs_updated','product.retention_updated')")) >= 12)
sql("GRANT ALL ON ALL TABLES IN SCHEMA public TO authenticated; GRANT USAGE ON SCHEMA auth TO authenticated; CREATE POLICY t1 ON public.user_card_attempt_sessions FOR ALL TO authenticated USING (true); CREATE POLICY t2 ON public.pvg_projects FOR ALL TO authenticated USING (true);")
check('customer session cannot raise its own paid attempts', sql(f"SET ROLE authenticated; UPDATE public.user_card_attempt_sessions SET paid_attempts=99 WHERE session_key='{s1}'", u).startswith('ERROR') and sql(f"SELECT paid_attempts FROM public.user_card_attempt_sessions WHERE session_key='{s1}'") == '8')
check('customer session cannot raise PVG scene attempts', sql(f"SET ROLE authenticated; UPDATE public.pvg_projects SET scene_paid_attempts=99 WHERE id='{p_id}'", u).startswith('ERROR'))
print('FAILED' if fails else 'ALL PASSED', fails)
