import { useEffect, useState } from 'react';
import { useServerFn } from '@tanstack/react-start';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useI18n } from '@/lib/i18n';
import { getFirstFreeProtection, saveFirstFreeProtection } from '@/lib/entitlements/protection.functions';
import { protectionSettingsSchema } from '@/lib/entitlements/protection';
import { protectionCopy } from '@/lib/entitlements/protection-copy';
import { firstFreeErrorKey } from '@/lib/entitlements/first-free';

export function FirstFreeProtectionControls() {
  const { lang, t } = useI18n();
  const L = protectionCopy(lang);
  const read = useServerFn(getFirstFreeProtection);
  const save = useServerFn(saveFirstFreeProtection);
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: ['admin-first-free-protection'], queryFn: () => read() });
  const [unlimited, setUnlimited] = useState(true);
  const [daily, setDaily] = useState('');
  const [ip, setIp] = useState('0');
  const [windowMinutes, setWindowMinutes] = useState('60');
  const [captcha, setCaptcha] = useState(false);
  const [ipOn, setIpOn] = useState(false);
  const [block, setBlock] = useState('60');
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  useEffect(() => {
    if (!query.data) return;
    setUnlimited(query.data.dailyLimit === null);
    setDaily(query.data.dailyLimit === null ? '' : String(query.data.dailyLimit));
    setIp(String(query.data.ipLimit));
    setWindowMinutes(String(query.data.ipWindowMinutes));
    setCaptcha(query.data.captchaEnabled);
    setIpOn(query.data.ipEnforced);
    setBlock(String(query.data.ipBlockMinutes));
  }, [query.data]);
  const mutation = useMutation({ mutationFn: save, onSuccess: async () => {
    setNote(L('saved')); setReason('');
    await queryClient.invalidateQueries({ queryKey: ['admin-first-free-protection'] });
    await queryClient.invalidateQueries({ queryKey: ['first-free-status'] });
  }, onError: (error) => setNote(t(firstFreeErrorKey(error.message))) });
  const inputClass = 'mt-1 w-full rounded-xl border border-border bg-background px-3 py-2';
  return <div className="mt-6 border-t border-border/60 pt-4">
    <h3 className="font-semibold">{L('title')}</h3>
    {query.error ? <p role="alert">{t(firstFreeErrorKey(query.error.message))}</p> : null}
    {!query.data ? <button type="button" onClick={() => void query.refetch()}>{L('refresh')}</button> : <>
      <div className="my-3 grid gap-2 sm:grid-cols-3">
        {(['accepted','rejected','remaining'] as const).map(key => <div key={key} className="rounded-xl border border-border p-3">
          <div className="text-sm text-muted-foreground">{L(key)}</div>
          <div className="text-lg font-semibold">{query.data[key] ?? L('unlimited')}</div>
        </div>)}
      </div>
      <p className="text-xs text-muted-foreground">{query.data.day} UTC. {L('stats')}</p>
      <form className="mt-4 grid gap-3 sm:grid-cols-2" onSubmit={event => {
        event.preventDefault();
        const parsed = protectionSettingsSchema.safeParse({ dailyLimit: unlimited ? null : (daily.trim() ? Number(daily) : NaN), ipLimit: ip.trim() ? Number(ip) : NaN, ipEnabled: ipOn, ipWindowMinutes: Number(windowMinutes), ipBlockMinutes: Number(block), captchaEnabled: captcha, reason });
        if (!parsed.success) { setNote(L('invalid')); return; }
        setNote(''); mutation.mutate({ data: parsed.data });
      }}>
        <label className="text-sm">{L('daily')}<input type="number" min={0} max={1000000} step={1} value={daily} disabled={unlimited || mutation.isPending} onChange={e => setDaily(e.target.value)} className={inputClass}/></label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={unlimited} disabled={mutation.isPending} onChange={e => setUnlimited(e.target.checked)}/>{L('unlimited')}</label>
        <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" role="switch" aria-checked={ipOn} checked={ipOn} disabled={mutation.isPending || (!query.data.ipReady && !ipOn)} onChange={e => setIpOn(e.target.checked)}/>{L('ipSwitch')}</label>
        <label className="text-sm">{L('ip')}<input type="number" min={0} max={10000} step={1} value={ip} disabled={mutation.isPending} onChange={e => setIp(e.target.value)} className={inputClass}/></label>
        <label className="text-sm">{L('window')}<input type="number" min={1} max={1440} step={1} value={windowMinutes} disabled={mutation.isPending} onChange={e => setWindowMinutes(e.target.value)} className={inputClass}/></label>
        <label className="text-sm">{L('ipBlock')}<input type="number" min={1} max={1440} step={1} value={block} disabled={mutation.isPending} onChange={e => setBlock(e.target.value)} className={inputClass}/></label>
        <div className="text-sm">{L('ipRestricted')}<div className="mt-1 text-lg font-semibold">{query.data.ipEnforced ? query.data.ipRestricted : '—'}</div></div>
        <p className="text-xs text-muted-foreground sm:col-span-2">{L('ipNote')}</p>
        {!query.data.ipReady ? <p role="note" className="text-xs font-medium sm:col-span-2">{L(query.data.ipEnforced ? 'ipBroken' : 'ipLocked')}</p> : null}
        <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" role="switch" aria-checked={captcha} checked={captcha} disabled={mutation.isPending || (!query.data.captchaReady && !captcha)} onChange={e => setCaptcha(e.target.checked)}/>{L('captcha')}</label>
        <p className="text-xs text-muted-foreground sm:col-span-2">{L('captchaNote')}</p>
        {!query.data.captchaReady ? <p role="note" className="text-xs font-medium sm:col-span-2">{L(query.data.captchaEnabled ? 'captchaBroken' : 'captchaLocked')}</p> : null}
        <label className="text-sm sm:col-span-2">{L('reason')}<input value={reason} minLength={3} maxLength={500} required disabled={mutation.isPending} onChange={e => setReason(e.target.value)} className={inputClass}/></label>
        <div className="flex flex-wrap gap-2 sm:col-span-2">
          <button type="submit" disabled={mutation.isPending || reason.trim().length < 3} className="rounded-xl bg-gold-gradient px-4 py-2 text-sm text-primary-foreground disabled:opacity-50">{L('save')}</button>
          <button type="button" disabled={query.isFetching || mutation.isPending} onClick={() => void query.refetch()} className="rounded-xl border border-border px-4 py-2 text-sm disabled:opacity-50">{L('refresh')}</button>
        </div>
      </form>
    </>}
    {note ? <p role="status" className="mt-3 text-sm">{note}</p> : null}
  </div>;
}
