import { useEffect, useState } from 'preact/hooks';
import { browser } from 'wxt/browser';
import { reminderBlocksPrefix, type ChooserMode } from '../fill/protocol';
import { vaultIdleMinutes, type LockPolicy, type VaultStatus } from '../messages';
import { errorMessage, request } from './client';
import { SiteMethodControl } from './site-method';
import { ActionRow, Icon } from './action-row';
import { PinAccess } from './pin-access';

interface SecurityProps {
  pinOnly: boolean;
  lockPolicy: LockPolicy;
  onStatus: (status: VaultStatus) => void;
  onVaultChanged: (message: string) => void;
}

function LockSettings({ lockPolicy, onStatus }: Pick<SecurityProps, 'lockPolicy' | 'onStatus'>) {
  const [mode, setMode] = useState(lockPolicy.mode);
  const [minutes, setMinutes] = useState(String(lockPolicy.mode === 'idle' ? lockPolicy.minutes : vaultIdleMinutes));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const options = [
    ['idle', '按空闲时间锁定', '关闭弹窗继续计时，重启浏览器需要解锁。'],
    ['daily', '每天解锁一次', '当天重启浏览器仍可使用，本地日期变化后重新解锁。'],
    ['manual', '永不自动锁定', '重启浏览器仍保持解锁，可随时手动锁定。'],
  ] as const;

  async function save() {
    setBusy(true); setError(''); setNotice('');
    try {
      onStatus(await request('set-lock-policy', mode === 'idle' ? { mode, minutes: Number(minutes) } : { mode }));
      setNotice('已保存锁定设置。');
    } catch (failure) { setError(errorMessage(failure)); }
    finally { setBusy(false); }
  }
  return <form class="data-section stack" onInput={() => { setNotice(''); setError(''); }}
    onSubmit={event => { event.preventDefault(); if (!busy) void save(); }}>
    <h2 id="lock-options-title">自动锁定</h2>
    <fieldset class="lock-options" aria-labelledby="lock-options-title" disabled={busy}>
      {options.map(([value, title, detail]) => <div class="lock-option" key={value}>
        <label><input type="radio" name="lock-mode" value={value} checked={mode === value} onChange={() => setMode(value)} />
          <span><strong>{title}</strong><small>{detail}</small></span>
        </label>
        {value === 'idle' && mode === 'idle' && <label class="idle-duration">空闲时间
          <input required type="number" inputMode="numeric" min="1" step="1" value={minutes} onInput={event => setMinutes(event.currentTarget.value)} />分钟
        </label>}
      </div>)}
    </fieldset>
    {mode !== 'idle' && <p class="small muted">能打开此浏览器配置的人也能打开已解锁的密码库。</p>}
    {error && <p class="error" role="alert">{error}</p>}
    {notice && <p class="success" role="status">{notice}</p>}
    <button type="submit" class="primary" disabled={busy}>{busy ? '正在保存…' : '保存锁定设置'}</button>
  </form>;
}

function ChangePassword({ pinOnly, onStatus, onVaultChanged }: SecurityProps) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  async function update() {
    if (next !== confirm) {
      setError('两次输入的新主密码不同。');
      return;
    }
    setNotice('');
    setBusy(true);
    setError('');
    try {
      if (pinOnly) {
        onStatus(await request('set-master-password', { pin: current, password: next }));
        setCurrent(''); setNext(''); setConfirm(''); setNotice('已设置主密码，本机 PIN 仍可解锁。');
      } else {
        await request('change-master-password', { current, next });
        onVaultChanged('已更新主密码。请用新主密码解锁。');
      }
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  return <form class="data-section stack" onSubmit={(event) => { event.preventDefault(); void update(); }}>
    <h2>{pinOnly ? '设置主密码' : '更换主密码'}</h2>
    {pinOnly && <p class="muted">设置后可用主密码解锁，并在其他设备恢复云端密码库。</p>}
    <label>{pinOnly ? '当前 PIN' : '当前主密码'}<input required type="password" autoComplete={pinOnly ? 'off' : 'current-password'} inputMode={pinOnly ? 'numeric' : undefined} pattern={pinOnly ? '[0-9]{6}' : undefined} value={current} maxLength={pinOnly ? 6 : 1024} onInput={(event) => setCurrent(event.currentTarget.value)} /></label>
    <label>新主密码<input required type="password" autoComplete="new-password" value={next} minLength={12} maxLength={1024} onInput={(event) => setNext(event.currentTarget.value)} /></label>
    <label>确认新主密码<input required type="password" autoComplete="new-password" value={confirm} minLength={12} maxLength={1024} onInput={(event) => setConfirm(event.currentTarget.value)} /></label>
    {error && <p class="error" role="alert">{error}</p>}
    {notice && <p class="success" role="status">{notice}</p>}
    <button type="submit" class="primary" disabled={busy}>{busy ? '正在保存…' : pinOnly ? '设置主密码' : '更换主密码'}</button>
  </form>;
}

export function lockPolicyLabel(policy: LockPolicy) {
  if (policy.mode === 'idle') return `空闲 ${policy.minutes} 分钟后锁定`;
  return policy.mode === 'daily' ? '每天首次使用时解锁' : '仅手动锁定';
}

export function SecurityPanel(props: SecurityProps) {
  const [tool, setTool] = useState<'password' | 'pin' | 'lock'>();
  if (tool) return <section class="stack">
    <button class="quiet back" type="button" onClick={() => setTool(undefined)}><Icon name="back" />返回解锁与安全</button>
    {tool === 'lock' && <LockSettings lockPolicy={props.lockPolicy} onStatus={props.onStatus} />}
    {tool === 'password' && <ChangePassword {...props} />}
    {tool === 'pin' && <PinAccess pinOnly={props.pinOnly} onOpen={props.onStatus} />}
  </section>;
  return <section class="stack"><h1>解锁与安全</h1><div class="action-list">
    <ActionRow icon="clock" title="自动锁定" detail={lockPolicyLabel(props.lockPolicy)} onClick={() => setTool('lock')} />
    <ActionRow icon="lock" title={props.pinOnly ? '设置主密码' : '更换主密码'} detail="用于解锁密码库和在新设备恢复" onClick={() => setTool('password')} />
    <ActionRow icon="pin" title="本机 PIN" detail="管理此浏览器的 6 位解锁码" onClick={() => setTool('pin')} />
  </div>
  </section>;
}

export function ReminderSettings() {
  const [autoFill, setAutoFill] = useState<boolean>();
  const [autoFillBusy, setAutoFillBusy] = useState(false);
  const [chooser, setChooser] = useState<ChooserMode>();
  const [chooserBusy, setChooserBusy] = useState(false);
  const [reminders, setReminders] = useState<boolean>();
  const [blocked, setBlocked] = useState<string[]>([]);
  const [error, setError] = useState('');
  useEffect(() => {
    void request('auto-fill-enabled').then(setAutoFill, failure => setError(errorMessage(failure)));
    void request('chooser-mode').then(setChooser, failure => setError(errorMessage(failure)));
    void request('save-reminders').then(setReminders, failure => setError(errorMessage(failure)));
  }, []);
  useEffect(() => {
    const refresh = () => { void request('blocked-reminder-sites').then(setBlocked, failure => setError(errorMessage(failure))); };
    refresh();
    const changed = (changes: Record<string, unknown>, area: string) => {
      if (area === 'local' && Object.keys(changes).some(key => key.startsWith(reminderBlocksPrefix))) refresh();
    };
    browser.storage.onChanged.addListener(changed);
    return () => browser.storage.onChanged.removeListener(changed);
  }, []);
  async function changeAutoFill(enabled: boolean) {
    setAutoFill(enabled);
    setAutoFillBusy(true);
    setError('');
    try { await request('set-auto-fill', { enabled }); }
    catch (failure) { setAutoFill(!enabled); setError(errorMessage(failure)); }
    finally { setAutoFillBusy(false); }
  }
  async function changeChooser(mode: ChooserMode) {
    setChooserBusy(true);
    setError('');
    try { setChooser(await request('set-chooser-mode', { mode })); }
    catch (failure) { setError(errorMessage(failure)); }
    finally { setChooserBusy(false); }
  }
  async function changeReminders(enabled: boolean) {
    setReminders(undefined);
    setError('');
    try { setReminders(await request('set-save-reminders', { enabled })); }
    catch (failure) { setReminders(!enabled); setError(errorMessage(failure)); }
  }
  return <section class="stack"><h1>自动填充与提醒</h1>
    <label class="check"><input type="checkbox" aria-label="打开网页时自动填充" checked={autoFill === true} disabled={autoFill === undefined || autoFillBusy}
      onChange={event => void changeAutoFill(event.currentTarget.checked)} />
      <span><strong>打开网页时自动填充</strong><br /><small class="muted">密码库已解锁且网站只匹配一个账号时填入登录字段。</small></span>
    </label>
    <label>网页填充候选<select value={chooser ?? 'focus'} disabled={!chooser || chooserBusy}
      onChange={event => void changeChooser(event.currentTarget.value as ChooserMode)}>
      <option value="focus">聚焦登录字段时显示</option>
      <option value="button">点击字段旁的 KeyFold 图标时显示</option>
      <option value="off">关闭网页候选</option>
    </select></label>
    <label class="check"><input type="checkbox" aria-label="登录后提醒保存密码" checked={reminders === true} disabled={reminders === undefined}
      onChange={event => void changeReminders(event.currentTarget.checked)} />
      <span><strong>登录后提醒保存密码</strong><br /><small class="muted">解锁后，提交 HTTPS 登录表单时提醒保存新账号或更新密码。</small></span>
    </label>
    <SiteMethodControl />
    {blocked.length > 0 && <details><summary>已屏蔽保存提醒的网站（{blocked.length}）</summary>
      {blocked.map(origin => <div key={origin} class="cluster between">
        <span class="small">{new URL(origin).host}</span>
        <button type="button" class="quiet" aria-label={'恢复 ' + origin + ' 的提醒'} onClick={() => {
          void request('unblock-reminder-site', { origin }).then(setBlocked, failure => setError(errorMessage(failure)));
        }}>恢复提醒</button>
      </div>)}
    </details>}
    {error && <p class="error" role="alert">{error}</p>}
  </section>;
}
