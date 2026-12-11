import { useEffect, useRef, useState } from 'preact/hooks';
import { browser } from 'wxt/browser';
import type { Entry, EntrySummary } from '../../vault/model';
import type { LibraryTag } from '../../messages';
import { DeleteEntry } from './entry-delete';
import { AccountMark, Icon } from '../action-row';
import { errorMessage, request } from '../client';

export type LibraryRow = EntrySummary | (LibraryTag & { kind: 'method'; title: string });

function website(row: LibraryRow) {
  const addresses = row.kind === 'login' ? row.urls : row.kind === 'method' ? [row.origin] : [];
  for (const address of addresses) {
    try {
      const url = new URL(address);
      if (['http:', 'https:'].includes(url.protocol) && !url.username && !url.password) return url.href;
    } catch { /* Imported addresses can be non-navigable. */ }
  }
}

export function EntryDetails({ row, onBack, onEdit, onDelete, onFavorite, favoritePending }: {
  row: LibraryRow; onBack: () => void; onEdit: (entry?: Entry) => void;
  onDelete: (id: string) => void; onFavorite: () => void; favoritePending: boolean;
}) {
  const [entry, setEntry] = useState<Entry>();
  const [revealed, setRevealed] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    if (row.kind !== 'method') void request('read', { id: row.id }).then(value => {
      if (active.current) setEntry(value);
    }, failure => { if (active.current) setError(errorMessage(failure)); });
    return () => { active.current = false; };
  }, [row.id, row.kind, row.revision]);

  async function copy(field: '用户名' | '密码' | '笔记') {
    try {
      const latest = await request('read', { id: row.id });
      if (!active.current) return;
      const value = field === '用户名' && latest.kind === 'login' ? latest.username : latest.secret;
      await navigator.clipboard.writeText(value);
      setError('');
      setNotice('已复制' + field);
    } catch (failure) { setError(errorMessage(failure)); }
  }
  function copyButton(field: '用户名' | '密码' | '笔记') {
    return <button type="button" class="quiet" aria-label={'复制' + field} title={'复制' + field}
      onClick={() => void copy(field)}><Icon name="copy" /></button>;
  }
  const link = website(row);
  return <section class="record-details stack" aria-label="条目详情">
    <div class="cluster between record-actions">
      <button class="quiet back detail-back" type="button" onClick={onBack}><Icon name="back" />返回列表</button>
      <div class="cluster">
        <button class="quiet favorite-action" type="button" aria-label={row.favorite ? '取消收藏' : '收藏条目'}
          title={row.favorite ? '取消收藏' : '收藏条目'} aria-pressed={!!row.favorite} disabled={favoritePending} onClick={onFavorite}><Icon name="star" /></button>
        <button type="button" class="button" disabled={row.kind !== 'method' && !entry} onClick={() => onEdit(entry)}>编辑</button>
      </div>
    </div>
    <header class="record-identity">
      {row.kind === 'login' ? <AccountMark value={row.title} /> : <span class="note-mark"><Icon name={row.kind === 'note' ? 'note' : 'globe'} /></span>}
      <div><small>{row.kind === 'login' ? '登录账号' : row.kind === 'method' ? '登录方式' : '安全笔记'}</small><h2>{row.title}</h2></div>
    </header>
    <dl class="record-fields">
      {row.kind === 'login' && <>
        <div><dt>用户名</dt><dd>{row.username || '未填写'}</dd>{copyButton('用户名')}</div>
        <div><dt>密码</dt><dd class="record-secret">{revealed ? entry?.secret || '未填写' : '••••••••'}</dd>
          <div class="cluster"><button type="button" class="quiet" disabled={!entry} aria-label={revealed ? '隐藏密码' : '显示密码'}
            title={revealed ? '隐藏密码' : '显示密码'} aria-pressed={revealed} onClick={() => setRevealed(!revealed)}><Icon name={revealed ? 'eyeOff' : 'eye'} /></button>
            {copyButton('密码')}</div></div>
      </>}
      {row.kind !== 'note' && <div><dt>网站</dt><dd>{row.kind === 'login' ? row.urls.join('\n') || '未填写' : row.origin}</dd>
        {link && <button class="quiet" type="button" aria-label="转至网站" title="转至网站" onClick={() => {
          void browser.tabs.create({ url: link }).catch(failure => setError(errorMessage(failure)));
        }}><Icon name="external" /></button>}</div>}
      {row.kind === 'note' && entry && <div><dt>笔记</dt><dd>{entry.secret || '未填写'}</dd>{copyButton('笔记')}</div>}
      {row.kind === 'method' && <div><dt>登录方式</dt><dd>{row.tag.method}</dd></div>}
      {row.kind === 'method' && row.tag.remark && <div><dt>账号备注</dt><dd>{row.tag.remark}</dd></div>}
      {row.kind === 'login' && entry?.note && <div><dt>备注</dt><dd>{entry.note}</dd></div>}
    </dl>
    {row.kind !== 'method' && <footer><DeleteEntry row={row} onDelete={onDelete} /></footer>}
    {error && <p class="error" role="alert">{error}</p>}
    {notice && <p class="success" role="status">{notice}</p>}
  </section>;
}
