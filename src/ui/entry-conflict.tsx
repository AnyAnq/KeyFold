import { useState } from 'preact/hooks';
import type { CloudPreview } from '../sync/service';
import type { Entry } from '../vault/model';

type Side = 'local' | 'remote';
const sides = [['local', '本机'], ['remote', '云端']] as const;

export function EntryConflict({ conflict, choice, choose, disabled }: {
  conflict: CloudPreview['conflicts'][number]; choice?: Side; choose: (side: Side) => void; disabled: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const { id, local, remote } = conflict;
  return <fieldset class="stack" disabled={disabled}>
    <legend>{local?.title ?? remote?.title}</legend>
    {sides.map(([side, label]) => {
      const entry = conflict[side];
      return <label class="check" key={side}>
        <input type="radio" name={id} checked={choice === side} onChange={() => choose(side)} />
        <span>{entry && !entry.trashedAt ? `保留${label}版本` : `采用${label}的删除`}
          {entry?.trashedAt && <small class="muted"> · 在回收站</small>}
          {entry && <small class="muted"><br />{entry.title}{entry.kind === 'login' && entry.username ? ` · ${entry.username}` : ''}</small>}
        </span>
      </label>;
    })}
    <details onToggle={event => setExpanded(event.currentTarget.open)}>
      <summary>比较本机与云端内容</summary>
      {expanded && sides.map(([side, label]) => <section key={side} class="cloud-conflict-details">
        <strong>{label}</strong><EntryDetails entry={conflict[side]} />
      </section>)}
    </details>
  </fieldset>;
}

function EntryDetails({ entry }: { entry: Entry | null }) {
  if (!entry) return <p>已删除</p>;
  return <dl>
    <dt>状态</dt><dd>{entry.trashedAt ? '在回收站' : '密码库中'}{entry.favorite ? ' · 已收藏' : ''}</dd>
    <dt>名称</dt><dd>{entry.title}</dd>
    {entry.kind === 'login' && <>
      <dt>用户名</dt><dd>{entry.username || '空'}</dd>
      <dt>网址</dt><dd>{entry.urls.join('\n') || '空'}</dd>
      <dt>允许填充的网站</dt><dd>{entry.origins.join('\n') || '无'}</dd>
    </>}
    <dt>{entry.kind === 'login' ? '密码' : '安全笔记'}</dt><dd>{entry.secret || '空'}</dd>
    {entry.note && <><dt>备注</dt><dd>{entry.note}</dd></>}
  </dl>;
}
