import { useRef, useState } from 'preact/hooks';
import type { ImportPreview } from '../import-passwords';
import { errorMessage, request } from './client';
import { maxBackupBytes } from '../vault/model';

const pageSize = 24;

export function PasswordImport() {
  const fileInput = useRef<HTMLInputElement>(null);
  const [text, setText] = useState('');
  const [preview, setPreview] = useState<ImportPreview>();
  const [approvals, setApprovals] = useState<Record<number, string[]>>({});
  const [page, setPage] = useState(0);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  async function select(file: File | undefined) {
    setPreview(undefined);
    setText('');
    setApprovals({});
    setNotice('');
    setError('');
    if (!file) return;
    setBusy(true);
    try {
      if (file.size > maxBackupBytes) throw new Error('导入文件超过 32 MB。');
      const bytes = await file.arrayBuffer();
      let content: string;
      try { content = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
      catch { throw new Error('请选择 UTF-8 编码的 JSON 或 CSV 文件。'); }
      const result = await request('import-preview', { text: content });
      setApprovals(Object.fromEntries(result.rows.filter(row => row.state === 'ready' && row.origins.length)
        .map(row => [row.line, row.origins])));
      setPreview(result);
      setText(content);
      setPage(0);
    } catch (failure) {
      if (fileInput.current) fileInput.current.value = '';
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  async function apply() {
    if (!preview) return;
    setBusy(true);
    setError('');
    try {
      const count = await request('import-entries', { text, approvals, revision: preview.revision });
      setNotice(`已导入 ${count} 条记录。`);
      setPreview(undefined);
      setText('');
      setApprovals({});
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      if (fileInput.current) fileInput.current.value = '';
      setBusy(false);
    }
  }

  const ready = preview?.rows.filter((row) => row.state === 'ready').length ?? 0;
  const duplicates = preview?.rows.filter((row) => row.state === 'duplicate').length ?? 0;
  const review = preview?.rows.filter((row) => row.state === 'review').length ?? 0;

  return <section class="data-section stack" aria-labelledby="import-heading">
    <div class="view-heading"><h2 id="import-heading">导入密码库</h2>
      <p class="muted">选择导出文件，预览后即可将密码和安全笔记加入当前库。</p>
    </div>
    <label>导出文件（JSON / CSV）<input type="file" ref={fileInput} accept=".json,.csv,.data,application/json,text/csv"
      disabled={busy} onChange={event => void select(event.currentTarget.files?.[0])} /></label>
    <details class="import-help" open={!preview}><summary>支持的来源与格式</summary>
      <dl>
        <dt>KeyPocket</dt><dd>明文 JSON 或 CSV</dd>
        <dt>Bitwarden</dt><dd>未加密 JSON 或 CSV</dd>
        <dt>1Password</dt><dd>CSV，或解压 1PUX 后的 export.data</dd>
        <dt>Edge / Google Chrome</dt><dd>密码管理器导出的 CSV</dd>
        <dt>Dashlane</dt><dd>解压后选择登录或安全笔记 CSV，也支持旧版 JSON</dd>
      </dl>
    </details>
    {preview && <>
      <strong>{preview.format}</strong>
      <p>可导入 {ready} 条，重复 {duplicates} 条，待处理 {review} 条。</p>
      {preview.rows.some(row => row.state === 'ready' && row.origins.length > 0) &&
        <p class="muted small">HTTPS 网站默认允许填充。取消勾选可只保存网址。</p>}
      <ol class="import-rows">
        {preview.rows.slice(page * pageSize, (page + 1) * pageSize).map((row) => <li key={row.line}>
          <strong>{row.title}</strong><span class="small muted">第 {row.line} {preview.format.endsWith('CSV') ? '行' : '条'}{row.state === 'duplicate' ? ' · 重复' : row.reason ? ` · ${row.reason}` : ''}</span>
          {row.state === 'ready' && row.origins.map((origin) => <label class="check" key={origin}>
            <input type="checkbox" checked={(approvals[row.line] ?? []).includes(origin)} onChange={(event) => {
              const previous = approvals[row.line] ?? [];
              setApprovals({ ...approvals, [row.line]: event.currentTarget.checked ? [...previous, origin] : previous.filter((value) => value !== origin) });
            }} />{origin}
          </label>)}
        </li>)}
      </ol>
      {preview.rows.length > pageSize && <div class="cluster between">
        <button type="button" class="quiet" disabled={page === 0} onClick={() => setPage(page - 1)}>上一页</button>
        <span class="small">{page + 1} / {Math.ceil(preview.rows.length / pageSize)}</span>
        <button type="button" class="quiet" disabled={(page + 1) * pageSize >= preview.rows.length} onClick={() => setPage(page + 1)}>下一页</button>
      </div>}
      <button type="button" class="primary" disabled={busy || ready === 0} onClick={() => void apply()}>导入 {ready} 条记录</button>
    </>}
    {busy && <p class="muted" role="status">正在处理导入文件…</p>}
    {notice && <p class="success" role="status">{notice}</p>}
    {error && <p class="error" role="alert">{error}</p>}
  </section>;
}
