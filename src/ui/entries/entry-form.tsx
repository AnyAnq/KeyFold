import { useState } from 'preact/hooks';
import { generatePassword } from '../../fill/protocol';
import { defaultPasswordOptions, PasswordRules } from '../password-rules';
import { httpsOrigin, uriMatchModes, type Entry, type EntryInput, type EntrySummary, type UriMatchMode, type UriRule } from '../../vault/model';
import { uriMatchLabels } from '../../fill/uri-match';
import { errorMessage, request } from '../client';
import { DeleteEntry } from './entry-delete';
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
  const [uriRules, setUriRules] = useState<UriRule[]>(website?.uriRules ?? []);
  const [excludedOrigins, setExcludedOrigins] = useState(() => website?.urls.map(httpsOrigin)
    .filter((origin): origin is string => !!origin && !website.origins.includes(origin)) ?? []);
  const [secret, setSecret] = useState(generated?.password ?? original?.secret ?? '');
  const [note, setNote] = useState(website?.note ?? '');
  const [visible, setVisible] = useState(false);
  const [generator, setGenerator] = useState(false);
  const [options, setOptions] = useState(defaultPasswordOptions);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const addresses = [...new Set(urls.split(/\r?\n/).map((url) => url.trim()).filter(Boolean))];
  const availableOrigins = [...new Set(addresses.map(httpsOrigin).filter((origin) => origin !== undefined))];

  function changeRule(url: string, mode: UriMatchMode, pattern?: string) {
    setUriRules(rules => [...rules.filter(rule => rule.url !== url), ...(mode === 'host' ? [] : [{ url, mode, pattern }])]);
  }

  async function save() {
    setBusy(true);
    setError('');
    try {
      const entry: EntryInput = kind === 'note' ? { kind, title, secret } : {
        kind, title, secret, note, username, urls: addresses, origins: availableOrigins.filter((origin) => !excludedOrigins.includes(origin)),
        uriRules: uriRules.filter(rule => addresses.includes(rule.url)),
      };
      const result = await request('save', { entry, id: original?.id, expectedRevision: original?.revision });
      onSave(result);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  return <form class="entry-form stack" autoComplete="off" onSubmit={(event) => { event.preventDefault(); void save(); }}>
    <div class="cluster between">
      <button type="button" class="quiet back" disabled={busy} onClick={onBack}><Icon name="back" />返回</button>
      {original && <DeleteEntry row={original} disabled={busy} onDelete={onDelete} />}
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
      {availableOrigins.length > 0 && <details open={Boolean(website?.uriRules?.length)}>
        <summary>网址匹配方式</summary>
        <div class="stack">
          <p class="muted small">基础域名可包含同一基础域下的子域。前缀和正则仅在所填网址的来源内匹配。</p>
          {addresses.filter(httpsOrigin).map(url => {
            const rule = uriRules.find(rule => rule.url === url);
            return <div class="stack" key={url}>
              <label class="wrap">{url}<select aria-label={`匹配方式 ${url}`} value={rule?.mode ?? 'host'}
                onChange={event => changeRule(url, event.currentTarget.value as UriMatchMode)}>
                {uriMatchModes.map(mode => <option key={mode} value={mode}>{uriMatchLabels[mode]}</option>)}
              </select></label>
              {rule?.mode === 'regex' && <label>正则表达式<input required maxLength={512} spellcheck={false}
                value={rule.pattern ?? ''} onInput={event => changeRule(url, 'regex', event.currentTarget.value)} /></label>}
            </div>;
          })}
        </div>
      </details>}
      <label>备注<textarea rows={2} value={note} maxLength={64_000} onInput={(event) => setNote(event.currentTarget.value)} /></label>
    </> : <label>笔记<textarea rows={7} value={secret} maxLength={64_000} onInput={(event) => setSecret(event.currentTarget.value)} /></label>}
    {error && <p class="error" role="alert">{error}</p>}
    <footer class="record-form-footer">
      <button type="button" class="button" disabled={busy} onClick={onBack}>取消</button>
      <button type="submit" class="primary" disabled={busy}>{busy ? '正在保存…' : '保存'}</button>
    </footer>
  </form>;
}
