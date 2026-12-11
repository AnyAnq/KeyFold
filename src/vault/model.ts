import { RE2JS } from 're2js';

export const formatVersion = 1;
export const iterations = 600_000;
export const maxBackupBytes = 32 * 1024 * 1024;
export const maxEntries = 10_000;
const maxSecretLength = 64_000;

export interface Sealed {
  iv: string;
  ciphertext: string;
}

export interface VaultHeader {
  id: string;
  deviceBound?: true;
  kdf: { algorithm: 'PBKDF2-SHA-256'; iterations: number; salt: string };
  wrappedKey: Sealed;
}

export interface VaultState {
  header: VaultHeader;
  revision: string;
  catalog: Sealed;
}

export interface EncryptedEntry {
  id: string;
  secret: Sealed;
}

export interface VaultSnapshot {
  format: 'keypocket';
  version: typeof formatVersion;
  state: VaultState;
  entries: EncryptedEntry[];
}

export const uriMatchModes = ['host', 'domain', 'exact', 'prefix', 'regex', 'never'] as const;
export type UriMatchMode = typeof uriMatchModes[number];
export type UriRule = { url: string; mode: Exclude<UriMatchMode, 'host'>; pattern?: string };

type EntryMetadata = {
  title: string;
} & ({ kind: 'login'; username: string; urls: string[]; origins: string[]; uriRules?: UriRule[] } | { kind: 'note' });

export interface EntryBody {
  secret: string;
  note?: string;
}

export type EntryInput = EntryMetadata & EntryBody;
export type EntrySummary = EntryMetadata & { id: string; revision: string; favorite?: true; trashedAt?: number };
export type Entry = EntrySummary & EntryBody;

export interface LoginTag { method: string; remark: string }
interface TrashedTag { id: string; tag: LoginTag; trashedAt: number; favorite?: true }
export type MethodRecord = { id: string; revision: string } & (
  { origin: string; tag: LoginTag | null; favorite?: true; trash?: TrashedTag[] } | { enabled: boolean });

export function archiveMethodTag(record: Extract<MethodRecord, { origin: string }>, trashedAt: number) {
  const { tag, favorite, trash = [], ...site } = record;
  return { ...site, revision: crypto.randomUUID(), tag: null,
    trash: tag ? [...trash, { id: record.revision, tag, favorite, trashedAt }] : trash };
}
export const methodSwitchId = '00000000-0000-0000-0000-000000000001';
export const methodOptions = ['微信扫码', '支付宝扫码', '扫码登录', 'Google 账号登录', 'GitHub 登录', 'QQ 授权', '微信授权'];
export const methodUpgradeNotice = '首次保存此设置或登录方式后，使用这份密码库的其他设备需要更新 KeyFold，才能读取和同步。';

export interface Catalog {
  accountName: string | null;
  items: EntrySummary[];
  deleted: { id: string; revision: string }[];
  methods?: MethodRecord[];
}

export class VaultError extends Error {}

export function object(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new VaultError('数据格式无效。');
  }
  return value as Record<string, unknown>;
}

export function string(value: unknown, maxLength: number): string {
  if (typeof value !== 'string' || value.length > maxLength) {
    throw new VaultError('输入格式无效或超出长度限制。');
  }
  return value;
}

export function id(value: unknown): string {
  const result = string(value, 36);
  if (!/^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(result)) {
    throw new VaultError('标识无效。');
  }
  return result;
}

function readCatalogName(value: unknown): string {
  const name = string(value, 120).trim();
  if (!name) throw new VaultError('备份的名称字段无效。');
  return name;
}

export function masterPassword(value: unknown, creating = false): string {
  const password = string(value, 1024);
  if (!password) throw new VaultError('请输入主密码。');
  if (creating && password.length < 12) throw new VaultError('请使用至少 12 个字符的主密码。');
  return password;
}

export function httpsOrigin(value: string): string | undefined {
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && !url.username && !url.password) return url.origin;
  } catch {
    // Some imported URIs are not web origins.
  }
}

function list(value: unknown, limit: number): unknown[] {
  if (!Array.isArray(value) || value.length > limit) throw new VaultError('列表格式或长度无效。');
  return value;
}

function entryMetadata(value: Record<string, unknown>): EntryMetadata {
  const title = string(value.title, 200).trim();
  if (!title) throw new VaultError('请输入条目名称。');
  if (value.kind === 'note') return { kind: 'note', title };
  if (value.kind !== 'login') throw new VaultError('条目类型无效。');

  const username = string(value.username, 1024);
  const urls = [...new Set(list(value.urls, 100).map((url) => string(url, 4096).trim()))].filter(Boolean);
  const validOrigins = new Set(urls.map(httpsOrigin));
  const origins = [...new Set(list(value.origins, 100).map((origin) => string(origin, 4096)))];
  if (origins.some((origin) => !validOrigins.has(origin))) {
    throw new VaultError('可填充来源必须来自条目中保存的 HTTPS 网址。');
  }
  const uriRules = value.uriRules === undefined ? [] : list(value.uriRules, 100).map(raw => {
    const rule = object(raw);
    const url = string(rule.url, 4096);
    const mode = rule.mode as UriMatchMode;
    if (!urls.includes(url) || !httpsOrigin(url) || mode === 'host' || !uriMatchModes.includes(mode)) {
      throw new VaultError('网址匹配规则无效。');
    }
    if (mode !== 'regex') return { url, mode };
    const pattern = string(rule.pattern, 512);
    if (!pattern.trim()) throw new VaultError('请填写网址正则表达式。');
    try { RE2JS.compile(pattern); }
    catch { throw new VaultError('网址正则表达式无效或使用了不支持的语法。'); }
    return { url, mode, pattern };
  });
  if (new Set(uriRules.map(rule => rule.url)).size !== uriRules.length) throw new VaultError('一个网址只能设置一条匹配规则。');
  return { kind: 'login', title, username, urls, origins, ...(uriRules.length && { uriRules }) };
}

function entrySecret(value: unknown): string {
  return string(value, maxSecretLength);
}

export function entryInput(value: unknown): EntryInput {
  const row = object(value);
  return { ...entryMetadata(row), ...entryBody(row) };
}

export function entryBody(value: unknown): EntryBody {
  if (typeof value === 'string') return { secret: entrySecret(value) };
  const row = object(value);
  const secret = entrySecret(row.secret);
  return row.note === undefined ? { secret } : { secret, note: entrySecret(row.note) };
}

export function readLoginTag(value: unknown): LoginTag {
  const row = object(value);
  const method = string(row.method, 80).trim();
  if (!method) throw new VaultError('请填写登录方式。');
  return { method, remark: string(row.remark, 240).trim() };
}

function readTrashedAt(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0 || value > 8.64e15) {
    throw new VaultError('回收站的删除时间无效。');
  }
  return value;
}

function readMethodRecord(value: unknown, libraryVersion: boolean): MethodRecord {
  const row = object(value);
  const key = { id: id(row.id), revision: id(row.revision) };
  if (key.id === methodSwitchId && typeof row.enabled === 'boolean') return { ...key, enabled: row.enabled };
  const origin = string(row.origin, 4096);
  if (key.id === methodSwitchId || httpsOrigin(origin) !== origin) throw new VaultError('网站登录方式记录无效。');
  const trash = libraryVersion && row.trash !== undefined ? list(row.trash, maxEntries).map(value => {
    const archived = object(value);
    return { id: id(archived.id), tag: readLoginTag(archived.tag), trashedAt: readTrashedAt(archived.trashedAt),
      ...(archived.favorite === true && { favorite: true as const }) };
  }) : undefined;
  if (trash && new Set(trash.map(item => item.id)).size !== trash.length) throw new VaultError('回收站包含重复的登录方式。');
  return { ...key, origin, tag: row.tag === null ? null : readLoginTag(row.tag),
    ...(libraryVersion && row.tag !== null && row.favorite === true && { favorite: true as const }),
    ...(trash?.length && { trash }) };
}

export function readCatalog(value: unknown): Catalog {
  const data = object(value);
  if (data.version !== undefined && data.version !== 2 && data.version !== 3 && data.version !== 4) throw new VaultError('请更新扩展以读取此密码库。');
  const libraryVersion = data.version === 3 || data.version === 4;
  const methods = data.version !== undefined ? list(data.methods, maxEntries + 1).map(row => readMethodRecord(row, libraryVersion)) : undefined;
  const sites = methods?.filter(record => 'origin' in record).map(record => record.origin) ?? [];
  if (new Set(sites).size !== sites.length || sites.length > maxEntries) throw new VaultError('网站登录方式目录无效。');
  if ((methods?.reduce((count, row) => count + ('origin' in row ? row.trash?.length ?? 0 : 0), 0) ?? 0) > maxEntries) {
    throw new VaultError('回收站登录方式超出数量上限。');
  }
  const items = list(data.version !== undefined ? data.entries : data.items, maxEntries).map((value): EntrySummary => {
    const row = object(value);
    const entry = { ...entryMetadata(row), id: id(row.id), revision: id(row.revision),
      ...(libraryVersion && row.favorite === true && { favorite: true as const }),
      ...(libraryVersion && row.trashedAt !== undefined && { trashedAt: readTrashedAt(row.trashedAt) }) };
    // Older conflict copies used their ID as the revision.
    if (entry.id === entry.revision) {
      entry.title = entry.title.replace(/(?:（同步副本）)+$/, '').trimEnd() || entry.title;
    }
    return entry;
  });
  const deleted = list(data.deleted, maxEntries).map((value) => {
    const row = object(value);
    return { id: id(row.id), revision: id(row.revision) };
  });
  const all = [...items, ...deleted, ...(methods ?? [])];
  if (new Set(all.map(({ id }) => id)).size !== all.length) {
    throw new VaultError('目录包含重复的条目标识。');
  }
  return { accountName: data.accountName === null ? null : readCatalogName(data.accountName), items, deleted, ...(methods && { methods }) };
}

export function readSealed(value: unknown): Sealed {
  const row = object(value);
  return { iv: string(row.iv, 16), ciphertext: string(row.ciphertext, maxBackupBytes) };
}

export function readHeader(value: unknown): VaultHeader {
  const header = object(value);
  if (header.deviceBound !== undefined) throw new VaultError('此库仍绑定本机 PIN，请使用已导出的加密备份。');
  const kdf = object(header.kdf);
  if (kdf.algorithm !== 'PBKDF2-SHA-256' || kdf.iterations !== iterations) {
    throw new VaultError('该备份使用了当前版本不支持的密钥参数。');
  }
  const salt = string(kdf.salt, 44);
  const wrappedKey = readSealed(header.wrappedKey);
  if (!/^[A-Za-z0-9+/]{43}=$/.test(salt) || !/^[A-Za-z0-9+/]{16}$/.test(wrappedKey.iv)
    || !/^[A-Za-z0-9+/]{64}$/.test(wrappedKey.ciphertext)) throw new VaultError('密码库的密钥数据无效。');
  return { id: id(header.id), kdf: { algorithm: kdf.algorithm, iterations, salt }, wrappedKey };
}

export function readSnapshot(value: unknown): VaultSnapshot {
  const data = object(value);
  if (data.format !== 'keypocket' || data.version !== formatVersion) {
    throw new VaultError('该文件的 KeyFold 备份版本不受支持。');
  }
  const state = object(data.state);
  return {
    format: 'keypocket',
    version: formatVersion,
    state: {
      header: readHeader(state.header),
      revision: id(state.revision),
      catalog: readSealed(state.catalog),
    },
    entries: list(data.entries, maxEntries).map((value) => {
      const row = object(value);
      return { id: id(row.id), secret: readSealed(row.secret) };
    }),
  };
}
