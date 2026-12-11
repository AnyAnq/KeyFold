import { useRef, useState } from 'preact/hooks';
import type { EntrySummary } from '../../vault/model';

export type SelectableRecord = Pick<EntrySummary, 'id' | 'revision'> & { kind: EntrySummary['kind'] | 'method' };

export function BulkDelete({ rows, selection, searching, onSelect, onClear, onDelete }: {
  rows: SelectableRecord[];
  selection: ReadonlyMap<string, SelectableRecord>;
  searching: boolean;
  onSelect: (rows: SelectableRecord[], checked: boolean) => void;
  onClear: () => void;
  onDelete: () => Promise<void>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const visibleCount = rows.reduce((count, row) => count + Number(selection.has(row.id)), 0);
  const counts = { login: 0, note: 0, method: 0 };
  for (const row of selection.values()) counts[row.kind]++;

  async function confirm() {
    if (busy || !selection.size) return;
    setBusy(true);
    try { await onDelete(); }
    finally { dialog.current?.close(); setBusy(false); }
  }

  return <div class="bulk-actions">
    <label class="bulk-select-all"><input type="checkbox" checked={rows.length > 0 && visibleCount === rows.length}
      ref={input => { if (input) input.indeterminate = visibleCount > 0 && visibleCount < rows.length; }}
      disabled={!rows.length || busy} onChange={event => onSelect(rows, event.currentTarget.checked)} />
      {searching ? '全选搜索结果' : '全选当前分类'}</label>
    <div class="cluster">
      {selection.size > 0 && <><span class="item-count" role="status">已选 {selection.size} 项</span>
        <button type="button" class="quiet" disabled={busy} onClick={onClear}>清除选择</button></>}
      {selection.size > 0 && <button type="button" class="button danger" disabled={busy} aria-haspopup="dialog"
        onClick={() => dialog.current?.showModal()}>批量删除</button>}
    </div>
    <dialog ref={dialog} class="entry-delete-dialog" aria-labelledby="bulk-delete-title" aria-describedby="bulk-delete-summary"
      onCancel={event => { if (busy) event.preventDefault(); }}>
      <h2 id="bulk-delete-title">删除选中的 {selection.size} 项？</h2>
      <p id="bulk-delete-summary">{[counts.login && `${counts.login} 条密码`, counts.note && `${counts.note} 条安全笔记`,
        counts.method && `${counts.method} 个登录方式`].filter(Boolean).join('、')}。这些条目将移入回收站。已连接云同步时，这些删除也会同步。</p>
      {selection.size > visibleCount && <p class="muted small">其中 {selection.size - visibleCount} 项不在当前列表中。</p>}
      <div class="cluster">
        <button type="button" class="quiet" autofocus disabled={busy} onClick={() => dialog.current?.close()}>取消</button>
        <button type="button" class="button danger" disabled={busy} onClick={() => void confirm()}>{busy ? '正在删除…' : '确认删除'}</button>
      </div>
    </dialog>
  </div>;
}
