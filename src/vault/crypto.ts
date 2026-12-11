import {
  entryBody, formatVersion, iterations, maxBackupBytes, maxEntries, readCatalog, readSnapshot, VaultError,
  type Catalog, type EntryBody, type EntrySummary, type Sealed, type VaultHeader, type VaultSnapshot, type VaultState,
} from './model';

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });

export function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 16_384) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 16_384));
  }
  return btoa(binary);
}

export function fromBase64(value: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(value), (char) => char.charCodeAt(0));
}

export function generateVaultKey(): Uint8Array<ArrayBuffer> {
  return crypto.getRandomValues(new Uint8Array(32));
}

export function importVaultKey(rawKey: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  if (rawKey.length !== 32) throw new VaultError('库密钥格式无效。');
  return crypto.subtle.importKey('raw', rawKey, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

async function wrappingKey(password: string, salt: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  if (salt.length !== 32) throw new VaultError('密钥参数无效。');
  const material = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
    material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
  );
}

function aad(vaultId: string, ...scope: string[]): Uint8Array<ArrayBuffer> {
  return encoder.encode(JSON.stringify(['KeyPocket', formatVersion, vaultId, ...scope]));
}

async function seal(key: CryptoKey, value: Uint8Array<ArrayBuffer>, data: Uint8Array<ArrayBuffer>): Promise<Sealed> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: data }, key, value);
  return { iv: toBase64(iv), ciphertext: toBase64(new Uint8Array(ciphertext)) };
}

async function open(key: CryptoKey, value: Sealed, data: Uint8Array<ArrayBuffer>): Promise<ArrayBuffer> {
  const iv = fromBase64(value.iv);
  const ciphertext = fromBase64(value.ciphertext);
  if (iv.length !== 12 || ciphertext.length < 16) throw new VaultError('密文格式无效。');
  return crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: data }, key, ciphertext);
}

export async function wrapVaultKey(vaultId: string, rawKey: Uint8Array<ArrayBuffer>, password: string): Promise<VaultHeader> {
  const salt = crypto.getRandomValues(new Uint8Array(32));
  const key = await wrappingKey(password, salt);
  return {
    id: vaultId,
    kdf: { algorithm: 'PBKDF2-SHA-256', iterations, salt: toBase64(salt) },
    wrappedKey: await seal(key, rawKey, aad(vaultId, 'key')),
  };
}

export async function unwrapVaultKey(header: VaultHeader, password: string): Promise<Uint8Array<ArrayBuffer>> {
  if (header.kdf.algorithm !== 'PBKDF2-SHA-256' || header.kdf.iterations !== iterations) {
    throw new VaultError('该密码库使用了当前版本不支持的密钥参数。');
  }
  try {
    const key = await wrappingKey(password, fromBase64(header.kdf.salt));
    const raw = new Uint8Array(await open(key, header.wrappedKey, aad(header.id, 'key')));
    if (raw.length === 32) return raw;
  } catch {
    // Authenticated decryption cannot distinguish a wrong password from a damaged header.
  }
  throw new VaultError('主密码不正确，或密码库的密钥数据已损坏。');
}

export async function sealCatalog(header: VaultHeader, key: CryptoKey, catalog: Catalog): Promise<VaultState> {
  if ((catalog.methods?.reduce((count, row) => count + ('origin' in row ? row.trash?.length ?? 0 : 0), 0) ?? 0) > maxEntries) {
    throw new VaultError('回收站登录方式已达数量上限，请先清理。');
  }
  const revision = crypto.randomUUID();
  // A v1 reader rejects a missing items list before it can write back and lose login methods.
  const { items, ...rest } = catalog;
  const libraryVersion = items.some(row => row.favorite || row.trashedAt)
    || catalog.methods?.some(row => 'tag' in row && (row.favorite || row.trash?.length));
  // Older builds must refuse a catalog whose URL restrictions they cannot enforce.
  const uriVersion = items.some(row => row.kind === 'login' && row.uriRules?.length);
  const wire = libraryVersion || uriVersion ? { ...rest, version: uriVersion ? 4 : 3, entries: items, methods: rest.methods ?? [] }
    : catalog.methods?.length ? { ...rest, version: 2, entries: items } : catalog;
  const ciphertext = await seal(key, encoder.encode(JSON.stringify(wire)), aad(header.id, 'catalog', revision));
  return { header, revision, catalog: ciphertext };
}

export async function emptySnapshot(header: VaultHeader, key: CryptoKey, name: string | null): Promise<VaultSnapshot> {
  const state = await sealCatalog(header, key, { accountName: name, items: [], deleted: [] });
  return { format: 'keypocket', version: formatVersion, state, entries: [] };
}

export async function openCatalog(state: VaultState, key: CryptoKey): Promise<Catalog> {
  let data: unknown;
  try {
    const plaintext = await open(key, state.catalog, aad(state.header.id, 'catalog', state.revision));
    data = JSON.parse(decoder.decode(plaintext));
  } catch {
    throw new VaultError('密码库目录无法验证。');
  }
  return readCatalog(data);
}

export function sealEntry(vaultId: string, key: CryptoKey, row: EntrySummary, body: EntryBody): Promise<Sealed> {
  return seal(key, encoder.encode(JSON.stringify(body.note ? body : body.secret)), aad(vaultId, 'entry', row.id, row.revision));
}

export async function openEntry(vaultId: string, key: CryptoKey, row: EntrySummary, secret: Sealed): Promise<EntryBody> {
  try {
    const plaintext = await open(key, secret, aad(vaultId, 'entry', row.id, row.revision));
    return entryBody(JSON.parse(decoder.decode(plaintext)));
  } catch {
    throw new VaultError('条目密文无法验证。');
  }
}

export function parseBackup(text: string, limit = maxBackupBytes): unknown {
  if (encoder.encode(text).length > limit) throw new VaultError('备份超过允许大小。');
  try {
    return JSON.parse(text);
  } catch {
    throw new VaultError('备份文件损坏或无法读取。');
  }
}

export function sealVaultData(vaultId: string, key: CryptoKey, scope: string, value: unknown): Promise<Sealed> {
  return seal(key, encoder.encode(JSON.stringify(value)), aad(vaultId, scope));
}

export async function openVaultData(vaultId: string, key: CryptoKey, scope: string, ciphertext: Sealed): Promise<unknown> {
  try { return JSON.parse(decoder.decode(await open(key, ciphertext, aad(vaultId, scope)))); }
  catch { throw new VaultError('同步数据无法验证。'); }
}

export async function digest(text: string): Promise<string> {
  return toBase64(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(text))));
}

export async function verifyBackup(text: string, password: string): Promise<{ snapshot: VaultSnapshot; catalog: Catalog }> {
  const snapshot = readSnapshot(parseBackup(text));
  const rawKey = await unwrapVaultKey(snapshot.state.header, password);
  try {
    return { snapshot, catalog: await verifySnapshot(snapshot, await importVaultKey(rawKey)) };
  } finally {
    rawKey.fill(0);
  }
}

export async function verifySnapshot(snapshot: VaultSnapshot, key: CryptoKey): Promise<Catalog> {
  const catalog = await openCatalog(snapshot.state, key);
  const records = new Map(snapshot.entries.map((entry) => [entry.id, entry.secret]));
  if (records.size !== snapshot.entries.length || records.size !== catalog.items.length) {
    throw new VaultError('备份目录与条目数量不一致。');
  }
  for (const item of catalog.items) {
    const secret = records.get(item.id);
    if (!secret) throw new VaultError('备份缺少目录中的条目。');
    await openEntry(snapshot.state.header.id, key, item, secret);
  }
  return catalog;
}
