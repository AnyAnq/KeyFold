import type { LockPolicy } from '../messages';
import { object, VaultError } from './model';

export function readLockPolicy(value: unknown): LockPolicy {
  const { mode, minutes } = object(value);
  if (mode === 'daily' || mode === 'manual') return { mode };
  if (mode === 'idle' && typeof minutes === 'number' && Number.isSafeInteger(minutes) && minutes > 0
    && Number.isFinite(new Date(Date.now() + minutes * 60_000).getTime())) return { mode, minutes };
  throw new VaultError('请输入大于零的有效整数分钟数，或选择其他锁定方式。');
}

export function deadline(policy: LockPolicy, now: number): number | null {
  if (policy.mode === 'manual') return null;
  if (policy.mode === 'idle') return now + policy.minutes * 60_000;
  const midnight = new Date(now);
  return midnight.setHours(24, 0, 0, 0);
}
