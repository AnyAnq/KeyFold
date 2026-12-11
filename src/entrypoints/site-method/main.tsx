import { render } from 'preact';
import { useState } from 'preact/hooks';
import { browser } from 'wxt/browser';
import type { Reply } from '../../messages';
import { methodChannel, methodRefreshKey, type MethodCard } from '../../methods/protocol';
import { sessionStorageKey } from '../../messages';
import { TagFields } from '../../ui/site-method';
import { methodUpgradeNotice, type LoginTag } from '../../vault/model';
import '../../ui/styles.css';
import '../save-login/save-login.css';

function Card({ data, act }: { data: MethodCard; act: (type: string, value?: LoginTag) => Promise<unknown> }) {
  const [tag, setTag] = useState<LoginTag>({ method: data.candidate ?? '', remark: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function finish(type: string) {
    setBusy(true);
    try { await act(type, type === 'save' ? tag : undefined); }
    catch (failure) { setError(failure instanceof Error ? failure.message : '请重试。'); setBusy(false); }
  }
  return <form class="save-login stack" onSubmit={e => { e.preventDefault(); void finish('save'); }}>
    <small class="muted">KeyFold · {new URL(data.origin).host}</small>
    <strong>{data.prompt ? '记录这次登录方式？' : '上次使用 ' + [data.tag?.method, data.tag?.remark].filter(Boolean).join(' · ')}</strong>
    {data.prompt && <><TagFields tag={tag} onChange={setTag} />
      {data.upgrade && <small class="muted">{methodUpgradeNotice}</small>}</>}
    {error && <p class="error" role="alert">{error}</p>}
    <div class="cluster">{data.prompt && <button type="submit" class="primary" disabled={busy}>保存登录方式</button>}
      <button type="button" class="quiet" disabled={busy} onClick={() => void finish('dismiss')}>{data.prompt ? '忽略' : '关闭'}</button>
    </div></form>;
}

if (window !== window.top) {
  const attach = (event: MessageEvent) => {
    if (event.source !== window.parent || !event.origin.startsWith('https://') || typeof event.data?.cardToken !== 'string' || !event.ports[0]) return;
    window.removeEventListener('message', attach);
    const port = event.ports[0], token = event.data.cardToken;
    const app = document.getElementById('app')!;
    new ResizeObserver(() => port.postMessage(Math.ceil(app.getBoundingClientRect().height))).observe(app);
    async function act(type: string, value?: LoginTag) {
      const reply: Reply<MethodCard | null> = await browser.runtime.sendMessage({ channel: methodChannel, type, token, value });
      if (!reply?.ok) throw new Error(reply?.error ?? '登录方式提醒已结束。');
      if (type !== 'read') port.postMessage('close');
      return reply.data;
    }
    void act('read').then(data => { if (data) render(<Card data={data} act={act} />, app); })
      .catch(() => port.postMessage('close'));
    browser.storage.onChanged.addListener((changes, area) => {
      if (area !== 'session') return;
      if (changes[sessionStorageKey] && !changes[sessionStorageKey].newValue) { render(null, app); port.postMessage('close'); }
      else if (methodRefreshKey in changes) void act('read').catch(() => { render(null, app); port.postMessage('close'); });
    });
  };
  window.addEventListener('message', attach);
}
