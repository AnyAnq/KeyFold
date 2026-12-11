import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { CloudPreview } from '../sync/service';
import type { SyncChoices } from '../sync/merge';
import type { Entry, MethodRecord } from '../vault/model';
import { uriMatchLabels } from '../fill/uri-match';
import { Icon } from './action-row';
import './entry-conflict.css';

type Side = SyncChoices[string];
const sides = ['local', 'remote'] as const;
const source = { local: '本地', remote: '云端' };
const sensitive = new Set(['密码', '安全笔记']);
type Fields = Record<string, string>;

function entryFields(entry: Entry | null): Fields {
  if (!entry) return { 状态: '已删除' };
  const values: Fields = {
    状态: entry.trashedAt ? '在回收站' : '密码库中',
    名称: entry.title,
    收藏: entry.favorite ? '已收藏' : '未收藏',
  };
  if (entry.kind === 'login') {
    values['用户名'] = entry.username;
    values['密码'] = entry.secret;
    values['网址'] = entry.urls.join('\n');
    values['允许填充的网站'] = entry.origins.join('\n');
    if (entry.uriRules?.length) values['匹配方式'] = entry.uriRules.map(rule =>
      [rule.url, uriMatchLabels[rule.mode], rule.pattern].filter(Boolean).join(' · ')).join('\n');
  } else values['安全笔记'] = entry.secret;
  if (entry.note) values['备注'] = entry.note;
  return values;
}

function methodFields(record: MethodRecord): Fields {
  if ('enabled' in record) return { 网站登录方式提醒: record.enabled ? '开启' : '关闭' };
  return {
    网站: record.origin, 登录方式: record.tag?.method ?? '已移除',
    账号备注: record.tag?.remark ?? '', 收藏: record.favorite ? '已收藏' : '未收藏',
    回收站: record.trash?.map(row => [row.tag.method, row.tag.remark, row.favorite && '已收藏',
      new Date(row.trashedAt).toLocaleString('zh-CN')].filter(Boolean).join(' · ')).join('\n') ?? '',
  };
}

function versions(id: string, title: string, local: Fields, remote: Fields) {
  const fields = [...new Set([...Object.keys(local), ...Object.keys(remote)])];
  return { id, title, local, remote, changed: fields.filter(k => local[k] !== remote[k]), same: fields.filter(k => local[k] === remote[k]) };
}
type Row = ReturnType<typeof versions>;

function choiceLabel(row: Row, side: Side) {
  const state = row[side]['状态'];
  return state === '已删除' || state === '在回收站' ? '采用' + source[side] + '的删除' : '保留' + source[side] + '版本';
}

function value(row: Row, side: Side, field: string, reveal = false) {
  const content = row[side][field];
  if (!content) return '—';
  if (sensitive.has(field) && !reveal) return <span aria-label="内容已隐藏">••••••••</span>;
  return content;
}

function Comparison({ row, choice, onChoose }: { row: Row; choice?: Side; onChoose: (side: Side) => void }) {
  const [revealed, setRevealed] = useState(false);
  const secret = [...row.changed, ...row.same].find(k => sensitive.has(k));
  return <div class="merge-comparison">
    <div class="merge-record"><h3>{row.title}</h3>
      {secret && <button type="button" class="quiet" aria-pressed={revealed} onClick={() => setRevealed(!revealed)}>
        <Icon name={revealed ? 'eyeOff' : 'eye'} />{revealed ? '隐藏' : '显示'}{secret}
      </button>}</div>
    <table class="merge-table" aria-label={row.title + '的版本对比'}>
      <thead><tr><th scope="col">差异字段</th>{sides.map(side => <th scope="col" key={side}>
        <label class={'merge-choice' + (choice === side ? ' selected' : '')}>
          <input type="radio" name={row.id} value={side} checked={choice === side} onChange={() => onChoose(side)} />
          {choiceLabel(row, side)}
        </label></th>)}</tr></thead>
      <tbody>{row.changed.map(field => <tr key={field}><th scope="row">{field}</th>{sides.map(side =>
        <td key={side} class={choice === side ? 'selected' : ''}>{value(row, side, field, revealed)}</td>)}</tr>)}</tbody>
    </table>
    {row.changed.length === 0 && <p class="small muted">两端的可见内容相同。</p>}
    {!!row.same.length && <details class="merge-same"><summary>相同字段（{row.same.length}）</summary><dl>
      {row.same.map(k => <div key={k}><dt>{k}</dt><dd>{value(row, 'local', k, revealed)}</dd></div>)}
    </dl></details>}
  </div>;
}

export function ConflictMerge({ preview, busy, onConfirm, onCancel }: {
  preview: CloudPreview; busy: boolean; onConfirm: (choices: SyncChoices) => void; onCancel: () => void;
}) {
  const rows = useMemo(() => [
    ...preview.conflicts.map(({ id, local, remote }) =>
      versions(id, local?.title || remote?.title || '已删除条目', entryFields(local), entryFields(remote))),
    ...(preview.methodConflicts ?? []).map(({ id, local, remote }) =>
      versions(id, 'origin' in local ? local.origin : '网站登录方式提醒', methodFields(local), methodFields(remote))),
  ], [preview]);
  const [choices, setChoices] = useState<SyncChoices>({});
  const [index, setIndex] = useState(0);
  const [review, setReview] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const remaining = rows.length - Object.keys(choices).length;
  const row = rows[index];
  useEffect(() => { heading.current?.focus({ preventScroll: true }); heading.current?.scrollIntoView({ block:'nearest' }); }, [index, review]);
  if (!row) return null;

  return <section id="cloud" class="data-section stack merge-page" aria-labelledby="merge-heading">
    <button class="quiet back" type="button" disabled={busy} onClick={review ? () => setReview(false) : onCancel}>
      <Icon name="back" />{review ? '返回版本对比' : '返回云同步'}</button>
    <div class="merge-record"><h2 id="merge-heading" ref={heading} tabIndex={-1}>{review ? '确认合并结果' : '密码合并'}</h2>
      <span class="small muted" aria-live="polite">{remaining ? remaining + ' 项待选择' : '已选 ' + rows.length + ' 项'}</span></div>
    <p class="muted small">{preview.target}</p>
    {review ? <>
      <p>确认后，所选版本将同步到本地和云端。</p>
      <ul class="merge-review">{rows.map((item, i) => {
        const side = choices[item.id];
        if (!side) return null;
        return <li key={item.id}>
        <div class="merge-record"><strong>{item.title}</strong><button class="quiet" type="button" disabled={busy}
          aria-label={'更改' + item.title + '的选择'} onClick={() => { setIndex(i); setReview(false); }}>更改</button></div>
        <p class="small">{choiceLabel(item, side)}</p>
        <dl>{item.changed.map(k => <div key={k}><dt>{k}</dt><dd>{value(item, side, k)}</dd></div>)}</dl>
      </li>; })}</ul>
      <div class="merge-footer"><button type="button" class="button" disabled={busy} onClick={onCancel}>取消合并</button>
        <button type="button" class="primary" disabled={busy || !!remaining} onClick={() => onConfirm(choices)}>
          {busy ? '正在同步…' : '确认合并并同步'}</button></div>
    </> : <>
      <p class="small">两端都修改了以下记录。请为每条记录选择要保留的完整版本。</p>
      <Comparison key={row.id} row={row} choice={choices[row.id]} onChoose={side => setChoices(previous => ({ ...previous, [row.id]: side }))} />
      {rows.length > 1 && <details class="merge-batch"><summary>批量选择版本</summary><div class="cluster">{sides.map(side =>
        <button type="button" key={side} class="button" onClick={() => setChoices(Object.fromEntries(rows.map(item => [item.id, side])))}>
          全部使用{source[side]}</button>)}</div></details>}
      <div class="merge-footer"><div class="merge-pages">
        <button type="button" class="quiet" aria-label="上一条冲突" disabled={!index} onClick={() => setIndex(index - 1)}>‹</button>
        <span class="muted small">第 {index + 1} / {rows.length} 条</span>
        <button type="button" class="quiet" aria-label="下一条冲突" disabled={index === rows.length-1} onClick={() => setIndex(index + 1)}>›</button>
      </div><button type="button" class="primary" disabled={!!remaining} onClick={() => setReview(true)}>预览合并结果</button></div>
    </>}
  </section>;
}
