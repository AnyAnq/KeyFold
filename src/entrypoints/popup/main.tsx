import { render } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { browser } from 'wxt/browser';
import type { VaultStatus } from '../../messages';
import { errorMessage, request, useVaultStatus } from '../../ui/client';
import { Brand, LockedVault } from '../../ui/vault-access';
import { CloudPanel } from '../../ui/cloud-panel';
import { DataPanel } from '../../ui/data-panel';
import { SecurityPanel } from '../../ui/security-panel';
import { Icon } from '../../ui/action-row';
import { Entries } from '../../ui/entries/entries';
import { AccessHome } from '../../ui/access-home';
import '../../ui/styles.css';
import '../../ui/entries/entries.css';
import './popup.css';

const sections = [
  { view: 'vault', title: '密码库', icon: 'vault' },
  { view: 'data', title: '数据管理', icon: 'folder' },
  { view: 'cloud', title: '云同步', icon: 'cloud' },
  { view: 'security', title: '安全', icon: 'shield' },
] as const;
type View = typeof sections[number]['view'];

function Popup() {
  const { status, setStatus, error, refresh } = useVaultStatus();
  const [view, setView] = useState<View>('vault');
  const [notice, setNotice] = useState('');
  const main = useRef<HTMLElement>(null);
  const state = status?.state;

  useLayoutEffect(() => {
    if (main.current) main.current.scrollTop = 0;
  }, [view, state]);

  useEffect(() => {
    if (state === 'locked') setView('vault');
  }, [state]);

  async function lock() {
    setStatus({ state: 'locked', pinOnly: status?.state === 'open' && status.pinOnly });
    setView('vault');
    setNotice('');
    try { await request('lock'); refresh(); }
    catch (failure) { setNotice(errorMessage(failure)); refresh(); }
  }

  function vaultChanged(message: string, restored?: VaultStatus) {
    setNotice(message);
    if (restored) {
      setStatus(restored);
      if (state === 'new' && restored.state === 'open') setView('cloud');
    } else {
      setStatus({ state: 'locked' });
      setView('vault');
      refresh();
    }
  }

  function navigate(next: View) {
    setNotice('');
    setView(next);
    if (next !== 'vault') main.current?.focus({ preventScroll: true });
  }

  return <>
    <header class="topbar">
      <Brand />
      <div class="cluster">
        <a class="quiet" href={browser.runtime.getURL('/generator.html')} target="_blank" rel="noopener">密码生成器</a>
        {state === 'open' && <button type="button" class="quiet lock-action" onClick={() => void lock()}>
          <Icon name="lock" />锁定
        </button>}
      </div>
    </header>
    <main ref={main} class="popup-content" tabIndex={-1}>
      {error && <p class="error" role="alert">{error}</p>}
      {notice && <p class="message" role="status">{notice}</p>}
      {!status && !error && <p class="muted" role="status">正在打开密码库…</p>}
      {state === 'open' && <div class="vault-pane" hidden={view !== 'vault'}>
        <Entries active={view === 'vault'} />
      </div>}
      {status?.state === 'open' && view === 'data' && <DataPanel pinOnly={!!status.pinOnly} onVaultChanged={vaultChanged} />}
      {status?.state === 'open' && view === 'cloud' && <CloudPanel empty={false} onVaultChanged={vaultChanged} onSetPassword={status.pinOnly ? () => navigate('security') : undefined} />}
      {status?.state === 'open' && view === 'security' && <SecurityPanel pinOnly={!!status.pinOnly} lockPolicy={status.lockPolicy} onStatus={setStatus} onVaultChanged={vaultChanged} />}
      {status?.state === 'locked' && <LockedVault status={status} onStatus={setStatus} />}
      {status?.state === 'new' && <AccessHome onVaultChanged={vaultChanged} onOpen={setStatus} />}
    </main>
    {state === 'open' && <nav class="popup-nav" aria-label="密码库导航">
      {sections.map(({ view: destination, title, icon }) => <button key={destination} type="button"
        aria-current={view === destination ? 'page' : undefined} onClick={() => navigate(destination)}>
        <Icon name={icon} />{title}
      </button>)}
    </nav>}
  </>;
}

if (browser.extension.getViews({ type: 'tab' }).includes(window)) document.body.classList.add('popup-in-tab');
render(<Popup />, document.getElementById('app')!);
