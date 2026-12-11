import { render } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { browser } from 'wxt/browser';
import type { VaultStatus } from '../../messages';
import { errorMessage, request, useVaultStatus } from '../../ui/client';
import { Brand } from '../../ui/vault-access';
import { Icon } from '../../ui/action-row';
import { Entries } from '../../ui/entries/entries';
import { Access, isTool, WorkspacePanel, type WorkspaceRoute } from '../../ui/workspace';
import '../../ui/styles.css';
import '../../ui/entries/entries.css';
import './popup.css';

const tabs = [
  { id: 'site', title: '本站', icon: 'globe' },
  { id: 'vault', title: '密码库', icon: 'vault' },
  { id: 'tools', title: '工具', icon: 'tools' },
  { id: 'settings', title: '设置', icon: 'settings' },
] as const;
type View = 'site' | 'vault' | WorkspaceRoute;

function Popup() {
  const { status, setStatus, error, refresh } = useVaultStatus();
  const [view, setView] = useState<View>('site');
  const [notice, setNotice] = useState('');
  const main = useRef<HTMLElement>(null);
  const tab = view === 'site' || view === 'vault' ? view : isTool(view) ? 'tools' : 'settings';

  useLayoutEffect(() => { if (main.current) main.current.scrollTop = 0; }, [view, status?.state]);
  useEffect(() => { if (status?.state !== 'open') setView('site'); }, [status?.state]);

  async function lock() {
    setNotice('');
    setStatus({ state: 'locked', pinOnly: status?.state === 'open' && status.pinOnly });
    try { await request('lock'); }
    catch (failure) { setNotice(errorMessage(failure)); }
    finally { refresh(); }
  }
  function vaultChanged(message: string, restored?: VaultStatus) {
    setNotice(message);
    if (restored) { setStatus(restored); if (restored.state === 'open') setView('cloud'); }
    else { setStatus({ state: 'locked' }); refresh(); }
  }
  function opened(next: VaultStatus) {
    setStatus(next);
    if (next.state === 'open') setNotice('');
  }
  function navigate(next: View) { setNotice(''); setView(next); }

  return <>
    <header class="topbar"><Brand />{status?.state === 'open' && <button type="button" class="quiet lock-action" onClick={() => void lock()}>
      <Icon name="lock" />立即锁定</button>}</header>
    <main ref={main} class="popup-content" tabIndex={-1}>
      {error && <p class="error" role="alert">{error}</p>}
      {notice && <p class="message" role="status">{notice}</p>}
      {!status && !error && <p class="muted" role="status">正在打开密码库…</p>}
      {status?.state === 'open' && <>
        {(['site','vault'] as const).map(surface => <div key={surface + status.vaultId} class="vault-pane" hidden={view !== surface}>
          <Entries surface={surface} active={view === surface} />
        </div>)}
        {view !== 'site' && view !== 'vault' && <WorkspacePanel key={status.vaultId} view={view} status={status}
          navigate={navigate} onStatus={setStatus} onVaultChanged={vaultChanged} />}
      </>}
      {status && status.state !== 'open' && <Access status={status} onStatus={opened} onVaultChanged={vaultChanged} />}
    </main>
    {status?.state === 'open' && <nav class="popup-nav" aria-label="密码库导航">{tabs.map(item =>
      <button key={item.id} type="button" aria-current={tab === item.id ? 'page' : undefined} onClick={() => navigate(item.id)}>
        <Icon name={item.icon} />{item.title}</button>)}</nav>}
  </>;
}
if (browser.extension.getViews({ type: 'tab' }).includes(window)) document.body.classList.add('popup-in-tab');
render(<Popup />, document.getElementById('app')!);
