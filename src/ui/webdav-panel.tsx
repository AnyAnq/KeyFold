import { useState } from 'preact/hooks';
import type { RestorePreview, VaultStatus } from '../messages';
import type { CloudStatus } from '../sync/service';
import { cloudFile, isWebDavBackupName, readCloudConfig, type CloudConfig } from '../sync/transport';
import { errorMessage, request } from './client';
import { BackupPasswordForm, downloadFile, RestoreConfirmation } from './data-panel';

function readBackupNames(xml: string, endpoint: string): string[] {
  const list = new DOMParser().parseFromString(xml, 'application/xml').documentElement;
  if (list.namespaceURI !== 'DAV:' || list.localName !== 'multistatus') throw new Error('WebDAV 未返回有效的备份列表。');
  const base = new URL(endpoint);
  const directory = decodeURIComponent(base.pathname);
  const names = new Set<string>();
  for (const row of list.children) {
    if (row.namespaceURI !== 'DAV:' || row.localName !== 'response' || row.getElementsByTagNameNS('DAV:', 'collection').length) continue;
    const fields = Array.from(row.children).filter(node => node.namespaceURI === 'DAV:');
    const href = fields.find(node => node.localName === 'href')?.textContent?.trim();
    const status = fields.find(node => node.localName === 'status')?.textContent?.trim();
    if (!href || status && !/^HTTP\/\S+ 2\d\d(?: |$)/.test(status)) continue;
    try {
      const url = new URL(href, base);
      if (url.origin !== base.origin || url.username || url.password || url.search || url.hash) continue;
      const path = decodeURIComponent(url.pathname);
      const name = path.slice(directory.length);
      if (path.startsWith(directory) && isWebDavBackupName(name)) names.add(name);
    } catch { continue; }
  }
  const legacy = names.delete(cloudFile);
  const sorted = [...names].sort().reverse();
  if (legacy) sorted.push(cloudFile);
  return sorted;
}

function backupLabel(name: string) {
  if (name === cloudFile) return '旧版同步备份';
  const date = name.match(/(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})/);
  if (!date) return name;
  const time = new Date(`${date[1]}-${date[2]}-${date[3]}T${date[4]}:${date[5]}:${date[6]}Z`);
  return Number.isFinite(time.getTime()) ? `${time.toLocaleString('zh-CN', { hour12: false })} · ${name.slice(-12, -4)}` : name;
}

export function WebDavPanel({ connection, empty, pinOnly, onBack, onConnectionChanged, onVaultChanged }: {
  connection?: CloudStatus;
  empty: boolean;
  pinOnly: boolean;
  onBack: () => void;
  onConnectionChanged: (connection: CloudStatus | null) => void;
  onVaultChanged: (message: string, status: VaultStatus) => void;
}) {
  const [draft, setDraft] = useState<CloudConfig>();
  const [files, setFiles] = useState<string[]>();
  const [name, setName] = useState('');
  const [pulled, setPulled] = useState<File>();
  const [recovery, setRecovery] = useState<{ data: RestorePreview; password?: string }>();
  const [needsPassword, setNeedsPassword] = useState(false);
  const [action, setAction] = useState<'password' | 'disconnect' | 'restore'>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function run(task: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try { await task(); }
    catch (failure) { setError(errorMessage(failure)); }
    finally { setBusy(false); }
  }

  async function list(config = draft) {
    const { xml, endpoint } = await request('webdav-list', { config });
    const names = readBackupNames(xml, endpoint);
    setFiles(names);
    setName(names[0] ?? '');
    setPulled(undefined);
  }

  function connect(data: FormData) {
    return run(async () => {
      const config = readCloudConfig({ ...Object.fromEntries(data), kind: 'webdav' });
      if (empty) {
        await list(config);
        setDraft(config);
      } else onConnectionChanged(await request('webdav-connect', { config }));
    });
  }

  function upload(password?: string) {
    return run(async () => {
      const uploaded = await request('webdav-upload', { password });
      setFiles(undefined);
      setPulled(undefined);
      setAction(undefined);
      setNotice(`已上传加密备份 ${uploaded}`);
    });
  }

  function pull() {
    return run(async () => {
      setPulled(undefined);
      const text = await request('webdav-download', { name, config: draft });
      setPulled(new File([text], name, { type: 'application/octet-stream' }));
      setNotice('已拉取加密备份。可下载文件或继续恢复。');
    });
  }

  function verifyRestore(password?: string) {
    if (!pulled) return;
    return run(async () => {
      const data = await request('webdav-restore-preview', { text: await pulled.text(), password, config: draft });
      if (data) setRecovery({ data, password });
      else setNeedsPassword(true);
    });
  }

  function closeRestore() {
    setAction(undefined);
    setRecovery(undefined);
    setNeedsPassword(false);
    setError('');
    setNotice('');
  }

  function restore() {
    if (!pulled || !recovery) return;
    return run(async () => {
      try {
        const status = await request('webdav-restore', { text: await pulled.text(), password: recovery.password, config: draft, expected: recovery.data.expected });
        if (draft) {
          onConnectionChanged({ kind: 'webdav', target: draft.endpoint });
          setDraft(undefined);
        }
        closeRestore();
        onVaultChanged('已从 WebDAV 恢复密码库。', status);
      } catch (failure) {
        setRecovery(undefined);
        throw failure;
      }
    });
  }

  if (action === 'restore' && pulled) return <div id="cloud" class="stack cloud">
    <button type="button" class="quiet back" disabled={busy} onClick={closeRestore}>返回 WebDAV 备份</button>
    <section class="data-section stack" aria-labelledby="webdav-restore-heading">
      <h2 id="webdav-restore-heading">从 WebDAV 备份恢复</h2>
      <p class="small muted">{pulled.name}</p>
      {recovery ? <RestoreConfirmation data={recovery.data} busy={busy} onConfirm={() => void restore()} onCancel={closeRestore} />
        : needsPassword ? <form class="stack" onSubmit={event => {
          event.preventDefault();
          void verifyRestore(String(new FormData(event.currentTarget).get('password') ?? ''));
        }}>
          <label>备份密码<input name="password" type="password" autoComplete="off" maxLength={1024} required disabled={busy} /></label>
          <button type="submit" class="button" disabled={busy}>{busy ? '正在验证…' : '验证备份'}</button>
        </form> : busy ? <p role="status" class="muted">正在验证备份…</p>
          : <button type="button" class="button" onClick={() => void verifyRestore()}>重新验证备份</button>}
      {error && <p class="error" role="alert">{error}</p>}
    </section>
  </div>;

  const target = connection?.target ?? draft?.endpoint;
  return <section id="cloud" class="data-section stack cloud" aria-labelledby="webdav-heading">
    <header class="view-heading">
      <h2 id="webdav-heading">WebDAV 备份</h2>
      {target && <p class="small muted">{target}</p>}
    </header>
    {error && <p role="alert" class="error">{error}</p>}
    {notice && <p role="status" class="success">{notice}</p>}
    {!target ? <form class="stack" autoComplete="off" onSubmit={event => {
      event.preventDefault();
      void connect(new FormData(event.currentTarget));
    }}>
      <label>WebDAV 目录地址<input name="endpoint" type="url" required /></label>
      <p class="small muted">请填写已存在的目录地址。</p>
      <label>WebDAV 用户名<input name="username" required /></label>
      <label>应用密码<input name="password" type="password" required /></label>
      <div class="cluster">
        <button type="submit" class="primary" disabled={busy}>{busy ? '正在连接…' : empty ? '获取备份列表' : '连接备份目录'}</button>
        <button type="button" class="quiet" disabled={busy} onClick={onBack}>返回</button>
      </div>
    </form> : action === 'password' ? <BackupPasswordForm busy={busy} label={busy ? '正在上传…' : '上传加密备份'} onSubmit={password => void upload(password)}
      onCancel={() => { setAction(undefined); setError(''); }} /> : action === 'disconnect' ? <>
      <p>断开会清除本机保存的连接凭据。目录中的备份仍可下载。</p>
      <div class="cluster">
        <button type="button" class="button danger" disabled={busy} onClick={() => void run(async () => {
          await request('cloud-disconnect');
          onConnectionChanged(null);
        })}>确认断开</button>
        <button type="button" class="quiet" disabled={busy} onClick={() => setAction(undefined)}>取消</button>
      </div>
    </> : <>
      {!empty && <p class="small muted">每次备份都会新建一个加密文件。</p>}
      <div class="cluster">
        {!empty && <button type="button" class="primary" disabled={busy} onClick={() => pinOnly ? setAction('password') : void upload()}>备份到 WebDAV</button>}
        <button type="button" class="button" disabled={busy} onClick={() => void run(() => list())}>{files ? '刷新备份列表' : '拉取备份'}</button>
        <button type="button" class="quiet" disabled={busy} onClick={connection ? () => setAction('disconnect') : onBack}>{connection ? '断开连接' : '返回'}</button>
      </div>
      {files && (files.length ? <>
        <label>选择备份<select size={Math.min(files.length, 4)} value={name} disabled={busy} onChange={event => {
          setName(event.currentTarget.value);
          setPulled(undefined);
          setNotice('');
          setError('');
        }}>{files.map(file => <option key={file} value={file}>{backupLabel(file)}</option>)}</select></label>
        <div class="cluster">
          {pulled ? <>
            <button type="button" class="button" disabled={busy} onClick={() => downloadFile(pulled)}>下载 .kpb</button>
            <button type="button" class="button" disabled={busy} onClick={() => { setAction('restore'); void verifyRestore(); }}>验证并恢复</button>
          </> : <button type="button" class="button" disabled={busy} onClick={() => void pull()}>拉取所选备份</button>}
        </div>
      </> : <p role="status" class="muted">此目录还没有 KeyPocket 备份。</p>)}
      {busy && <p role="status" class="muted">正在访问 WebDAV…</p>}
    </>}
  </section>;
}
