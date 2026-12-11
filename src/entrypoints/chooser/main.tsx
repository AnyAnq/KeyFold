import { render } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { browser } from 'wxt/browser';
import { chooserChannel, chooserSizeMessage, chooserTokenMessage, type Choices } from '../../fill/protocol';
import { sessionStorageKey, type Reply } from '../../messages';
import { errorMessage } from '../../ui/client';
import { AccountMark, Icon } from '../../ui/action-row';
import { Brand } from '../../ui/vault-access';
import { defaultPasswordOptions, PasswordRules } from '../../ui/password-rules';
import '../../ui/styles.css';

function Chooser() {
  const params = new URLSearchParams(location.search);
  const keyboard = params.has('keyboard');
  const explicit = keyboard || params.has('button');
  const [token, setToken] = useState('');
  const [choices, setChoices] = useState<Choices>();
  const [error, setError] = useState('');
  const [selected, setSelected] = useState(0);
  const [busy, setBusy] = useState(false);
  const [options, setOptions] = useState(defaultPasswordOptions);
  const card = useRef<HTMLElement>(null);

  async function send(type: string, id?: string): Promise<Choices | null> {
    const result: Reply<Choices | null> | undefined = await browser.runtime.sendMessage({ channel: chooserChannel, type, token, id,
      ...(type === 'generate' && { options }) });
    if (!result) throw new Error('请在登录字段重新打开 KeyFold。');
    if (!result.ok) throw new Error(result.error);
    return result.data;
  }

  function reload() {
    void send('choices').then((result) => { if (result) setChoices(result); setError(''); }, (failure: unknown) => {
      setChoices(undefined);
      setError(errorMessage(failure));
    });
  }

  useLayoutEffect(() => {
    const initialize = (event: MessageEvent) => {
      if (event.source !== window.parent || !event.origin.startsWith('https://')
        || event.data?.type !== chooserTokenMessage || typeof event.data.token !== 'string' || event.data.token.length !== 36) return;
      setToken(event.data.token);
      window.removeEventListener('message', initialize);
    };
    window.addEventListener('message', initialize);
    return () => window.removeEventListener('message', initialize);
  }, []);

  useLayoutEffect(() => {
    if (!token) return;
    reload();
    const update = (changes: Record<string, unknown>, area: string) => {
      if (area === 'session' && sessionStorageKey in changes) {
        setChoices(undefined);
        reload();
      }
    };
    browser.storage.onChanged.addListener(update);
    return () => browser.storage.onChanged.removeListener(update);
  }, [token]);

  useLayoutEffect(() => {
    if (!card.current || (!choices && !error)) return;
    if (!explicit && !error && choices && (choices.state === 'locked' || choices.use === 'login' && !choices.items.length)) {
      void send('close').catch((failure: unknown) => setError(errorMessage(failure)));
      return;
    }
    const element = card.current;
    const resize = () => window.parent.postMessage({ type: chooserSizeMessage, height: element.getBoundingClientRect().height }, '*');
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(element);
    return () => observer.disconnect();
  }, [choices, error, explicit]);
  useEffect(() => {
    if (keyboard && choices) {
      const first = card.current?.querySelector<HTMLButtonElement>('#candidate-0, .primary') ?? card.current?.querySelector<HTMLButtonElement>('.quiet');
      first?.focus({ preventScroll: true });
    }
  }, [keyboard, choices]);

  async function act(type: string, id?: string) {
    setError('');
    setBusy(true);
    try { await send(type, id); }
    catch (failure) { setError(errorMessage(failure)); }
    finally { setBusy(false); }
  }

  return <main ref={card} class="chooser-card" aria-label="KeyFold 本站选项" onKeyDown={(event) => {
    if (!event.isTrusted) return;
    if (event.key === 'Escape') { event.preventDefault(); void act('close'); }
    const list = choices?.items;
    if (!list?.length || !['ArrowDown', 'ArrowUp'].includes(event.key)) return;
    event.preventDefault();
    const next = (selected + (event.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length;
    setSelected(next);
    document.getElementById(`candidate-${next}`)?.focus();
  }}>
    <header class="chooser-head"><Brand />
      {choices && <span class="chooser-host" title={choices.origin}>{new URL(choices.origin).host}</span>}
      <button type="button" class="quiet" aria-label="关闭候选" title="关闭候选" onClick={(event) => { if (event.isTrusted) void act('close'); }}><Icon name="close" /></button>
    </header>
    <div class="chooser-content">
    {error && <p class="error" role="alert">{error}</p>}
    {!choices && !error && <p class="muted" role="status">正在检查本站…</p>}
    {choices?.state === 'locked' && <button type="button" class="primary" disabled={busy} onClick={(event) => { if (event.isTrusted) void act('unlock'); }}>打开扩展解锁</button>}
    {choices?.state === 'open' && choices.use === 'generate' && <form class="stack" onSubmit={event => {
      event.preventDefault();
      if (event.isTrusted && !busy) void act('generate');
    }}>
      <PasswordRules options={options} onChange={setOptions} />
      <button type="submit" class="primary" disabled={busy}>生成并填入新密码</button>
    </form>}
    {choices?.state === 'open' && choices.use === 'login' && <>
      {!choices.items.length && <p class="muted">没有可用于此表单的账号。</p>}
      {!!choices.items.length && <div class="chooser-items">{choices.items.map((entry, index) => <button key={entry.id} type="button" class="candidate" id={`candidate-${index}`} disabled={busy}
        onFocus={() => setSelected(index)} onClick={(event) => { if (event.isTrusted) void act('apply', entry.id); }}>
        <AccountMark value={entry.username || entry.title} />
        <span class="account-text"><strong>{entry.username || entry.title}</strong>{entry.username && entry.title !== entry.username && <small>{entry.title}</small>}</span>
        <Icon name="fill" />
      </button>)}</div>}
      {explicit && <button type="button" class="quiet" disabled={busy} onClick={event => { if (event.isTrusted) void act('add'); }}>
        <Icon name="plus" />添加登录
      </button>}
    </>}
    </div>
  </main>;
}

render(<Chooser />, document.getElementById('app')!);
