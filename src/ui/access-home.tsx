import { useState } from 'preact/hooks';
import type { VaultStatus } from '../messages';
import { Icon } from './action-row';
import { CloudPanel } from './cloud-panel';
import { Restore } from './data-panel';
import { PinAccess } from './pin-access';

export function AccessHome({ onOpen, onVaultChanged }: {
  onOpen: (status: VaultStatus) => void; onVaultChanged: (message: string, restored?: VaultStatus) => void;
}) {
  const [view, setView] = useState<'new' | 'backup' | 'storage'>('new');
  const [busy, setBusy] = useState(false);
  if (view === 'new') return <div class="auth-home stack">
    <PinAccess create onOpen={onOpen} onBusyChange={setBusy} />
    <nav class="auth-actions" aria-label="密码库恢复">
      <button type="button" class="quiet" disabled={busy} onClick={() => setView('backup')}>从备份恢复</button>
      <button type="button" class="quiet" disabled={busy} onClick={() => setView('storage')}>从自有存储恢复</button>
    </nav>
  </div>;
  return <div class="stack access-page">
    <button type="button" class="quiet back" onClick={() => setView('new')}>
      <Icon name="back" />返回设置 PIN
    </button>
    {view === 'backup' ? <Restore onVaultChanged={onVaultChanged} /> : <CloudPanel empty onVaultChanged={onVaultChanged} />}
  </div>;
}
