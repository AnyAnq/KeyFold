import { useEffect, useState } from 'preact/hooks';
import type { VaultStatus } from '../messages';
import { request } from './client';
import { ActionRow, Icon } from './action-row';
import { AccessHome } from './access-home';
import { LockedVault } from './vault-access';
import { CloudPanel } from './cloud-panel';
import { PasswordExport, Restore, ToolsHome, type Tool } from './data-panel';
import { PasswordImport } from './password-import';
import { Generator } from './password-generator';
import { lockPolicyLabel, ReminderSettings, SecurityPanel } from './security-panel';

export type WorkspaceRoute = Tool | 'tools' | 'settings' | 'cloud' | 'reminders' | 'security';
export const isTool = (view: string) => ['tools','generator','import','export','restore'].includes(view);

interface VaultActions {
  onStatus: (status: VaultStatus) => void;
  onVaultChanged: (message: string, restored?: VaultStatus) => void;
}

export function Access({ status, onStatus, onVaultChanged }: VaultActions & { status: VaultStatus }) {
  if (status.state === 'locked') return <LockedVault status={status} onStatus={onStatus} />;
  if (status.state === 'new') return <AccessHome onOpen={onStatus} onVaultChanged={onVaultChanged} />;
  return null;
}

function SettingsHome({ status, navigate }: {
  status: Extract<VaultStatus, { state: 'open' }>; navigate: (view: WorkspaceRoute) => void;
}) {
  const [cloud, setCloud] = useState('正在读取…');
  const [reminders, setReminders] = useState('正在读取…');
  useEffect(() => {
    let active = true;
    const unavailable = '暂时无法读取';
    void request('cloud-status').then(connection => {
      if (active) setCloud(connection ? '已连接 ' + (connection.kind === 'webdav' ? 'WebDAV' : 'S3') : '未连接');
    }, () => { if (active) setCloud(unavailable); });
    void Promise.all([request('auto-fill-enabled'), request('save-reminders')]).then(([autoFill, save]) => {
      if (active) setReminders(`自动填充${autoFill ? '开' : '关'} · 保存提醒${save ? '开' : '关'}`);
    }, () => { if (active) setReminders(unavailable); });
    return () => { active = false; };
  }, [status.vaultId]);
  return <section class="stack settings-overview"><h1>设置</h1><div class="action-list">
    <ActionRow icon="cloud" title="云同步" detail={cloud} onClick={() => navigate('cloud')} />
    <ActionRow icon="globe" title="自动填充与提醒" detail={reminders} onClick={() => navigate('reminders')} />
    <ActionRow icon="shield" title="解锁与安全" detail={lockPolicyLabel(status.lockPolicy)} onClick={() => navigate('security')} />
  </div></section>;
}

export function WorkspacePanel({ view, navigate, status, onStatus, onVaultChanged }: VaultActions & {
  view: WorkspaceRoute; navigate: (view: WorkspaceRoute) => void; status: VaultStatus;
}) {
  if (status.state === 'locked') return null;
  if (view === 'tools' && status.state === 'open') return <ToolsHome pinOnly={!!status.pinOnly} navigate={navigate} />;
  if (view === 'settings' && status.state === 'open') return <SettingsHome status={status} navigate={navigate} />;
  const tools = isTool(view);
  return <div class="stack workspace-subpage">
    <button type="button" class="quiet back" onClick={() => navigate(tools ? 'tools' : 'settings')}><Icon name="back" />返回{tools ? '工具' : '设置'}</button>
    {view === 'cloud' && <CloudPanel empty={status.state === 'new'} onVaultChanged={onVaultChanged}
      onSetPassword={status.state === 'open' && status.pinOnly ? () => navigate('security') : undefined} />}
    {view === 'restore' && <Restore onVaultChanged={onVaultChanged} />}
    {status.state === 'open' && <>
      {view === 'reminders' && <ReminderSettings />}
      {view === 'security' && <SecurityPanel pinOnly={!!status.pinOnly} lockPolicy={status.lockPolicy} onStatus={onStatus} onVaultChanged={onVaultChanged} />}
      {view === 'generator' && <Generator />}
      {view === 'import' && <PasswordImport />}
      {view === 'export' && <PasswordExport />}
    </>}
  </div>;
}
