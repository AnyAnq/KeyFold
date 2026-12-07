import { useRef, useState } from 'preact/hooks';
import type { RestorePreview } from '../messages';
import { maxBackupBytes } from '../vault/model';
import { ActionRow, Icon } from './action-row';
import { PasswordImport } from './password-import';
import { errorMessage, request } from './client';

export function RestoreConfirmation({ data, busy, onConfirm, onCancel }: {
  data: RestorePreview; busy: boolean; onConfirm: () => void; onCancel: () => void;
}) {
  return <>
    <p>已验证 {data.logins} 条登录和 {data.notes} 条安全笔记。</p>
    {!!data.siteTags && <p>网站登录方式标签 · {data.siteTags} 条</p>}
    {!!data.trashed && <p>回收站 · {data.trashed} 项</p>}
    {data.methodSwitch !== undefined && <p>网站登录方式提醒 · {data.methodSwitch ? '开启' : '关闭'}</p>}
    {data.expected !== null && <p class="error">确认后会替换当前密码库中的 {data.existing} 条记录。</p>}
    <div class="cluster">
      <button type="button" class="primary" disabled={busy} onClick={onConfirm}>
        {busy ? '正在恢复…' : data.expected === null ? '确认恢复' : '替换当前密码库'}
      </button>
      <button type="button" class="quiet" disabled={busy} onClick={onCancel}>取消</button>
    </div>
  </>;
}

export function Restore({ onVaultChanged }: { onVaultChanged: (message: string) => void }) {
  const [file, setFile] = useState<File>();
  const [password, setPassword] = useState('');
  const [preview, setPreview] = useState<{ data: RestorePreview; text: string }>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  async function verify() {
    if (!file) return;
    setBusy(true);
    setError('');
    try {
      if (file.size > maxBackupBytes) throw new Error('备份超过 32 MB。');
      const text = await file.text();
      const data = await request('restore-preview', { text, password });
      setPreview({ data, text });
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  async function restore() {
    if (!preview) return;
    setBusy(true);
    setError('');
    try {
      await request('restore', { text: preview.text, password, expected: preview.data.expected });
      setPassword('');
      setPreview(undefined);
      setFile(undefined);
      if (input.current) input.current.value = '';
      onVaultChanged('已恢复密码库。请用备份密码解锁。');
    } catch (failure) {
      setPreview(undefined);
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  return <section class="data-section stack" aria-labelledby="restore-heading">
    <h2 id="restore-heading">从备份恢复</h2>
    {preview ? <RestoreConfirmation data={preview.data} busy={busy} onConfirm={() => void restore()}
      onCancel={() => { setPreview(undefined); setPassword(''); }} /> : <form class="stack" onSubmit={(event) => { event.preventDefault(); void verify(); }}>
      <label>加密备份文件<input ref={input} required type="file" accept=".kpb" disabled={busy} onChange={(event) => {
        setFile(event.currentTarget.files?.[0]);
        setError('');
      }} /></label>
      <label>备份密码<input required type="password" autoComplete="off" maxLength={1024} value={password}
        onInput={(event) => setPassword(event.currentTarget.value)} /></label>
      <button type="submit" class="button" disabled={busy}>{busy ? '正在验证…' : '验证备份'}</button>
    </form>}
    {error && <p class="error" role="alert">{error}</p>}
  </section>;
}

export function downloadFile(file: File) {
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = file.name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function BackupPasswordForm({ busy, label, onSubmit, onCancel }: {
  busy: boolean; label: string; onSubmit: (password: string) => void; onCancel: () => void;
}) {
  const [error, setError] = useState('');
  return <form class="stack" onSubmit={event => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    if (data.get('password') !== data.get('confirm')) { setError('两次输入的备份密码不同。'); return; }
    setError('');
    onSubmit(String(data.get('password')));
  }}>
    <label>备份密码<input name="password" required type="password" minLength={12} maxLength={1024} autoComplete="new-password" /></label>
    <label>确认备份密码<input name="confirm" required type="password" minLength={12} maxLength={1024} autoComplete="new-password" /></label>
    {error && <p class="error" role="alert">{error}</p>}
    <div class="cluster">
      <button class="primary" type="submit" disabled={busy}>{label}</button>
      <button class="quiet" type="button" disabled={busy} onClick={onCancel}>取消</button>
    </div>
  </form>;
}

export function Backup({ pinOnly = false }: { pinOnly?: boolean }) {
  const [showPassword, setShowPassword] = useState(false);
  const [backupError, setBackupError] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');

  async function exportBackup(password?: string) {
    setBusy(true);
    setBackupError('');
    setNotice('');
    try {
      const text = await request('backup', { password });
      downloadFile(new File([text], `KeyPocket-${new Date().toISOString().slice(0, 10)}.kpb`, { type: 'application/octet-stream' }));
      setShowPassword(false);
      setNotice('已创建加密备份。');
    } catch (failure) {
      setBackupError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  return <div>
    {showPassword && pinOnly ? <BackupPasswordForm busy={busy} label="保存加密备份" onSubmit={password => void exportBackup(password)}
      onCancel={() => { setShowPassword(false); setBackupError(''); }} />
      : <ActionRow icon="download" title={busy ? '正在导出…' : '导出加密备份'} detail={pinOnly ? '为备份文件设置至少 12 位的恢复密码' : '.kpb 备份需要用导出时的主密码恢复'} disabled={busy} onClick={() => pinOnly ? setShowPassword(true) : void exportBackup()} />}
    {backupError && <p class="error" role="alert">{backupError}</p>}
    {notice && <p class="success" role="status">{notice}</p>}
  </div>;
}

export function PasswordExport({ withTrigger = false }: { withTrigger?: boolean }) {
  const form = useRef<HTMLFormElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [format, setFormat] = useState<'json' | 'csv'>('json');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function download() {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const text = await request('export-passwords', { format });
      if (!form.current) return;
      const date = new Date().toISOString().slice(0, 10);
      const type = format === 'json' ? 'application/json' : 'text/csv;charset=utf-8';
      downloadFile(new File([text], `KeyPocket-${date}.${format}`, { type }));
      setNotice('已开始下载明文文件。');
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  if (withTrigger && !expanded) return <ActionRow icon="download" title="导出明文"
    detail="将密码和安全笔记下载为 JSON 或 CSV" onClick={() => setExpanded(true)} />;

  return <form ref={form} class="data-section stack" aria-labelledby="export-heading" onSubmit={event => {
    event.preventDefault();
    if (!busy) void download();
  }}>
    <div class="view-heading"><h2 id="export-heading">导出明文</h2>
      <p class="error" id="export-warning">文件内的密码和安全笔记可直接读取，请妥善保管。</p>
      <p class="muted small">网站登录方式标签随加密备份保存。</p>
    </div>
    <label>文件格式<select value={format} disabled={busy} onChange={event => setFormat(event.currentTarget.value === 'csv' ? 'csv' : 'json')}>
      <option value="json">JSON（Bitwarden 格式）</option>
      <option value="csv">CSV（KeyPocket 格式）</option>
    </select></label>
    <div class="cluster">
      <button type="submit" class="primary" disabled={busy} aria-describedby="export-warning">{busy ? '正在导出…' : '下载明文文件'}</button>
      {withTrigger && <button type="button" class="quiet" disabled={busy} onClick={() => { setExpanded(false); setError(''); setNotice(''); }}>返回</button>}
    </div>
    {error && <p class="error" role="alert">{error}</p>}
    {notice && <p class="success" role="status">{notice}</p>}
  </form>;
}

export function DataPanel({ onVaultChanged, pinOnly }: { onVaultChanged: (message: string) => void; pinOnly: boolean }) {
  const [tool, setTool] = useState<'restore' | 'import' | 'export'>();
  if (tool) return <div class="stack">
    <button type="button" class="quiet back" onClick={() => setTool(undefined)}><Icon name="back" />返回数据管理</button>
    {tool === 'restore' && <Restore onVaultChanged={onVaultChanged} />}
    {tool === 'import' && <PasswordImport />}
    {tool === 'export' && <PasswordExport />}
  </div>;
  return <section class="stack">
    <h1>数据管理</h1>
    <div class="action-list">
      <Backup pinOnly={pinOnly} />
      <ActionRow icon="download" title="导出明文" detail="将密码和安全笔记下载为 JSON 或 CSV" onClick={() => setTool('export')} />
      <ActionRow icon="restore" title="从备份恢复" detail="验证 .kpb 文件并预览记录" onClick={() => setTool('restore')} />
      <ActionRow icon="import" title="导入密码库" detail="从 JSON 或 CSV 导入密码和安全笔记" onClick={() => setTool('import')} />
    </div>
  </section>;
}
