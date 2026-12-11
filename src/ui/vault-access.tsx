import { useCallback, useState } from 'preact/hooks';
import { errorMessage, request } from './client';
import { Icon } from './action-row';
import type { VaultStatus } from '../messages';

export function Brand() {
  return <span class="brand"><img class="pocket" src="/keyfold.svg" width="32" height="32" alt="" /><span>KeyFold</span><small class="brand-cn">钥夹</small></span>;
}

function ConfirmVaultReset({ vaultId, onCancel, onStatus }: {
  vaultId: string; onCancel: () => void; onStatus: (status: VaultStatus) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function confirm() {
    if (busy) return;
    setBusy(true); setError('');
    try { onStatus(await request('reset-vault', { vaultId })); }
    catch (failure) { setError(errorMessage(failure)); setBusy(false); }
  }
  return <section class="data-section stack" aria-labelledby="reset-title">
    <h2 id="reset-title">重置此浏览器的密码库？</h2>
    <p>将删除此浏览器中的 KeyFold 数据、PIN 和设置。仅保存在本机的密码和笔记将永久丢失。</p>
    <p class="muted">可使用已有的加密备份或自有存储恢复。</p>
    {error && <p class="error" role="alert">{error}</p>}
    <div class="cluster">
      <button type="button" class="button" autoFocus disabled={busy} onClick={onCancel}>取消</button>
      <button type="button" class="button danger" disabled={busy} onClick={() => void confirm()}>{busy ? '正在清除…' : '确认重置'}</button>
    </div>
  </section>;
}

export function LockedVault({ status, onStatus }: {
  status: Extract<VaultStatus, { state: 'locked' }>; onStatus: (status: VaultStatus) => void;
}) {
  const [method, setMethod] = useState<'master' | 'pin'>('pin');
  const [value, setValue] = useState('');
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirmReset, setConfirmReset] = useState(false);
  const [help, setHelp] = useState(false);
  const usePin = status.pinOnly || status.hasPin && method === 'pin';
  const label = usePin ? 'PIN' : '主密码';
  const focusInput = useCallback((input: HTMLInputElement | null) => input?.focus(), []);

  function choose(next: typeof method) {
    setMethod(next); setValue(''); setVisible(false); setError('');
  }
  async function unlock() {
    setBusy(true); setError('');
    try {
      const result = usePin ? await request('unlock-pin', { pin: value }) : await request('unlock', { password: value });
      setValue('');
      onStatus(result);
    } catch (failure) {
      setValue(''); setVisible(false);
      setError(errorMessage(failure));
      if (usePin) await request('status').then(onStatus, () => undefined);
    } finally { setBusy(false); }
  }

  if (confirmReset && status.vaultId) return <ConfirmVaultReset vaultId={status.vaultId} onStatus={onStatus} onCancel={() => setConfirmReset(false)} />;
  if (status.hasPin === undefined && !status.pinOnly) return <p class="muted" aria-busy="true">正在读取解锁方式…</p>;
  return <form class="lock-screen stack" onSubmit={event => { event.preventDefault(); void unlock(); }}>
    <header class="lock-heading"><span class="vault-lock" aria-hidden="true"><Icon name="lock" /></span>
      <h1>解锁密码库</h1></header>
    <div class="form-field"><label htmlFor="unlock-secret">{label}</label><div class="unlock-input">
      <input key={label} ref={focusInput} id="unlock-secret" type={visible ? 'text' : 'password'} required
        autoComplete={usePin ? 'off' : 'current-password'} inputMode={usePin ? 'numeric' : undefined}
        placeholder={usePin ? '6 位数字' : undefined}
        pattern={usePin ? '[0-9]{6}' : undefined} maxLength={usePin ? 6 : 1024}
        value={value} onInput={e => setValue(e.currentTarget.value)} />
      <button type="button" class="quiet" aria-label={(visible ? '隐藏' : '显示') + label} aria-pressed={visible}
        onClick={() => setVisible(!visible)}><Icon name={visible ? 'eyeOff' : 'eye'} /></button>
    </div></div>
    {error && <p class="error" role="alert">{error}</p>}
    <button type="submit" class="primary" disabled={busy}>{busy ? '正在处理…' : '解锁'}</button>
    <div class="unlock-links">
      {status.hasPin && !status.pinOnly && <button type="button" class="quiet" disabled={busy} onClick={() => choose(usePin ? 'master' : 'pin')}>使用{usePin ? '主密码' : 'PIN'}</button>}
      <button type="button" class="quiet" aria-expanded={help} disabled={busy} onClick={() => setHelp(!help)}>解锁遇到问题？</button>
    </div>
    {help && <button type="button" class="quiet danger" disabled={busy || !status.vaultId} onClick={() => { setValue(''); setConfirmReset(true); }}>重置密码库</button>}
  </form>;
}
