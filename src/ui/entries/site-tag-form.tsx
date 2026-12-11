import { useState } from 'preact/hooks';
import type { LibraryTag, MethodLibrary } from '../../messages';
import { Icon } from '../action-row';
import { errorMessage, request } from '../client';
import { TagFields } from '../site-method';
import { httpsOrigin, methodUpgradeNotice, type LoginTag } from '../../vault/model';

export function SiteTagForm({ library, original, site, onBack, onSaved }: {
  library: MethodLibrary;
  original?: LibraryTag;
  site: string | null;
  onBack: () => void;
  onSaved: (message: string, origin?: string) => void;
}) {
  const [address, setAddress] = useState(original?.origin ?? httpsOrigin(site ?? '') ?? '');
  const [tag, setTag] = useState<LoginTag>(original?.tag ?? { method: '', remark: '' });
  const [removing, setRemoving] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function save(value: LoginTag | null) {
    setBusy(true);
    setError('');
    try {
      const input = address.trim();
      const bareHost = /^[^:/?#\\@\s]+(?::\d+)?(?:[/?#]|$)/u.test(input);
      const origin = httpsOrigin(bareHost ? 'https://' + input : input);
      if (!origin) throw new Error('请填写有效的 HTTPS 网站。');
      let revision = original?.revision ?? null;
      if (!original) {
        const state = await request('method-state', { scope: 'library', origin });
        if (state?.vaultId !== library.vaultId) throw new Error('密码库已变化，请返回重新打开。');
        if (state.tag) throw new Error('这个网站已有登录方式，请返回修改。');
        revision = state.revision;
      }
      await request('method-write', { scope: 'library', vaultId: library.vaultId, origin, revision, tag: value });
      onSaved(value ? '已保存登录方式' : '已移除登录方式', value ? origin : undefined);
    } catch (failure) { setError(errorMessage(failure)); }
    finally { setBusy(false); }
  }

  return <form class="entry-form stack" autoComplete="off" onSubmit={event => { event.preventDefault(); void save(tag); }}>
    <div class="cluster between">
      <button type="button" class="quiet back" disabled={busy} onClick={onBack}><Icon name="back" />返回</button>
      {original && !removing && <button type="button" class="quiet danger" onClick={() => setRemoving(true)}>移除登录方式</button>}
    </div>
    <h1>{original ? '修改登录方式' : '添加登录方式'}</h1>
    {removing ? <>
      <p>将 {original?.origin} 的登录方式移入回收站？</p>
      <div class="cluster">
        <button type="button" class="quiet" autofocus disabled={busy} onClick={() => setRemoving(false)}>取消</button>
        <button type="button" class="button danger" disabled={busy} onClick={() => void save(null)}>确认移除</button>
      </div>
    </> : <>
      <label>网站地址<input required inputMode="url" maxLength={4096} spellcheck={false} readOnly={!!original}
        value={address} placeholder="例如 example.com" onInput={e => setAddress(e.currentTarget.value)} /></label>
      <TagFields tag={tag} onChange={setTag} />
      {library.upgrade && <small class="muted">{methodUpgradeNotice}</small>}
      <footer class="record-form-footer"><button type="button" class="button" disabled={busy} onClick={onBack}>取消</button><button type="submit" class="primary" disabled={busy}>保存登录方式</button></footer>
    </>}
    {error && <p class="error" role="alert">{error}</p>}
  </form>;
}
