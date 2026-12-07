import { useEffect, useState } from 'preact/hooks';
import type { VaultStatus } from '../messages';
import { errorMessage, request } from './client';

export function PinAccess({ create = false, pinOnly = false, onOpen, onBusyChange }: {
  create?: boolean; pinOnly?: boolean; onOpen: (status: VaultStatus) => void; onBusyChange?: (busy: boolean) => void;
}) {
  const [enabled, setEnabled] = useState<boolean | undefined>(create ? false : undefined);
  const [current, setCurrent] = useState('');
  const [pin, setPin] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  function refresh() {
    return request('pin-enabled').then(setEnabled, (failure: unknown) => setError(errorMessage(failure)));
  }
  useEffect(() => { if (!create) void refresh(); }, [create]);

  async function submit(disable = false) {
    if (busy) return;
    setError(''); setNotice('');
    if (!disable && pin !== confirm) { setError('两次输入的 PIN 不同。'); return; }
    setBusy(true);
    onBusyChange?.(true);
    try {
      const status = create ? await request('create-pin-vault', { pin })
        : await request('configure-pin', { current, pin: disable ? null : pin });
      setCurrent(''); setPin(''); setConfirm('');
      setEnabled(!disable);
      setNotice(disable ? '已停用本机 PIN。' : '已保存本机 PIN。');
      onOpen(status);
    } catch (failure) {
      setCurrent('');
      setError(errorMessage(failure));
      if (!create) await refresh();
    } finally { setBusy(false); onBusyChange?.(false); }
  }

  const inputProps = { type: 'password', inputMode: 'numeric', pattern: '[0-9]{6}', maxLength: 6, autoComplete: 'off', required: true } as const;
  const Heading = create ? 'h1' : 'h2';
  return <form class="access-form stack" onSubmit={event => { event.preventDefault(); void submit(); }}>
    <header class="view-heading"><Heading>{enabled ? '更换本机 PIN' : '设置本机 PIN'}</Heading>
      <p class="muted">{create ? '用 6 位数字解锁此浏览器中的密码库。' : '这个 PIN 用于解锁当前浏览器中的密码库。'}</p>
    </header>
    {enabled !== undefined && <>
      {enabled && <label>当前 PIN<input {...inputProps} value={current} onInput={e => setCurrent(e.currentTarget.value)} /></label>}
      <label>新 PIN<input {...inputProps} autoFocus={create} value={pin} onInput={e => setPin(e.currentTarget.value)} /></label>
      <label>确认 PIN<input {...inputProps} value={confirm} onInput={e => setConfirm(e.currentTarget.value)} /></label>
      <button type="submit" class="primary" disabled={busy}>保存 PIN</button>
      {enabled && !pinOnly && <button type="button" class="quiet" disabled={busy || current.length !== 6} onClick={() => void submit(true)}>停用本机 PIN</button>}
    </>}
    {error && <p class="error" role="alert">{error}</p>}
    {notice && <p class="success" role="status">{notice}</p>}
  </form>;
}
