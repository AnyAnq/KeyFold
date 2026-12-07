import { browser } from 'wxt/browser';
import { defaultLockPolicy, sessionStorageKey, type LockPolicy, type VaultStatus } from '../messages';
import { fillStepKey, generatedKey, submittedKey } from '../fill/protocol';
import { methodAttemptsKey } from '../methods/protocol';
import { fromBase64, importVaultKey, openVaultData, sealVaultData, toBase64 } from './crypto';
import { loadLockPolicy, loadRememberedUnlock, saveRememberedUnlock, type RememberedUnlock } from './db';
import { deadline, readLockPolicy } from './lock-policy';
import { object, VaultError, type VaultHeader } from './model';

export const sessionName = sessionStorageKey;
const sessionDrafts = [generatedKey, fillStepKey, submittedKey, methodAttemptsKey];

interface Session {
  vaultId: string;
  rawKey: string;
  expiresAt: number | null;
  policy: LockPolicy;
  day?: string;
}

export async function clearSession(): Promise<void> {
  // Revoke restart access before removing the in-memory session.
  await saveRememberedUnlock(null);
  await browser.storage.session.remove([sessionName, ...sessionDrafts]);
  await browser.alarms.clear(sessionName);
}

export function clearSessionDrafts() {
  return browser.storage.session.remove(sessionDrafts);
}

export function isSessionLive(session: Session): boolean {
  if (session.policy.mode === 'manual') return session.expiresAt === null;
  const now = Date.now();
  return typeof session.expiresAt === 'number' && Number.isFinite(session.expiresAt) && session.expiresAt > now
    && (session.policy.mode !== 'daily' || session.day === new Date(now).toDateString());
}

async function writeSession(session: Session) {
  await browser.storage.session.set({ [sessionName]: session });
  if (session.expiresAt === null) await browser.alarms.clear(sessionName);
  else await browser.alarms.create(sessionName, { when: session.expiresAt });
  return session.expiresAt;
}

function rememberScope(header: VaultHeader) {
  // The empty field keeps existing local unlock tickets readable.
  return JSON.stringify(['remembered-unlock', '', header.wrappedKey.ciphertext]);
}

export async function liveSession(header: VaultHeader): Promise<Session | undefined> {
  const stored = (await browser.storage.session.get(sessionName))[sessionName] as Session | undefined;
  if (stored) {
    const session = { ...stored, policy: stored.policy ?? defaultLockPolicy };
    if (session.vaultId === header.id && isSessionLive(session)) return session;
    await clearSession();
    return undefined;
  }

  const ticket = await loadRememberedUnlock();
  if (!ticket) return undefined;
  let session: Session | undefined;
  try {
    const data = object(await openVaultData(header.id, ticket.deviceKey, rememberScope(header), ticket.ciphertext));
    const policy = readLockPolicy(data.policy);
    if (data.vaultId === header.id && typeof data.rawKey === 'string' && /^[A-Za-z0-9+/]{43}=$/.test(data.rawKey)
      && policy.mode !== 'idle' && (data.expiresAt === null || typeof data.expiresAt === 'number')) {
      session = { vaultId: header.id, rawKey: data.rawKey, policy, expiresAt: data.expiresAt, day: typeof data.day === 'string' ? data.day : undefined };
    }
  } catch {
    // A ticket bound to a different key wrapper or a damaged record cannot reopen the vault.
  }
  if (!session || !isSessionLive(session)) {
    await clearSession();
    return undefined;
  }
  await writeSession(session);
  return session;
}

export function openStatus(session: Session, pinOnly = false): Extract<VaultStatus, { state: 'open' }> {
  return { state: 'open', vaultId: session.vaultId, expiresAt: session.expiresAt, lockPolicy: session.policy, pinOnly };
}

export async function startSession(header: VaultHeader, rawKey: Uint8Array, change?: { policy: LockPolicy; previous: Session }) {
  const policy = change?.policy ?? readLockPolicy((await loadLockPolicy(header.id)) ?? defaultLockPolicy);
  const now = Date.now();
  const session: Session = { vaultId: header.id, rawKey: toBase64(rawKey), policy, expiresAt: deadline(policy, now) };
  let ticket: RememberedUnlock | null = null;
  if (policy.mode !== 'idle') {
    if (policy.mode === 'daily') session.day = new Date(now).toDateString();
    const deviceKey = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    const ciphertext = await sealVaultData(header.id, deviceKey, rememberScope(header), session);
    ticket = { deviceKey, ciphertext };
  }
  if (change) assertLive(change.previous);
  await saveRememberedUnlock(ticket, change && { vaultId: header.id, policy });
  try {
    await writeSession(session);
  } catch (error) {
    await clearSession();
    throw error;
  }
  return openStatus(session, header.deviceBound);
}

export async function touchSession(session: Session) {
  assertLive(session);
  if (session.policy.mode !== 'idle') return session.expiresAt;
  return writeSession({ ...session, expiresAt: deadline(session.policy, Date.now()) });
}

export function assertLive(session: Session): void {
  if (!isSessionLive(session)) throw new VaultError('密码库已锁定，请重新解锁。');
}

export async function openSession(header: VaultHeader): Promise<{ session: Session; key: CryptoKey } | undefined> {
  const session = await liveSession(header);
  if (!session) return undefined;
  const rawKey = fromBase64(session.rawKey);
  try {
    return { session, key: await importVaultKey(rawKey) };
  } finally {
    rawKey.fill(0);
  }
}
