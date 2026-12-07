import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import { browser } from 'wxt/browser';
import { resetStorageKey, channel, sessionStorageKey, type Reply, type Requests, type Responses, type VaultStatus } from '../messages';

export async function request<K extends keyof Requests>(
  type: K, ...args: undefined extends Requests[K] ? [Requests[K]?] : [Requests[K]]
): Promise<Responses[K]> {
  let response: Reply<Responses[K]> | undefined;
  try {
    response = await browser.runtime.sendMessage({ channel, type, data: args[0] });
  } catch {
    throw new Error('无法连接 KeyPocket 后台，请重新打开页面。');
  }
  if (!response) throw new Error('KeyPocket 后台暂时无响应。');
  if (!response.ok) throw new Error(response.error);
  return response.data;
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : '操作失败，请重试。';
}

export function useVaultStatus() {
  const [status, updateStatus] = useState<VaultStatus>();
  const [error, setError] = useState('');
  const sequence = useRef(0);
  const setStatus = useCallback((result: VaultStatus) => {
    sequence.current++;
    updateStatus(result);
    setError('');
  }, []);
  const refresh = useCallback(() => {
    const latest = ++sequence.current;
    void request('status').then(
      (result) => {
        if (latest !== sequence.current) return;
        updateStatus(result);
        setError('');
      },
      (failure: unknown) => {
        if (latest !== sequence.current) return;
        updateStatus(undefined);
        setError(errorMessage(failure));
      },
    );
  }, []);

  useEffect(() => {
    function sessionChanged(changes: Record<string, { newValue?: unknown }>, area: string) {
      if (area === 'local' && resetStorageKey in changes) {
        updateStatus(current => current?.state === 'open' ? undefined : current);
        refresh();
        return;
      }
      if (area !== 'session' || !(sessionStorageKey in changes)) return;
      if (!changes[sessionStorageKey].newValue) {
        updateStatus((current) => current?.state === 'open' ? { state: 'locked', pinOnly: current.pinOnly } : current);
      }
      refresh();
    }
    refresh();
    browser.storage.onChanged.addListener(sessionChanged);
    window.addEventListener('focus', refresh);
    return () => {
      sequence.current++;
      browser.storage.onChanged.removeListener(sessionChanged);
      window.removeEventListener('focus', refresh);
    };
  }, [refresh]);

  useEffect(() => {
    if (status?.state !== 'open' || status.expiresAt === null) return;
    const expiresAt = status.expiresAt;
    const timer = window.setTimeout(() => {
      if (Date.now() >= expiresAt) setStatus({ state: 'locked', pinOnly: status.pinOnly });
      refresh();
    }, Math.min(2_147_483_647, Math.max(0, expiresAt - Date.now())));
    return () => window.clearTimeout(timer);
  }, [status, refresh, setStatus]);

  const trackActivity = status?.state === 'open' && status.lockPolicy.mode === 'idle';
  useEffect(() => {
    if (!trackActivity) return;
    let last = 0;
    function touch(event: Event) {
      if (!event.isTrusted || Date.now() - last < 5_000) return;
      last = Date.now();
      void request('activity').catch(() => undefined);
    }
    document.addEventListener('input', touch, true);
    document.addEventListener('keydown', touch, true);
    document.addEventListener('pointerdown', touch, true);
    return () => {
      document.removeEventListener('input', touch, true);
      document.removeEventListener('keydown', touch, true);
      document.removeEventListener('pointerdown', touch, true);
    };
  }, [trackActivity]);

  return { status, setStatus, error, refresh };
}
