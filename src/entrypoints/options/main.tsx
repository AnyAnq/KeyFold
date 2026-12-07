import { render } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { browser } from 'wxt/browser';
import type { VaultStatus } from '../../messages';
import { useVaultStatus } from '../../ui/client';
import { Brand, LockedVault } from '../../ui/vault-access';
import { AccessHome } from '../../ui/access-home';
import { Backup, PasswordExport, Restore } from '../../ui/data-panel';
import { Entries } from '../../ui/entries/entries';
import { Trash } from '../../ui/entries/trash';
import { PasswordImport } from '../../ui/password-import';
import { CloudPanel } from '../../ui/cloud-panel';
import { SecurityPanel } from '../../ui/security-panel';
import { Icon } from '../../ui/action-row';
import '../../ui/styles.css';
import '../../ui/entries/entries.css';
import './manager.css';

function Options() {
  const { status, setStatus, error, refresh } = useVaultStatus();
  const [notice, setNotice] = useState('');
  function section() { return ['#manage', '#trash', '#cloud', '#security'].includes(location.hash) ? location.hash.slice(1) : 'data'; }
  const [view, setView] = useState(section);
  const manager = view === 'manage' || view === 'trash';
  const empty = status?.state === 'new';
  const showSettings = empty || status?.state === 'open';
  useEffect(() => {
    function navigate() { setView(section()); setNotice(''); }
    window.addEventListener('hashchange', navigate);
    return () => window.removeEventListener('hashchange', navigate);
  }, []);
  useEffect(() => { document.title = (view === 'trash' ? '回收站' : manager ? '密码库管理' : '设置') + ' · KeyPocket'; }, [view, manager]);

  function vaultChanged(message: string, restored?: VaultStatus) {
    setNotice(message);
    if (restored) setStatus(restored);
    else refresh();
  }

  return <>
    <header class="topbar"><Brand />{manager
      ? <div class="cluster">{view === 'trash'
        ? <a class="quiet" href="#manage"><Icon name="back" />返回密码库管理</a>
        : <><a class="quiet" href="#trash"><Icon name="trash" />回收站</a><a class="quiet" href="#data"><Icon name="back" />返回数据管理</a></>}
      </div>
      : <a class="quiet" href={browser.runtime.getURL('/popup.html')}><Icon name="vault" />打开密码库</a>}</header>
    <div class={manager ? 'manager-layout' : 'settings-layout'}>
      {!manager && <aside class="settings-sidebar"><h2>设置</h2><nav aria-label="设置导航">
        <a href="#data" aria-current={view === 'data' ? 'page' : undefined}><Icon name="folder" />数据管理</a>
        <a href="#cloud" aria-current={view === 'cloud' ? 'page' : undefined}><Icon name="cloud" />云同步</a>
        <a href="#security" aria-current={view === 'security' ? 'page' : undefined}><Icon name="shield" />安全</a>
      </nav>
      </aside>}
    <main class={manager ? 'vault-manager stack' : 'data-page stack'}>
      {view === 'data' && showSettings && <div class="section-heading">
        <h1>数据管理</h1>
        <a class="quiet" href="#manage"><Icon name="vault" />密码库管理</a>
      </div>}
      {error && <p class="error" role="alert">{error}</p>}
      {notice && <p class="success" role="status">{notice}</p>}
      {!status && !error && <p class="muted" role="status">正在打开密码库…</p>}
      {(status?.state === 'locked' || empty && manager) && <div class="data-section">{status.state === 'locked'
        ? <LockedVault status={status} onStatus={setStatus} />
        : <AccessHome onOpen={setStatus} onVaultChanged={vaultChanged} />}</div>}
      {manager && status?.state === 'open' && (view === 'trash' ? <Trash key={status.vaultId} />
        : <Entries key={status.vaultId} active managerVaultId={status.vaultId} />)}
      {view === 'data' && status?.state === 'open' && <>
        <section class="data-section stack"><h2>加密备份</h2><Backup pinOnly={status.pinOnly} /></section>
        <PasswordExport withTrigger />
        <PasswordImport />
      </>}
      {showSettings && view === 'data' && <Restore onVaultChanged={vaultChanged} />}
      {showSettings && view === 'cloud' && <CloudPanel empty={empty} onVaultChanged={vaultChanged}
        onSetPassword={status.state === 'open' && status.pinOnly ? () => { location.hash = 'security'; } : undefined} />}
      {view === 'security' && status?.state === 'open' && <SecurityPanel pinOnly={!!status.pinOnly} lockPolicy={status.lockPolicy} onStatus={setStatus} onVaultChanged={vaultChanged} />}
      {view === 'security' && empty && <p>先从工具栏打开密码库，即可管理解锁方式。</p>}
    </main></div>
  </>;
}

render(<Options />, document.getElementById('app')!);
