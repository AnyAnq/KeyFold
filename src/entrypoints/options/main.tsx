import { render } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import type { VaultStatus } from '../../messages';
import { errorMessage, request, useVaultStatus } from '../../ui/client';
import { Brand } from '../../ui/vault-access';
import { Entries } from '../../ui/entries/entries';
import { Trash } from '../../ui/entries/trash';
import { Icon } from '../../ui/action-row';
import { Access, isTool, WorkspacePanel, type WorkspaceRoute } from '../../ui/workspace';
import { httpsOrigin } from '../../vault/model';
import '../../ui/styles.css';
import '../../ui/entries/entries.css';
import './manager.css';

const filters = [
  { id: 'manage', label: '全部条目', icon: 'vault' },
  { id: 'login', label: '密码', icon: 'pin' },
  { id: 'note', label: '安全笔记', icon: 'note' },
  { id: 'method', label: '登录方式', icon: 'globe' },
  { id: 'favorite', label: '收藏', icon: 'star' },
] as const;
const destinations = [
  ...filters, { id: 'trash', label: '回收站', icon: 'trash' },
  { id: 'tools', label: '工具', icon: 'tools' }, { id: 'settings', label: '设置', icon: 'settings' },
] as const;
type Page = typeof destinations[number]['id'] | WorkspaceRoute;
const sections: readonly WorkspaceRoute[] = ['tools','settings','cloud','security','reminders','generator','import','export','restore'];
function current(): Page {
  const hash = location.hash.slice(1);
  if (hash === 'data') return 'tools';
  return [...destinations.map(item => item.id), ...sections].find(id => id === hash) || 'manage';
}
function navigate(page: Page) { location.hash = page; }
function Options() {
  const { status, setStatus, error, refresh } = useVaultStatus();
  const [view, setView] = useState(current);
  const [notice, setNotice] = useState('');
  const newLoginUrls = new URLSearchParams(location.search).getAll('newLogin').filter(url => httpsOrigin(url) === url).join('\n');
  const list = filters.find(item => item.id === view);
  const selection = list?.id || (view === 'trash' ? 'trash' : isTool(view) ? 'tools' : 'settings');
  const panelRoute = sections.find(id => id === view);
  const unlocked = status?.state === 'open';
  const empty = status?.state === 'new';
  const recovery = empty && (view === 'cloud' || view === 'restore' || (location.hash === '#data' && view === 'tools'));
  useEffect(() => {
    function update() { setView(current()); setNotice(''); }
    window.addEventListener('hashchange', update);
    return () => window.removeEventListener('hashchange', update);
  }, []);
  useEffect(() => {
    document.title = (destinations.find(item => item.id === selection)?.label || '密码库') + ' · 钥夹 · KeyFold';
  }, [selection]);

  function vaultChanged(message: string, restored?: VaultStatus) {
    setNotice(message);
    if (restored) setStatus(restored);
    else refresh();
  }
  async function lock() {
    setNotice('');
    setStatus({ state: 'locked', pinOnly: status?.state === 'open' && status.pinOnly });
    try { await request('lock'); }
    catch (failure) { setNotice(errorMessage(failure)); }
    finally { refresh(); }
  }
  const controls = unlocked || recovery;
  return <div class={'workspace-shell' + (controls ? '' : ' workspace-auth')}>
    <header class="topbar"><Brand />
      {unlocked && <button type="button" class="quiet lock-action" onClick={() => void lock()}><Icon name="lock" />立即锁定</button>}
    </header>
    <div class="workspace-layout">
      {controls && <aside class="workspace-sidebar">
        <nav aria-label="密码库导航">{destinations.map(item =>
          <a key={item.id} href={'#' + item.id} aria-current={selection === item.id ? 'page' : undefined}><Icon name={item.icon} />{item.label}</a>
        )}</nav>
        <label class="workspace-picker">导航<select aria-label="导航" value={selection} onChange={event => navigate(event.currentTarget.value as Page)}>
          {destinations.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
      </aside>}
      <main class={unlocked && list ? 'workspace-main workspace-records' : 'workspace-main workspace-content'}>
        {error && <p class="error" role="alert">{error}</p>}
        {notice && <p class="success" role="status">{notice}</p>}
        {!status && !error && <p class="muted" role="status">正在打开密码库…</p>}
        {status && (!controls
          ? <div class="workspace-access"><Access status={status} onStatus={setStatus} onVaultChanged={vaultChanged} /></div>
          : list && status.state === 'open'
            ? <Entries key={status.vaultId} surface="manager" active filter={list.id === 'manage' ? 'all' : list.id}
                managerVaultId={status.vaultId} newLoginUrls={newLoginUrls} onShowAll={() => navigate('manage')} />
            : view === 'trash' && status.state === 'open'
              ? <Trash key={status.vaultId} />
              : panelRoute && <WorkspacePanel key={status.state === 'open' ? status.vaultId : 'empty'}
                  view={recovery && view === 'tools' ? 'restore' : panelRoute} status={status}
                  onStatus={setStatus} onVaultChanged={vaultChanged} navigate={navigate} />)}
      </main>
    </div>
  </div>;
}
render(<Options />, document.getElementById('app')!);
