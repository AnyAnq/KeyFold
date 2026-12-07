import { browser } from 'wxt/browser';
import { digest, importVaultKey, openCatalog, openEntry, openVaultData, parseBackup, sealCatalog, sealVaultData, unwrapVaultKey, verifySnapshot, wrapVaultKey } from '../vault/crypto';
import { commitSnapshot, loadCloudState, loadSnapshot, snapshotStamp } from '../vault/db';
import { id, masterPassword, maxBackupBytes, maxEntries, object, readSealed, readSnapshot, string, VaultError, type Catalog, type Entry, type VaultSnapshot } from '../vault/model';
import { backup, changePassword as changeLocalPassword, describeRestore, openVault, status as vaultStatus } from '../vault/service';
import { assertLive, clearSession, clearSessionDrafts, isSessionLive, startSession, touchSession } from '../vault/session';
import { index, mergeSnapshot, planMerge, type MethodConflict, type Revision, type SyncChoices, type Version } from './merge';
import { maxCloudBytes, readCloudConfig, targetUrl, transport, type CloudConfig, type RemoteObject } from './transport';

type Vault = Awaited<ReturnType<typeof openVault>>;
const localScope = 'cloud-connection-v1';
const remoteScope = 'cloud-snapshot-v1';
const manualWebDav = '请在云同步中使用 WebDAV 备份或拉取。';

interface Proof { generation: number; digest: string }
interface Head extends Proof { revisions: Revision[] }
interface Connection {
  config: CloudConfig;
  verified: boolean;
  last?: number;
  head?: Head;
  seen?: Proof;
  pending?: Proof & { base: Revision[] };
}
interface Remote { snapshot: VaultSnapshot; catalog: Catalog; proof: Proof; etag: string }

export interface CloudStatus { kind: CloudConfig['kind']; target: string; last?: number }
interface ConflictPreview { id: string; local: Entry | null; remote: Entry | null }
export interface CloudPreview {
  mode: 'connect' | 'restore' | 'sync';
  token: string;
  target: string;
  incoming: number;
  outgoing: number;
  conflicts: ConflictPreview[];
  methodConflicts?: MethodConflict[];
  rekey: boolean;
}
export type CloudResult = { outcome: 'done' | 'restored' | 'relock'; incoming: number; outgoing: number }
  | { outcome: 'preview'; preview: CloudPreview };

function proof(value: unknown): Proof {
  const row = object(value);
  if (typeof row.generation !== 'number' || !Number.isSafeInteger(row.generation) || row.generation < 1
    || typeof row.digest !== 'string' || !/^[A-Za-z0-9+/]{43}=$/.test(row.digest)) throw new VaultError('云端版本标识无效。');
  return { generation: row.generation, digest: row.digest };
}

function readRevisions(value: unknown): Revision[] {
  if (!Array.isArray(value) || value.length > 3 * maxEntries + 1) throw new VaultError('同步基线格式无效。');
  return value.map((value: unknown) => {
    const row = object(value);
    return { id: id(row.id), revision: id(row.revision), deleted: row.deleted === true ? true : undefined };
  });
}

async function loadConnection(vault: Vault): Promise<Connection | undefined> {
  const sealed = await loadCloudState();
  if (!sealed) return undefined;
  const row = object(await openVaultData(vault.vaultId, vault.key, localScope, sealed));
  const config = readCloudConfig(row.config);
  if (config.kind === 'webdav') return { config, verified: false };
  const head = row.head === undefined ? undefined : { ...proof(row.head), revisions: readRevisions(object(row.head).revisions) };
  const seen = row.seen === undefined ? undefined : proof(row.seen);
  const pending = row.pending === undefined ? undefined : { ...proof(row.pending), base: readRevisions(object(row.pending).base) };
  return { config, verified: row.verified === true, last: typeof row.last === 'number' ? row.last : undefined, head, seen, pending };
}

async function saveConnection(vault: Vault, connection: Connection, snapshot = vault.snapshot): Promise<void> {
  const sealed = await sealVaultData(vault.vaultId, vault.key, localScope, connection);
  await commitSnapshot(snapshot, snapshotStamp(vault.snapshot), sealed);
}

async function ensurePermission(config: CloudConfig): Promise<void> {
  const url = new URL(config.endpoint);
  if (!await browser.permissions.contains({ origins: [url.protocol + '//' + url.hostname + '/*'] })) throw new VaultError('请在浏览器扩展设置中允许访问此存储地址。');
}

function parseCloud(text: string) {
  const data = object(parseBackup(text, maxCloudBytes));
  return { snapshot: readSnapshot(data), sealed: readSealed(data.cloudProof) };
}

async function openCloud(remote: RemoteObject, key: CryptoKey, parsed = parseCloud(remote.text)): Promise<Remote> {
  const { snapshot, sealed } = parsed;
  const state = proof(await openVaultData(snapshot.state.header.id, key, remoteScope, sealed));
  if (state.digest !== await digest(JSON.stringify(snapshot))) throw new VaultError('云端快照完整性验证失败。');
  return { snapshot, catalog: await verifySnapshot(snapshot, key), proof: state, etag: remote.etag };
}

async function encodeCloud(snapshot: VaultSnapshot, key: CryptoKey, generation: number) {
  const normalized = readSnapshot(snapshot);
  const text = JSON.stringify(normalized);
  if (text.length > maxBackupBytes || !Number.isSafeInteger(generation)) throw new VaultError('同步快照超过允许大小或版本范围。');
  const state = { generation, digest: await digest(text) };
  const cloudProof = await sealVaultData(snapshot.state.header.id, key, remoteScope, state);
  return { state, text: JSON.stringify({ ...normalized, cloudProof }) };
}

async function publish(storage: ReturnType<typeof transport>, encoded: Awaited<ReturnType<typeof encodeCloud>>, expected: string | null, key: CryptoKey): Promise<void> {
  try { await storage.put(encoded.text, expected); }
  catch (failure) {
    const confirmed = await storage.read().then((data) => data ? openCloud(data, key) : null).catch(() => null);
    if (confirmed?.proof.digest === encoded.state.digest && confirmed.proof.generation === encoded.state.generation) return;
    throw failure;
  }
}

function head(remote: Remote): Head { return { ...remote.proof, revisions: index(remote.catalog) }; }

export async function cloudStatus(): Promise<CloudStatus | null> {
  if (!await loadCloudState()) return null;
  const vault = await openVault();
  const stored = await loadConnection(vault);
  if (stored?.config.kind === 'webdav') return { kind: 'webdav', target: stored.config.endpoint };
  return stored ? { kind: stored.config.kind, target: targetUrl(stored.config), last: stored.last } : null;
}

async function verifyRemoteObject(remote: RemoteObject, password: unknown) {
  const parsed = parseCloud(remote.text);
  const raw = await unwrapVaultKey(parsed.snapshot.state.header, masterPassword(password));
  try {
    const key = await importVaultKey(raw);
    return { key, remote: await openCloud(remote, key, parsed) };
  } finally { raw.fill(0); }
}

async function prepareRestore(config: CloudConfig, password: unknown) {
  await ensurePermission(config);
  const data = await transport(config).read();
  if (!data) throw new VaultError('所选位置没有已同步的 KeyPocket 密码库。');
  const { key, remote } = await verifyRemoteObject(data, password);
  const target = targetUrl(config);
  const token = await digest(JSON.stringify([config, data.etag, remote.proof]));
  const incoming = remote.catalog.items.length + (remote.catalog.methods ?? []).filter(row => 'enabled' in row || row.tag).length;
  const preview: CloudPreview = { mode: 'restore', target, token, incoming, outgoing: 0, conflicts: [], rekey: false };
  return { preview, key, remote };
}

async function conflictEntry(vault: Vault, { deleted, item, ciphertext }: Version): Promise<Entry | null> {
  if (deleted) return null;
  if (!item || !ciphertext) throw new VaultError('同步冲突条目无法读取。');
  return { ...item, ...await openEntry(vault.vaultId, vault.key, item, ciphertext.secret) };
}

async function prepare(vault: Vault, connection: Connection, mode: CloudPreview['mode'], choices: SyncChoices = {}) {
  if (vault.snapshot.state.header.deviceBound) throw new VaultError('请先在「安全」设置主密码，以便在其他设备恢复云端密码库。');
  const { config } = connection;
  await ensurePermission(config);
  const storage = transport(config);
  const data = await storage.read();
  if (!data && (connection.head || connection.seen)) throw new VaultError('已同步的云端文件缺失，请检查存储后再试。');
  let remote: Remote | null = null;
  if (data) {
    const parsed = parseCloud(data.text);
    if (parsed.snapshot.state.header.id !== vault.vaultId) throw new VaultError('该位置保存着另一个密码库。请选择空位置或同一个库。');
    remote = await openCloud(data, vault.key, parsed);
    const previous = connection.seen ?? connection.head;
    if (previous && (remote.proof.generation < previous.generation
      || remote.proof.generation === previous.generation && remote.proof.digest !== previous.digest)) throw new VaultError('云端版本发生回退，请核对远端文件。');
  }
  const pending = connection.pending;
  const received = pending && remote?.proof.digest === pending.digest && remote.proof.generation === pending.generation;
  const plan = planMerge(vault, remote, received ? pending.base : connection.head?.revisions ?? [], choices);
  const localHeader = vault.snapshot.state.header;
  const nextHeader = remote?.snapshot.state.header;
  const rekey = Boolean(nextHeader && nextHeader.wrappedKey.ciphertext !== localHeader.wrappedKey.ciphertext);
  const token = await digest(JSON.stringify([config, snapshotStamp(vault.snapshot), data?.etag, remote?.proof]));
  const conflicts: ConflictPreview[] = [];
  for (const { id, local, remote } of plan.conflicts) {
    conflicts.push({ id, local: await conflictEntry(vault, local), remote: await conflictEntry(vault, remote) });
  }
  const preview: CloudPreview = {
    mode, token, target: targetUrl(config), incoming: plan.incoming, outgoing: plan.outgoing, conflicts, methodConflicts: plan.methodConflicts, rekey,
  };
  assertLive(vault.session);
  return { preview, plan, remote, storage, nextHeader, choices };
}

async function apply(vault: Vault, connection: Connection, run: Awaited<ReturnType<typeof prepare>>): Promise<CloudResult> {
  const { preview, remote, plan, storage } = run;
  if (preview.rekey && run.nextHeader) {
    const snapshot = { ...vault.snapshot, state: { ...vault.snapshot.state, header: run.nextHeader } };
    assertLive(vault.session);
    await clearSession();
    await saveConnection(vault, { ...connection, seen: remote?.proof, pending: undefined }, snapshot);
    return { outcome: 'relock', incoming: 0, outgoing: 0 };
  }
  if ([...plan.conflicts, ...plan.methodConflicts].some(({ id }) => run.choices[id] !== 'local' && run.choices[id] !== 'remote')) {
    throw new VaultError('请为每项同步冲突选择要保留的版本。');
  }
  const merged = await mergeSnapshot(vault, plan, vault.key);
  let next: Connection = { ...connection, seen: undefined, pending: undefined, last: Date.now(), head: remote ? head(remote) : undefined };
  if (!remote || plan.outgoing) {
    if (!next.verified) {
      await storage.verifyConditionalWrite();
      next = { ...next, verified: true };
    }
    const encoded = await encodeCloud(merged.snapshot, vault.key, (remote?.proof.generation ?? 0) + 1);
    assertLive(vault.session);
    await saveConnection(vault, { ...connection, verified: true, pending: { ...encoded.state, base: index(vault.catalog) } });
    await publish(storage, encoded, remote?.etag ?? null, vault.key);
    next = { ...next, head: { ...encoded.state, revisions: index(merged.catalog) } };
  }
  await saveConnection(vault, next, merged.snapshot);
  if (isSessionLive(vault.session)) await touchSession(vault.session);
  return { outcome: 'done', incoming: plan.incoming, outgoing: plan.outgoing };
}

export async function cloudPreview(input: unknown, password: unknown): Promise<CloudPreview> {
  const config = readCloudConfig(input);
  if (config.kind === 'webdav') throw new VaultError(manualWebDav);
  if (!await loadSnapshot()) return (await prepareRestore(config, password)).preview;
  const vault = await openVault();
  if (await loadCloudState()) throw new VaultError('请先断开已有同步连接。');
  return (await prepare(vault, { config, verified: false }, 'connect')).preview;
}

export async function cloudConfirm(input: unknown, password: unknown, token: unknown, choices?: SyncChoices): Promise<CloudResult> {
  const config = readCloudConfig(input);
  if (config.kind === 'webdav') throw new VaultError(manualWebDav);
  if (!await loadSnapshot()) {
    const { preview, key, remote } = await prepareRestore(config, password);
    if (preview.token !== token) throw new VaultError('云端内容已更新，请重新预览。');
    const sealed = await sealVaultData(remote.snapshot.state.header.id, key, localScope, { config, verified: false, head: head(remote), last: Date.now() });
    await clearSession();
    await commitSnapshot(remote.snapshot, null, sealed);
    return { outcome: 'restored', incoming: preview.incoming, outgoing: 0 };
  }
  const vault = await openVault();
  if (await loadCloudState()) throw new VaultError('请先断开已有同步连接。');
  const connection = { config, verified: false };
  const run = await prepare(vault, connection, 'connect', choices);
  if (run.preview.token !== token) throw new VaultError('本机或云端版本已变化，请重新预览。');
  return apply(vault, connection, run);
}

export function cloudSync(token: unknown, automatic?: false, choices?: SyncChoices): Promise<CloudResult>;
export function cloudSync(token: undefined, automatic: true): Promise<CloudResult | null>;
export async function cloudSync(token: unknown, automatic = false, choices?: SyncChoices): Promise<CloudResult | null> {
  const vault = await openVault();
  const connection = await loadConnection(vault);
  if (!connection) {
    if (automatic) return null;
    throw new VaultError('请先连接同步存储。');
  }
  if (connection.config.kind === 'webdav') {
    if (automatic) return null;
    throw new VaultError(manualWebDav);
  }
  const run = await prepare(vault, connection, 'sync', choices);
  if (token !== undefined && token !== run.preview.token) throw new VaultError('本机或云端版本已变化，请重新预览。');
  if ((automatic && run.preview.rekey) || (!token && (run.preview.conflicts.length || run.plan.methodConflicts.length) && !run.preview.rekey)) {
    return { outcome: 'preview', preview: run.preview };
  }
  return apply(vault, connection, run);
}

export async function cloudDisconnect(): Promise<null> {
  const vault = await openVault();
  await commitSnapshot(vault.snapshot, snapshotStamp(vault.snapshot), null);
  return null;
}

export async function changePassword(current: unknown, next: unknown): Promise<null> {
  if (!await loadCloudState()) return changeLocalPassword(current, next);
  const vault = await openVault();
  const password = masterPassword(next, true);
  const previous = masterPassword(current);
  if (password === previous) throw new VaultError('请输入不同的新主密码。');
  const connection = await loadConnection(vault);
  if (!connection) throw new VaultError('同步设置已变化。');
  if (connection.config.kind === 'webdav') return changeLocalPassword(current, next);
  const run = await prepare(vault, connection, 'sync');
  if (!run.remote || run.preview.rekey || connection.pending) throw new VaultError('请先完成一次同步，再更换主密码。');
  const raw = await unwrapVaultKey(vault.snapshot.state.header, previous);
  try {
    await openCatalog(vault.snapshot.state, await importVaultKey(raw));
    const header = await wrapVaultKey(vault.vaultId, raw, password);
    const cloudSnapshot = { ...run.remote.snapshot, state: { ...run.remote.snapshot.state, header } };
    const local = { ...vault.snapshot, state: { ...vault.snapshot.state, header } };
    const encoded = await encodeCloud(cloudSnapshot, vault.key, run.remote.proof.generation + 1);
    if (!connection.verified) await run.storage.verifyConditionalWrite();
    assertLive(vault.session);
    await saveConnection(vault, { ...connection, verified: true, pending: { ...encoded.state, base: index(run.remote.catalog) } });
    await publish(run.storage, encoded, run.remote.etag, vault.key);
    await clearSession();
    await saveConnection(vault, { ...connection, verified: true, seen: undefined, pending: undefined, last: Date.now(), head: { ...encoded.state, revisions: index(run.remote.catalog) } }, local);
    return null;
  } finally { raw.fill(0); }
}

async function webDavStorage(input?: unknown) {
  const config = input === undefined ? (await loadConnection(await openVault()))?.config : readCloudConfig(input);
  if (config?.kind !== 'webdav') throw new VaultError('请先连接 WebDAV 备份目录。');
  await ensurePermission(config);
  return { config, storage: transport(config) };
}

export async function webDavConnect(input: unknown): Promise<CloudStatus> {
  const vault = await openVault();
  if (await loadCloudState()) throw new VaultError('请先断开已有存储连接。');
  const { config, storage } = await webDavStorage(input);
  await storage.checkWebDavDirectory();
  assertLive(vault.session);
  await saveConnection(vault, { config, verified: false });
  return { kind: 'webdav', target: config.endpoint };
}

export async function webDavList(input?: unknown): Promise<{ endpoint: string; xml: string }> {
  const { config, storage } = await webDavStorage(input);
  return { endpoint: config.endpoint, xml: await storage.listWebDavDirectory() };
}

export async function webDavUpload(password?: unknown): Promise<string> {
  const { storage } = await webDavStorage();
  return storage.uploadWebDavBackup(await backup(password));
}

export async function webDavDownload(name: unknown, input?: unknown): Promise<string> {
  const { storage } = await webDavStorage(input);
  const text = await storage.downloadWebDavBackup(name);
  return text.length > maxBackupBytes ? JSON.stringify(readSnapshot(parseBackup(text, maxCloudBytes))) : text;
}

async function prepareWebDavRestore(text: unknown, password: unknown, input: unknown) {
  const vault = await loadSnapshot() ? await openVault() : undefined;
  const config = vault ? (await loadConnection(vault))?.config : input === undefined ? undefined : readCloudConfig(input);
  if (config?.kind !== 'webdav') throw new VaultError('请先连接 WebDAV 备份目录。');
  const snapshot = readSnapshot(parseBackup(string(text, maxBackupBytes)));
  if (vault && snapshot.state.header.id === vault.vaultId) {
    const catalog = await verifySnapshot(snapshot, vault.key);
    if (catalog.accountName !== vault.catalog.accountName) throw new VaultError('备份与当前密码库不匹配。');
    return { snapshot, catalog, config, vault, key: vault.key, raw: undefined };
  }
  if (vault?.catalog.accountName) throw new VaultError('此备份属于另一个密码库，无法替换主账户的密码库。');
  if (password === undefined) return null;
  const raw = await unwrapVaultKey(snapshot.state.header, masterPassword(password));
  try {
    const key = await importVaultKey(raw);
    const catalog = await verifySnapshot(snapshot, key);
    return { snapshot, catalog, config, vault, key, raw };
  } catch (failure) {
    raw.fill(0);
    throw failure;
  }
}

export async function webDavRestorePreview(text: unknown, password: unknown, input: unknown) {
  const plan = await prepareWebDavRestore(text, password, input);
  if (!plan) return null;
  try {
    if (plan.vault) assertLive(plan.vault.session);
    return describeRestore(plan.catalog, plan.vault);
  } finally { plan.raw?.fill(0); }
}

export async function webDavRestore(text: unknown, password: unknown, input: unknown, expected: unknown) {
  const plan = await prepareWebDavRestore(text, password, input);
  if (!plan) throw new VaultError('请输入备份密码。');
  const { snapshot, catalog, config, vault, key, raw } = plan;
  try {
    const stamp = snapshotStamp(vault?.snapshot);
    if (stamp !== expected) throw new VaultError('本机密码库已变化，请重新验证备份。');
    if (raw === undefined) {
      const state = await sealCatalog(vault.snapshot.state.header, key, catalog);
      assertLive(vault.session);
      await commitSnapshot({ ...snapshot, state }, stamp);
      await clearSessionDrafts().catch(() => undefined);
      return vaultStatus();
    }
    const sealed = await sealVaultData(snapshot.state.header.id, key, localScope, { config, verified: false });
    if (vault) assertLive(vault.session);
    await commitSnapshot(snapshot, stamp, sealed, null);
    await clearSessionDrafts().catch(() => undefined);
    return await startSession(snapshot.state.header, raw);
  } finally { raw?.fill(0); }
}
