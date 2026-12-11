import { render } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { browser } from 'wxt/browser';
import { savePopupPort, submittedKey, type SubmissionDraft } from '../../fill/protocol';
import { sessionStorageKey } from '../../messages';
import { errorMessage, request } from '../../ui/client';
import '../../ui/styles.css';
import './save-login.css';

function SaveLogin({ cardToken, card }: { cardToken?: string; card?: MessagePort }) {
  const [draft, setDraft] = useState<SubmissionDraft>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(false);
  const primary = useRef<HTMLButtonElement>(null);
  function close() {
    if (card) card.postMessage('close');
    else window.close();
  }

  async function cancel() {
    if (cardToken) await request('dismiss-submission', { cardToken }).catch(() => undefined);
    close();
  }

  useEffect(() => {
    let timer: number;
    let closed = false;
    const token = cardToken ?? location.hash.slice(1);
    const port = !card && browser.runtime.connect({ name: savePopupPort });
    const app = document.getElementById('app')!;
    const observer = card && new ResizeObserver(() => card.postMessage(Math.ceil(app.getBoundingClientRect().height)));
    observer?.observe(app);
    function changed(changes: Record<string, Browser.storage.StorageChange>, area: string) {
      if (area !== 'session') return;
      const drafts = changes[submittedKey];
      const containsDraft = (items: unknown) => !!items && typeof items === 'object'
        && Object.values(items).some(item => item?.id === token);
      if ((sessionStorageKey in changes && !changes[sessionStorageKey].newValue)
        || (drafts && containsDraft(drafts.oldValue) && !containsDraft(drafts.newValue))) close();
    }
    if (!card) browser.storage.onChanged.addListener(changed);
    async function load() {
      try {
        const data = await request('submission-draft', { cardToken });
        if (closed) return;
        timer = window.setTimeout(close, Math.max(0, data.expiresAt - Date.now()));
        setDraft(data);
        if (!card) requestAnimationFrame(() => primary.current?.focus());
      } catch (failure) {
        if (closed) return;
        setError(errorMessage(failure));
      }
    }
    void load();
    return () => {
      closed = true;
      if (port) port.disconnect();
      if (!card) browser.storage.onChanged.removeListener(changed);
      observer?.disconnect();
      clearTimeout(timer);
    };
  }, []);

  async function chooseEntry(entryId: string) {
    if (!draft || busy) return;
    setBusy(true);
    setError('');
    try {
      const data = await request('submission-draft', { entryId, cardToken });
      setDraft({ ...draft, entryId: data.entryId, note: data.note, matches: data.matches });
    } catch (failure) { setError(errorMessage(failure)); }
    finally { setBusy(false); }
  }

  async function finish(block = false) {
    if (!draft || busy) return;
    setBusy(true);
    setError('');
    try {
      if (block) await request('block-submission', { cardToken });
      else await request('save-submission', { cardToken, username: draft.username, password: draft.password, note: draft.note,
        entryId: draft.entryId, revision: draft.matches.find(row => row.id === draft.entryId)?.revision });
      close();
    } catch (failure) { setError(errorMessage(failure)); setBusy(false); }
  }

  if (!draft) return <div class="save-pending">
    {error ? <><p role="alert" class="error">{error}</p>
      <button class="quiet" onClick={() => void cancel()}>关闭</button></>
      : <p class="muted" role="status">正在读取登录信息…</p>}
  </div>;
  const host = new URL(draft.origin).host;
  const showFields = !card || editing || draft.matches.length > 1;
  return <form class="save-login" autoComplete="off" onSubmit={event => { event.preventDefault(); void finish(); }}
    onKeyDown={event => {
      if (event.key === 'Escape' && !busy) void cancel();
    }}>
    <header><span class="save-mark"><img src="/keyfold.svg" width="30" height="30" alt="" /></span><div>
      <h1 title={draft.origin}>{host}</h1><small>{card && 'KeyFold · '}{draft.matches.length ? '更新登录密码' : '保存登录密码'}</small>
    </div></header>
    {card && !showFields && <div class="card-account"><span>{draft.username}</span>
      <button type="button" class="quiet" disabled={busy} onClick={() => setEditing(true)}>编辑</button></div>}
    {showFields && <fieldset disabled={busy}>
      {draft.matches.length > 1 && <label>更新条目<select required value={draft.entryId ?? ''} onChange={e => void chooseEntry(e.currentTarget.value)}>
        <option value="" disabled>选择要更新的记录</option>
        {draft.matches.map(row => <option key={row.id} value={row.id}>{row.title}</option>)}
      </select></label>}
      <label>用户名<input required value={draft.username} maxLength={1024} spellcheck={false}
        onInput={e => setDraft({ ...draft, username: e.currentTarget.value })} /></label>
      <label>密码<input required type="password" autoComplete="new-password" value={draft.password} maxLength={64_000}
        onInput={e => setDraft({ ...draft, password: e.currentTarget.value })} /></label>
      <label>备注<textarea rows={1} maxLength={64_000} placeholder="选填" value={draft.note}
        onInput={e => setDraft({ ...draft, note: e.currentTarget.value })} onKeyDown={e => {
          if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); e.currentTarget.form?.requestSubmit(); }
        }} /></label>
    </fieldset>}
    {error && <p class="error small" role="alert">{error}</p>}
    <footer>
      <button ref={primary} class="primary" type="submit" disabled={busy}>{draft.matches.length ? '更新密码' : '保存密码'}</button>
      <button type="button" class="button" disabled={busy} onClick={() => void cancel()}>取消</button>
    </footer>
    {showFields && <button type="button" class="quiet block-site" title={'以后不再提醒保存 ' + host + ' 的登录'} disabled={busy} onClick={() => void finish(true)}>屏蔽网站</button>}
  </form>;
}

const app = document.getElementById('app')!;
if (window === window.top) {
  render(<SaveLogin />, app);
} else {
  function attach(event: MessageEvent) {
    if (event.source !== window.parent || !event.origin.startsWith('https://') || typeof event.data?.cardToken !== 'string' || !event.ports[0]) return;
    window.removeEventListener('message', attach);
    render(<SaveLogin cardToken={event.data.cardToken} card={event.ports[0]} />, app);
  }
  window.addEventListener('message', attach);
}
