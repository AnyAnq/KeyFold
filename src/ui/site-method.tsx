import { useEffect, useState } from 'preact/hooks';
import { browser } from 'wxt/browser';
import { methodRefreshKey } from '../methods/protocol';
import { methodOptions, methodUpgradeNotice, type LoginTag } from '../vault/model';
import type { MethodState } from '../vault/site-methods';
import { request, errorMessage } from './client';

type MethodChange = { enabled?: boolean; tag?: LoginTag | null };

export function TagFields({ tag, onChange }: { tag: LoginTag; onChange: (tag: LoginTag) => void }) {
  return <>
    <label>登录方式<input required maxLength={80} list="site-method-options" value={tag.method}
      placeholder="选择或输入登录方式" onInput={e => onChange({ ...tag, method: e.currentTarget.value })} />
      <datalist id="site-method-options">{methodOptions.map(value => <option key={value} value={value} />)}</datalist></label>
    <label>账号备注（可选）<input maxLength={240} value={tag.remark} placeholder="例如：工作号"
      onInput={e => onChange({ ...tag, remark: e.currentTarget.value })} /></label>
  </>;
}

export function SiteMethodControl({ origin }: { origin?: string }) {
  const [state, setState] = useState<MethodState>();
  const [draft, setDraft] = useState<LoginTag>();
  const [removing, setRemoving] = useState(false);
  const [pending, setPending] = useState<MethodChange>();
  const busy = pending !== undefined;
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    async function load() {
      try {
        const value = await request('method-state', { origin });
        if (!value) { if (live) setState(undefined); return; }
        if (live) setState(old => {
          if (old && (old.revision !== value.revision || old.vaultId !== value.vaultId)) { setDraft(undefined); setRemoving(false); }
          return value;
        });
      } catch (failure) { if (live) setError(errorMessage(failure)); }
    }
    void load();
    const update = (changes: Record<string, unknown>, area: string) => { if (area === 'session' && methodRefreshKey in changes) void load(); };
    browser.storage.onChanged.addListener(update);
    return () => { live = false; browser.storage.onChanged.removeListener(update); };
  }, [origin]);
  async function save(change: MethodChange) {
    if (!state) return;
    setPending(change); setError('');
    try {
      setState(await request('method-write', { origin, vaultId: state.vaultId, revision: state.revision, ...change }));
      setDraft(undefined); setRemoving(false);
    } catch (failure) { setError(errorMessage(failure)); }
    finally { setPending(undefined); }
  }
  const feedback = error && <p class="error small" role="alert">{error}</p>;
  if (!state) return feedback || null;
  if (!origin) return <div><label class="check"><input type="checkbox" checked={pending?.enabled ?? state.enabled} disabled={busy}
    onChange={e => void save({ enabled: e.currentTarget.checked })} /><span><strong>网站登录方式提醒</strong><br />
    <small class="muted">在登录页显示上次使用的方式和备注。扫码或授权后的询问遵循密码保存提醒与本站屏蔽设置。此开关随密码库同步。</small></span></label>
    {state.upgrade && <small class="muted">{methodUpgradeNotice}</small>}{feedback}</div>;
  if (draft) return <form class="stack" autoComplete="off" onSubmit={e => { e.preventDefault(); void save({ tag: draft }); }}>
    <TagFields tag={draft} onChange={setDraft} />
    {state.upgrade && <small class="muted">{methodUpgradeNotice}</small>}
    {feedback}<div class="cluster"><button class="primary" disabled={busy}>保存登录方式</button>
      <button type="button" class="quiet" onClick={() => setDraft(undefined)}>取消</button></div></form>;
  return <div class="site-method-row">
    <span class="small">{state.tag ? [state.tag.method, state.tag.remark].filter(Boolean).join(' · ') : '登录方式'}</span>
    {removing ? <div class="cluster"><span>移除本站登录方式？</span>
      <button class="button danger" disabled={busy} onClick={() => void save({ tag: null })}>确认移除</button>
      <button class="quiet" onClick={() => setRemoving(false)}>取消</button></div>
    : <div class="cluster"><button class="quiet" onClick={() => { setError(''); setDraft(state.tag ?? { method: '', remark: '' }); }}>
        {state.tag ? '修改登录方式' : '记录登录方式'}</button>
      {state.tag && <button class="quiet" onClick={() => setRemoving(true)}>移除登录方式</button>}</div>}
    {feedback}</div>;
}
