import { maxBackupBytes, VaultError, type Sealed, type VaultHeader, type VaultSnapshot } from './model';
import type { LockPolicy } from '../messages';

const storeName = 'vault';
const vaultKey = 'primary';
const syncKey = 'cloud-connection';
const pinKey = 'device-pin';
const rememberedKey = 'remembered-unlock';
export interface RememberedUnlock { deviceKey: CryptoKey; ciphertext: Sealed; }
export interface DevicePin {
  deviceKey: CryptoKey;
  wrapper: VaultHeader;
  masterSeal: string;
  remaining: number;
  retryAt?: number;
}
let connection: Promise<IDBDatabase> | undefined;

function database(): Promise<IDBDatabase> {
  if (!connection) {
    connection = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('keypocket', 1);
      request.onupgradeneeded = () => request.result.createObjectStore(storeName);
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => {
          db.close();
          connection = undefined;
        };
        db.onclose = () => { connection = undefined; };
        resolve(db);
      };
      request.onerror = () => reject(new VaultError('无法打开本机密码库。'));
    }).catch((error: unknown) => {
      connection = undefined;
      throw error;
    });
  }
  return connection;
}

export async function clearVaultStore(): Promise<void> {
  const db = await database();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite', { durability: 'strict' });
    tx.objectStore(storeName).clear();
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(new VaultError('本机密码库清除失败，请重试。'));
  });
}

async function load<T>(key: string): Promise<T | undefined> {
  const db = await database();
  return new Promise((resolve, reject) => {
    const request = db.transaction(storeName).objectStore(storeName).get(key);
    request.onsuccess = () => resolve(request.result as T | undefined);
    request.onerror = () => reject(new VaultError('无法读取本机密码库。'));
  });
}

export function loadSnapshot() { return load<VaultSnapshot>(vaultKey); }
export function loadCloudState() { return load<Sealed>(syncKey); }
export function loadPin() { return load<DevicePin>(pinKey); }
export function loadLockPolicy(vaultId: string) { return load<LockPolicy>(`lock-policy:${vaultId}`); }
export function loadRememberedUnlock() { return load<RememberedUnlock>(rememberedKey); }

export async function saveRememberedUnlock(ticket: RememberedUnlock | null, choice?: { vaultId: string; policy: LockPolicy }): Promise<void> {
  const db = await database();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite', { durability: 'strict' });
    const store = tx.objectStore(storeName);
    if (ticket) store.put(ticket, rememberedKey);
    else store.delete(rememberedKey);
    if (choice) store.put(choice.policy, `lock-policy:${choice.vaultId}`);
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(new VaultError('锁定设置写入失败，请重试。'));
  });
}

export async function storePin(pin: DevicePin | null): Promise<void> {
  const db = await database();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite', { durability: 'strict' });
    const store = tx.objectStore(storeName);
    if (pin) store.put(pin, pinKey);
    else store.delete(pinKey);
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(new VaultError('本机 PIN 设置写入失败，请重试。'));
  });
}

export function snapshotStamp(snapshot: VaultSnapshot | undefined): string | null {
  if (!snapshot) return null;
  return `${snapshot.state.revision}:${snapshot.state.header.wrappedKey.iv}`;
}

export async function commitSnapshot(next: VaultSnapshot, expected: string | null, cloudState?: Sealed | null, pin?: DevicePin | null): Promise<void> {
  if (JSON.stringify(next).length > maxBackupBytes) throw new VaultError('密码库达到 32 MB 的备份容量限制。');
  const db = await database();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite', { durability: 'strict' });
    const store = tx.objectStore(storeName);
    let stale = false;
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(new VaultError(stale ? '密码库已更新，请重新打开后重试。' : '写入失败，原密码库已保留。'));
    const request = store.get(vaultKey);
    request.onsuccess = () => {
      const current = request.result as VaultSnapshot | undefined;
      if (snapshotStamp(current) !== expected) {
        stale = true;
        tx.abort();
        return;
      }
      store.put(next, vaultKey);
      if (pin) store.put(pin, pinKey);
      else if (pin === null || current?.state.header.wrappedKey.ciphertext !== next.state.header.wrappedKey.ciphertext) store.delete(pinKey);
      if (cloudState === null) store.delete(syncKey);
      else if (cloudState) store.put(cloudState, syncKey);
    };
  });
}
