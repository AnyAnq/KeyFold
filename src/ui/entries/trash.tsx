import { useEffect, useRef, useState } from 'preact/hooks';
import type { TrashItem } from '../../messages';
import { errorMessage, request } from '../client';
import { Icon } from '../action-row';

const kinds = { login: '密码', note: '安全笔记', method: '登录方式' };

export function Trash() {
  const dialog = useRef<HTMLDialogElement>(null);
  const [items, setItems] = useState<TrashItem[]>();
  const [pending, setPending] = useState<{ row: TrashItem; action: 'restore' | 'purge' }>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  function load() {
    return request('trash-list').then(setItems, failure => setError(errorMessage(failure)));
  }

  useEffect(() => { void load(); }, []);

  async function update(row: TrashItem, action: 'restore' | 'purge', replaceTag = false) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await request('trash-update', { id: row.id, revision: row.revision, action, replaceTag });
      setNotice(action === 'restore' ? '已恢复到密码库' : '已永久删除');
    } catch (failure) { setError(errorMessage(failure)); }
    finally {
      dialog.current?.close();
      setPending(undefined);
      await load();
      setBusy(false);
    }
  }

  function confirm(row: TrashItem, action: 'restore' | 'purge') {
    setPending({ row, action });
    dialog.current?.showModal();
  }

  return <section class="stack" aria-labelledby="trash-heading">
    <h1 id="trash-heading">回收站</h1>
    {notice && <p class="success" role="status">{notice}</p>}
    {error && <p class="error" role="alert">{error}</p>}
    {!items && !error && <p class="muted" role="status">正在读取回收站…</p>}
    {items?.length === 0 && <p class="muted">回收站为空。</p>}
    {!!items?.length && <ul class="trash-list">
      {items.map(row => <li key={`${row.kind}:${row.id}`} class="entry-row">
        <div class="account-text"><strong>{row.title}</strong><small>{[kinds[row.kind], row.detail,
          new Date(row.trashedAt).toLocaleString('zh-CN')].filter(Boolean).join(' · ')}</small></div>
        <div class="cluster trash-actions">
          <button type="button" class="button" disabled={busy} onClick={() => row.hasNewTag
            ? confirm(row, 'restore') : void update(row, 'restore')}><Icon name="restore" />恢复</button>
          <button type="button" class="quiet danger" disabled={busy} onClick={() => confirm(row, 'purge')}>永久删除</button>
        </div>
      </li>)}
    </ul>}
    <dialog class="entry-delete-dialog" ref={dialog} aria-labelledby="trash-confirm-heading"
      onCancel={event => { if (busy) event.preventDefault(); }} onClose={() => setPending(undefined)}>
      <h2 id="trash-confirm-heading">{pending?.action === 'restore' ? '替换现有登录方式？' : '永久删除条目？'}</h2>
      {pending && <p>{pending.action === 'restore' ? `恢复「${pending.row.title}」后，现有登录方式将移入回收站。`
        : `「${pending.row.title}」将从密码库永久删除，无法撤销。`}</p>}
      <div class="cluster">
        <button type="button" class="quiet" autofocus disabled={busy} onClick={() => dialog.current?.close()}>取消</button>
        <button type="button" class={`button${pending?.action === 'purge' ? ' danger' : ''}`} disabled={busy || !pending}
          onClick={() => pending && void update(pending.row, pending.action, pending.action === 'restore')}>
          {pending?.action === 'restore' ? '替换并恢复' : '确认永久删除'}
        </button>
      </div>
    </dialog>
  </section>;
}
