import { useRef, useState } from 'preact/hooks';
import { generatePassword } from '../../fill/protocol';
import { defaultPasswordOptions, PasswordRules } from '../password-rules';
import { httpsOrigin, type Entry, type EntryInput, type EntrySummary } from '../../vault/model';
import { errorMessage, request } from '../client';
import { Icon } from '../action-row';
import { type GeneratedDraft } from '../../fill/protocol';

export function EntryForm({ original, kind, site, generated, onBack, onSave, onDelete }: {
  original?: Entry;
  kind: EntryInput['kind'];
  site: string | null;
  generated?: GeneratedDraft;
  onBack: () => void;
  onSave: (entry: EntrySummary) => void;
  onDelete: (id: string) => void;
}) {
  const website = original?.kind === 'login' ? original : undefined;
  const [title, setTitle] = useState(original?.title ?? (generated ? new URL(generated.origin).hostname : ''));
  const [username, setUsername] = useState(website?.username ?? generated?.username ?? '');
  const [urls, setUrls] = useState(website?.urls.join('\n') ?? site ?? '');
  const [excludedOrigins, setExcludedOrigins] = useState(() => website?.urls.map(httpsOrigin)
    .filter((origin): origin is string => !!origin && !website.origins.includes(origin)) ?? []);
  const [secret, setSecret] = useState(generated?.password ?? original?.secret ?? '');
  const [note, setNote] = useState(website?.note ?? '');
  const [visible, setVisible] = useState(false);
  const [generator, setGenerator] = useState(false);
  const [options, setOptions] = useState(defaultPasswordOptions);
  const deleteDialog = useRef<HTMLDialogElement>(null);
  const [deleteError, setDeleteError] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const addresses = urls.split(/\r?\n/).map((url) => url.trim()).filter(Boolean);
  const availableOrigins = [...new Set(addresses.map(httpsOrigin).filter((origin) => origin !== undefined))];

  async function save() {
    setBusy(true);
    setError('');
    try {
      const entry: EntryInput = kind === 'note' ? { kind, title, secret } : {
        kind, title, secret, note, username, urls: addresses, origins: availableOrigins.filter((origin) => !excludedOrigins.includes(origin)),
      };
      const result = await request('save', { entry, id: original?.id, expectedRevision: original?.revision });
      onSave(result);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!original) return;
    setBusy(true);
    setDeleteError('');
    try {
      await request('remove', { id: original.id, expectedRevision: original.revision });
      onDelete(original.id);
    } catch (failure) {
      setDeleteError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  return <form class="entry-form stack" autoComplete="off" onSubmit={(event) => { event.preventDefault(); void save(); }}>
    <div class="cluster between">
      <button type="button" class="quiet back" onClick={onBack}><Icon name="back" />返回列表</button>
      {original && <button type="button" class="quiet danger" aria-haspopup="dialog" disabled={busy} onClick={() => {
        setDeleteError('');
        deleteDialog.current?.showModal();
      }}>删除条目</button>}
    </div>
    <h1>{original ? '编辑条目' : kind === 'login' ? '添加登录' : '新建安全笔记'}</h1>
    <label>名称<input required maxLength={200} value={title} onInput={(event) => setTitle(event.currentTarget.value)} /></label>
    {kind === 'login' ? <>
      <label>用户名<input maxLength={1024} value={username} onInput={(event) => setUsername(event.currentTarget.value)} /></label>
      <div class="form-field">
        <label htmlFor="entry-password">密码</label>
        <div class="unlock-input">
          <input id="entry-password" type={visible ? 'text' : 'password'} value={secret} maxLength={64_000}
            autoComplete="new-password" onInput={(event) => setSecret(event.currentTarget.value)} />
          <button type="button" class="quiet" aria-label={visible ? '隐藏' : '显示'} title={visible ? '隐藏密码' : '显示密码'}
            aria-pressed={visible} onClick={() => setVisible(!visible)}><Icon name={visible ? 'eyeOff' : 'eye'} /></button>
        </div>
        <button type="button" class="quiet" aria-expanded={generator} disabled={busy} onClick={() => setGenerator(value => !value)}>生成密码</button>
        {generator && <div class="stack">
          <PasswordRules options={options} onChange={setOptions} />
          <button type="button" class="button" disabled={busy} onClick={() => {
            try {
              setSecret(generatePassword(options.length, options.symbols));
              setGenerator(false);
              setError('');
            } catch (failure) { setError(errorMessage(failure)); }
          }}>使用生成的密码</button>
        </div>}
      </div>
      <label>网址（每行一个）<textarea rows={2} value={urls} spellcheck={false} onInput={(event) => setUrls(event.currentTarget.value)} /></label>
      {availableOrigins.length > 0 && <fieldset class="field">
        <legend>允许填充的网站</legend>
        {availableOrigins.map((origin) => <label class="check" key={origin}>
          <input type="checkbox" checked={!excludedOrigins.includes(origin)} onChange={(event) => {
            setExcludedOrigins(event.currentTarget.checked ? excludedOrigins.filter((item) => item !== origin) : [...excludedOrigins, origin]);
          }} />{origin}
        </label>)}
      </fieldset>}
      <label>备注<textarea rows={2} value={note} maxLength={64_000} onInput={(event) => setNote(event.currentTarget.value)} /></label>
    </> : <label>笔记<textarea rows={7} value={secret} maxLength={64_000} onInput={(event) => setSecret(event.currentTarget.value)} /></label>}
    {error && <p class="error" role="alert">{error}</p>}
    <button type="submit" class="primary" disabled={busy}>{busy ? '正在保存…' : '保存'}</button>
    {original && <dialog ref={deleteDialog} class="entry-delete-dialog" aria-labelledby="entry-delete-title"
      onCancel={(event) => { if (busy) event.preventDefault(); }}>
      <h2 id="entry-delete-title">删除这条记录？</h2>
      <p>条目将移入回收站，可以在管理页恢复。</p>
      {deleteError && <p class="error" role="alert">{deleteError}</p>}
      <div class="cluster">
        <button type="button" class="quiet" autofocus disabled={busy} onClick={() => deleteDialog.current?.close()}>取消</button>
        <button type="button" class="button danger" disabled={busy} onClick={() => void remove()}>{busy ? '正在删除…' : '确认删除'}</button>
      </div>
    </dialog>}
  </form>;
}
