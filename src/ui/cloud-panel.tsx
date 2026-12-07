import { useEffect, useState } from 'preact/hooks';
import type { VaultStatus } from '../messages';
import { readCloudConfig, type CloudConfig } from '../sync/transport';
import type { CloudPreview, CloudResult, CloudStatus } from '../sync/service';
import type { SyncChoices } from '../sync/merge';
import type { MethodRecord } from '../vault/model';
import { errorMessage, request } from './client';
import { ActionRow } from './action-row';
import { WebDavPanel } from './webdav-panel';
import { EntryConflict } from './entry-conflict';

export function CloudPanel({ empty, onVaultChanged, onSetPassword }: {
  empty: boolean; onVaultChanged: (message: string, restored?: VaultStatus) => void; onSetPassword?: () => void;
}) {
  const [connection, setConnection] = useState<CloudStatus | null>();
  const [mode, setMode] = useState<'webdav' | 's3'>();
  const [draft, setDraft] = useState<{ config: CloudConfig; password?: string }>();
  const [preview, setPreview] = useState<CloudPreview>();
  const [choices, setChoices] = useState<SyncChoices>({});
  const [disconnect, setDisconnect] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const conflicts = preview && !preview.rekey ? [...preview.conflicts, ...(preview.methodConflicts ?? [])] : [];

  function chooseAll(side: SyncChoices[string]) {
    setChoices(Object.fromEntries(conflicts.map(({ id }) => [id, side] as const)));
  }

  async function refresh() {
    try { setConnection(empty ? null : await request('cloud-status')); }
    catch (failure) { setError(errorMessage(failure)); }
  }

  useEffect(() => {
    void refresh();
  }, [empty]);

  async function testConnection(data: FormData) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const config = readCloudConfig({ ...Object.fromEntries(data), kind: mode });
      const password = empty ? String(data.get('master') ?? '') : undefined;
      const result = await request('cloud-preview', { config, password });
      setDraft({ config, password });
      setPreview(result);
    } catch (failure) { setError(errorMessage(failure)); }
    finally { setBusy(false); }
  }

  function clearDraft() { setDraft(undefined); setPreview(undefined); setChoices({}); }

  async function apply(token?: string) {
    setBusy(true);
    setNotice('');
    setError('');
    try {
      const result: CloudResult = draft && token
        ? await request('cloud-confirm', { ...draft, token, choices })
        : await request('cloud-sync', { token, choices });
      if (result.outcome === 'preview') {
        setChoices({});
        setPreview(result.preview);
        return;
      }
      clearDraft();
      setMode(undefined);
      if (result.outcome === 'restored') onVaultChanged('已从云端恢复，请用主密码解锁。');
      else if (result.outcome === 'relock') onVaultChanged('云端主密码已更新。请用新密码解锁后同步。');
      else {
        setNotice(result.incoming || result.outgoing
          ? `同步完成，已接收 ${result.incoming} 项，发送 ${result.outgoing} 项。` : '两端已经是最新。');
        await refresh();
      }
    } catch (failure) {
      clearDraft();
      setError(errorMessage(failure));
      if (!empty) await refresh();
    } finally { setBusy(false); }
  }

  async function removeConnection() {
    setBusy(true);
    setError('');
    try {
      await request('cloud-disconnect');
      setConnection(null);
      setDisconnect(false);
      setNotice('已断开同步连接。');
    } catch (failure) { setError(errorMessage(failure)); }
    finally { setBusy(false); }
  }

  const webDav = connection?.kind === 'webdav' ? connection : undefined;
  if (webDav || mode === 'webdav') return <WebDavPanel connection={webDav}
    empty={empty} pinOnly={!!onSetPassword} onVaultChanged={onVaultChanged} onBack={() => setMode(undefined)}
    onConnectionChanged={next => { setConnection(next); if (!next) setMode(undefined); }} />;
  if (onSetPassword) return <section class="data-section stack"><h2>云同步</h2>
    {connection === null && <ActionRow icon="globe" title="连接 WebDAV" detail="手动备份和拉取加密文件" onClick={() => setMode('webdav')} />}
    <p class="muted">设置主密码后，即可使用 S3 同步。</p>
    <button class="button" type="button" onClick={onSetPassword}>前往安全设置</button>
  </section>;
  return <section id="cloud" class="data-section stack cloud" aria-labelledby="cloud-heading">
    <header class="view-heading">
      <h2 id="cloud-heading">云同步</h2>
      {connection === null && !preview && !mode && empty && <p class="muted">选择存有加密备份的服务。</p>}
    </header>
    {error && <p role="alert" class="error">{error}</p>}
    {notice && <p role="status" class="success">{notice}</p>}
    {preview ? <>
      <strong>{preview.mode === 'restore' ? '已验证云端密码库' : preview.mode === 'connect' ? '首次同步预览' : '处理同步冲突'}</strong>
      <p class="small muted">{preview.target}</p>
      {conflicts.length ? <>
        <p>请为每项冲突选择要保留的版本，再确认同步。</p>
        <div class="cluster" role="group" aria-label="批量选择冲突版本">
          <button type="button" class="button" disabled={busy} onClick={() => chooseAll('local')}>全部使用本地</button>
          <button type="button" class="button" disabled={busy} onClick={() => chooseAll('remote')}>全部使用云端</button>
        </div>
      </> : <p>将接收 {preview.incoming} 项，发送 {preview.outgoing} 项。</p>}
      {preview.rekey && <p>本机将采用云端主密码并重新锁定。</p>}
      {!preview.rekey && preview.conflicts.map(conflict => <EntryConflict key={conflict.id} conflict={conflict} choice={choices[conflict.id]} disabled={busy}
        choose={side => setChoices({ ...choices, [conflict.id]: side })} />)}
      {!preview.rekey && preview.methodConflicts?.map(({ id, local, remote }) => <fieldset key={id} class="stack" disabled={busy}>
        <legend>{'origin' in local ? local.origin : '网站登录方式提醒'}</legend>
        {(['local', 'remote'] as const).map(side => {
          const version: MethodRecord = side === 'local' ? local : remote;
          const value = 'enabled' in version ? (version.enabled ? '开启' : '关闭')
            : [version.tag ? [version.tag.method, version.tag.remark, version.favorite && '已收藏'].filter(Boolean).join(' · ') : '已移除',
              version.trash?.length && `回收站 ${version.trash.length} 项`].filter(Boolean).join(' · ');
          return <label class="check" key={side}><input type="radio" name={id} checked={choices[id] === side}
            onChange={() => setChoices({ ...choices, [id]: side })} />{side === 'local' ? '本机' : '云端'} · {value}</label>;
        })}
      </fieldset>)}
      <div class="cluster">
        <button type="button" class="primary" disabled={busy || conflicts.some(row => !choices[row.id])} onClick={() => void apply(preview.token)}>
          {busy ? '正在处理…' : preview.mode === 'restore' ? '确认从云端恢复' : preview.rekey ? '采用云端主密码' : conflicts.length ? '采用所选版本并同步' : '确认首次同步'}
        </button>
        <button type="button" class="quiet" disabled={busy} onClick={clearDraft}>取消</button>
      </div>
    </> : connection ? <>
      <p><strong>S3 兼容存储</strong> · 保存登录时自动同步</p>
      <p class="muted small">{connection.target}</p>
      {connection.last && <p class="muted small">上次成功 {new Date(connection.last).toLocaleString('zh-CN')}</p>}
      {disconnect ? <>
        <p>断开后可继续使用本机密码库，云端密文可用于重新连接。</p>
        <div class="cluster">
          <button type="button" class="button danger" disabled={busy} onClick={() => void removeConnection()}>确认断开</button>
          <button type="button" class="quiet" onClick={() => setDisconnect(false)}>取消</button>
        </div>
      </> : <div class="cluster">
        <button type="button" class="primary" disabled={busy} onClick={() => void apply()}>{busy ? '正在同步…' : '立即同步'}</button>
        <button type="button" class="quiet" disabled={busy} onClick={() => setDisconnect(true)}>断开连接</button>
      </div>}
    </> : connection === null && <>
      {!mode ? <div class="action-list">
        <ActionRow icon="globe" title="连接 WebDAV" detail="手动备份和拉取加密文件" disabled={busy} onClick={() => setMode('webdav')} />
        <ActionRow icon="folder" title="连接 S3" detail="Amazon S3、MinIO 等兼容存储" disabled={busy} onClick={() => setMode('s3')} />
      </div> : <form class="stack" autoComplete="off" onSubmit={(event) => {
        event.preventDefault();
        void testConnection(new FormData(event.currentTarget));
      }}>
        <label lang="en">Endpoint<input name="endpoint" type="url" placeholder="https://" required /></label>
        <label lang="en">Bucket<input name="bucket" required /></label>
        <label lang="en">Region<input name="region" defaultValue="us-east-1" required /></label>
        <label lang="en">Object Prefix (optional)<input name="prefix" /></label>
        <label lang="en">Access Key ID<input name="accessKeyId" required /></label>
        <label lang="en">Secret Access Key<input name="secretAccessKey" type="password" required /></label>
        <label lang="en">Session Token (optional)<input name="sessionToken" type="password" /></label>
        {empty && <label>密码库主密码<input name="master" type="password" autoComplete="off" required /></label>}
        <div class="cluster">
          <button type="submit" class="primary" disabled={busy}>{busy ? '正在验证…' : empty ? '验证云端备份' : '测试连接'}</button>
          <button type="button" class="quiet" disabled={busy} onClick={() => { setMode(undefined); setError(''); }}>返回</button>
        </div>
        <p class="muted small">连接凭据加密保存在当前设备。</p>
      </form>}
    </>}
  </section>;
}
