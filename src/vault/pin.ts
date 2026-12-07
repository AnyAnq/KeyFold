import type { VaultStatus } from '../messages';
import { fromBase64, generateVaultKey, importVaultKey, openCatalog, sealCatalog, toBase64, unwrapVaultKey, wrapVaultKey } from './crypto';
import { commitSnapshot, loadPin, loadSnapshot, snapshotStamp, storePin, type DevicePin } from './db';
import { formatVersion, masterPassword, VaultError, type VaultHeader } from './model';
import { assertLive, liveSession, startSession } from './session';

const maxAttempts = 5;
const cooldown = 15 * 60_000;

function digits(value: unknown): string {
  if (typeof value !== 'string' || !/^\d{6}$/.test(value)) throw new VaultError('请输入 6 位数字 PIN。');
  return value;
}

async function wrappingPassword(deviceKey: CryptoKey, pin: string) {
  const mac = await crypto.subtle.sign('HMAC', deviceKey, new TextEncoder().encode(pin));
  return toBase64(new Uint8Array(mac));
}

async function makePin(id: string, raw: Uint8Array<ArrayBuffer>, pin: string, masterSeal?: string): Promise<DevicePin> {
  const deviceKey = await crypto.subtle.generateKey({ name: 'HMAC', hash: 'SHA-256', length: 256 }, false, ['sign']);
  const wrapper = await wrapVaultKey(id, raw, await wrappingPassword(deviceKey, pin));
  return { deviceKey, wrapper, masterSeal: masterSeal ?? wrapper.wrappedKey.ciphertext, remaining: maxAttempts };
}

export async function pinEnabled(): Promise<boolean> {
  return Boolean(await loadPin());
}

export async function createPinVault(value: unknown): Promise<VaultStatus> {
  const pin = digits(value);
  if (await loadSnapshot()) throw new VaultError('此浏览器已有密码库，请先解锁后绑定 PIN。');
  const vaultId = crypto.randomUUID();
  const raw = generateVaultKey();
  try {
    const record = await makePin(vaultId, raw, pin);
    const header = { ...record.wrapper, deviceBound: true as const };
    const state = await sealCatalog(header, await importVaultKey(raw), { accountName: null, items: [], deleted: [] });
    await commitSnapshot({ format: 'keypocket', version: formatVersion, state, entries: [] }, null, undefined, record);
    return await startSession(header, raw);
  } finally { raw.fill(0); }
}

async function verifyPin(header: VaultHeader, record: DevicePin | undefined, value: unknown) {
  const pin = digits(value);
  if (!record || record.wrapper.id !== header.id || record.masterSeal !== header.wrappedKey.ciphertext
    || !Number.isInteger(record.remaining) || record.remaining < 0 || record.remaining > maxAttempts) {
    throw new VaultError('本机 PIN 不可用，请检查密码库的解锁方式。');
  }
  let attempts = record.remaining;
  if (!attempts) {
    if (!header.deviceBound || !record.retryAt || record.retryAt > Date.now()) throw new VaultError('PIN 暂时锁定，请稍后再试。');
    attempts = maxAttempts;
  }
  const remaining = attempts - 1;
  // Record the attempt before verification so a restart cannot reset the limit.
  const next = { ...record, remaining, retryAt: !remaining && header.deviceBound ? Date.now() + cooldown : undefined };
  await storePin(remaining || header.deviceBound ? next : null);
  const raw = await unwrapVaultKey(record.wrapper, await wrappingPassword(record.deviceKey, pin)).catch(() => {
    if (remaining) throw new VaultError(`PIN 不正确，还可尝试 ${remaining} 次。`);
    throw new VaultError(header.deviceBound ? 'PIN 暂时锁定，15 分钟后可重试。' : 'PIN 已停用，请用主密码解锁后重新设置。');
  });
  try {
    await storePin({ ...record, remaining: maxAttempts, retryAt: undefined });
    return raw;
  } catch (error) { raw.fill(0); throw error; }
}

export async function unlockPin(value: unknown): Promise<VaultStatus> {
  const [snapshot, record] = await Promise.all([loadSnapshot(), loadPin()]);
  if (!snapshot) throw new VaultError('请先设置本机 PIN。');
  const header = snapshot.state.header;
  const raw = await verifyPin(header, record, value);
  try {
    await openCatalog(snapshot.state, await importVaultKey(raw));
    return await startSession(header, raw);
  } finally { raw.fill(0); }
}

export async function configurePin(current: unknown, value: unknown): Promise<VaultStatus> {
  const [snapshot, record] = await Promise.all([loadSnapshot(), loadPin()]);
  const header = snapshot?.state.header;
  if (!snapshot || !header) throw new VaultError('请先打开密码库。');
  const session = await liveSession(header);
  if (!session) throw new VaultError('请先解锁密码库，再设置本机 PIN。');
  const pin = value === null ? null : digits(value);
  if (pin === null && header.deviceBound) throw new VaultError('请先设置主密码，再停用唯一的解锁方式。');
  const raw = record || header.deviceBound ? await verifyPin(header, record, current) : fromBase64(session.rawKey);
  try {
    const updated = pin === null ? null : await makePin(header.id, raw, pin, header.deviceBound ? undefined : header.wrappedKey.ciphertext);
    assertLive(session);
    if (header.deviceBound && updated) {
      const state = { ...snapshot.state, header: { ...updated.wrapper, deviceBound: true as const } };
      await commitSnapshot({ ...snapshot, state }, snapshotStamp(snapshot), undefined, updated);
      return await startSession(state.header, raw);
    }
    await storePin(updated);
    return await startSession(header, raw);
  } finally { raw.fill(0); }
}

export async function setMasterPassword(pin: unknown, newPassword: unknown): Promise<VaultStatus> {
  const password = masterPassword(newPassword, true);
  const [snapshot, record] = await Promise.all([loadSnapshot(), loadPin()]);
  if (!snapshot?.state.header.deviceBound || !record) throw new VaultError('当前库已有主密码，或本机 PIN 不可用。');
  const session = await liveSession(snapshot.state.header);
  if (!session) throw new VaultError('请先用本机 PIN 解锁。');
  const raw = await verifyPin(snapshot.state.header, record, pin);
  try {
    const header = await wrapVaultKey(snapshot.state.header.id, raw, password);
    assertLive(session);
    await commitSnapshot({ ...snapshot, state: { ...snapshot.state, header } }, snapshotStamp(snapshot), undefined,
      { ...record, remaining: maxAttempts, retryAt: undefined, masterSeal: header.wrappedKey.ciphertext });
    return await startSession(header, raw);
  } finally { raw.fill(0); }
}
