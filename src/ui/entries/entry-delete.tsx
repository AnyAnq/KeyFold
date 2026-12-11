import { useRef, useState } from 'preact/hooks';
import type { EntrySummary } from '../../vault/model';
import { errorMessage, request } from '../client';

export function DeleteEntry({ row, disabled, onDelete }: {
  row: Pick<EntrySummary, 'id' | 'revision'>; disabled?: boolean; onDelete: (id: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function remove() {
    setBusy(true);
    setError('');
    try {
      await request('remove', { id: row.id, expectedRevision: row.revision });
      onDelete(row.id);
    } catch (failure) { setError(errorMessage(failure)); }
    finally { setBusy(false); }
  }
  return <>
    <button type="button" class="quiet danger" aria-haspopup="dialog" disabled={busy || disabled}
      onClick={() => { setError(''); dialog.current?.showModal(); }}>删除条目</button>
    <dialog ref={dialog} class="entry-delete-dialog" aria-label="删除这条记录？" onCancel={event => { if (busy) event.preventDefault(); }}>
      <h2>删除这条记录？</h2>
      <p>条目将移入回收站，可以在管理页恢复。</p>
      {error && <p class="error" role="alert">{error}</p>}
      <div class="cluster">
        <button type="button" class="quiet" autofocus disabled={busy} onClick={() => dialog.current?.close()}>取消</button>
        <button type="button" class="button danger" disabled={busy} onClick={() => void remove()}>{busy ? '正在删除…' : '确认删除'}</button>
      </div>
    </dialog>
  </>;
}
