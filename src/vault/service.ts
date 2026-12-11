import { browser } from 'wxt/browser';
import { resetStorageKey, type RestorePreview, type TrashItem, type VaultStatus } from '../messages';
import { parsePasswordFile, type ImportPreview } from '../import-passwords';
import { fillUsageKey } from '../fill/protocol';
import { clearVaultStore, commitSnapshot, loadPin, loadSnapshot, snapshotStamp } from './db';
import { fromBase64, importVaultKey, openCatalog, openEntry, sealCatalog, sealEntry, unwrapVaultKey, verifyBackup, wrapVaultKey } from './crypto';
import { archiveMethodTag, entryInput, id, masterPassword, maxBackupBytes, maxEntries, object, string, VaultError, type Catalog, type Entry, type EntryInput, type EntrySummary, type MethodRecord, type VaultSnapshot } from './model';
import { assertLive, clearSession, liveSession, openSession, openStatus, startSession, touchSession } from './session';
import { readLockPolicy } from './lock-policy';

export async function status(): Promise<VaultStatus> {
  const snapshot = await loadSnapshot();
  if (!snapshot) return { state: 'new' };
  const session = await liveSession(snapshot.state.header);
  const pinOnly = snapshot.state.header.deviceBound === true;
  if (session) return openStatus(session, pinOnly);
  const pin = await loadPin();
  return { state: 'locked', vaultId: snapshot.state.header.id, pinOnly, hasPin: Boolean(pin) };
}

async function existingVault() {
  const snapshot = await loadSnapshot();
  if (!snapshot) throw new VaultError('请先创建或恢复密码库。');
  return snapshot;
}

async function openSnapshot(snapshot: VaultSnapshot) {
  const vaultId = snapshot.state.header.id;
  const unlocked = await openSession(snapshot.state.header);
  if (!unlocked) return undefined;
  const { key, session } = unlocked;
  const catalog = await openCatalog(snapshot.state, key);
  assertLive(session);
  return { snapshot, vaultId, key, session, catalog };
}

export async function tryOpenVault() {
  const snapshot = await loadSnapshot();
  return snapshot ? openSnapshot(snapshot) : undefined;
}

export async function openVault() {
  const opened = await openSnapshot(await existingVault());
  if (!opened) throw new VaultError('密码库已锁定，请重新解锁。');
  return opened;
}

export async function unlock(value: unknown): Promise<VaultStatus> {
  const snapshot = await existingVault();
  if (snapshot.state.header.deviceBound) throw new VaultError('请用本机 PIN 解锁。');
  const rawKey = await unwrapVaultKey(snapshot.state.header, masterPassword(value));
  try {
    await openCatalog(snapshot.state, await importVaultKey(rawKey));
    return await startSession(snapshot.state.header, rawKey);
  } finally {
    rawKey.fill(0);
  }
}

export async function lock(): Promise<null> {
  await clearSession();
  return null;
}

let resetChecked = false;

// Finish a confirmed reset before serving another request, including after a worker restart.
export async function resumeDeviceReset(): Promise<void> {
  if (resetChecked) return;
  const marker = (await browser.storage.local.get(resetStorageKey))[resetStorageKey] as { mode?: unknown } | undefined;
  if (marker?.mode === 'resetting') {
    await browser.storage.session.clear();
    await browser.alarms.clearAll();
    await clearVaultStore();
    await browser.storage.local.clear();
  }
  resetChecked = true;
}

export async function resetVault(expected: unknown): Promise<VaultStatus> {
  if ((await loadSnapshot())?.state.header.id !== id(expected)) throw new VaultError('密码库已变化，请重新确认重置。');
  await browser.storage.local.set({ [resetStorageKey]: { mode: 'resetting' } });
  resetChecked = false;
  await resumeDeviceReset();
  return status();
}

export async function setLockPolicy(value: unknown) {
  const policy = readLockPolicy(value);
  const { snapshot, session } = await openVault();
  const raw = fromBase64(session.rawKey);
  try { return await startSession(snapshot.state.header, raw, { policy, previous: session }); }
  finally { raw.fill(0); }
}

export async function activity() {
  const snapshot = await existingVault();
  const session = await liveSession(snapshot.state.header);
  if (!session) throw new VaultError('密码库已锁定，请重新解锁。');
  return touchSession(session);
}

export async function site(): Promise<string | null> {
  const url = await siteUrl();
  return url ? new URL(url).origin : null;
}

export async function siteUrl(): Promise<string | null> {
  const [tab] = await browser.tabs.query({ active: true, lastFocusedWindow: true });
  if (!tab?.url) return null;
  const url = new URL(tab.url);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
  return url.href;
}

export async function list(includeMethods: boolean) {
  const { catalog, session, vaultId } = await openVault();
  const uses = (await browser.storage.local.get(fillUsageKey))[fillUsageKey] as Record<string, number> | undefined;
  assertLive(session);
  const records = catalog.methods ?? [];
  const methods = includeMethods ? { vaultId, upgrade: !records.length,
    tags: records.flatMap(row => 'tag' in row && row.tag ? [{ id: row.id, origin: row.origin, revision: row.revision, tag: row.tag, favorite: row.favorite }] : []) } : null;
  return { items: catalog.items.filter(row => !row.trashedAt), uses: uses ?? {}, methods };
}

export async function read(entryId: unknown): Promise<Entry> {
  const wanted = id(entryId);
  const { snapshot, catalog, key, session, vaultId } = await openVault();
  const row = catalog.items.find(row => row.id === wanted && !row.trashedAt);
  const record = snapshot.entries.find(({ id }) => id === wanted);
  if (!row || !record) throw new VaultError('此条目已被删除或无法读取。');
  const body = await openEntry(vaultId, key, row, record.secret);
  await touchSession(session);
  return { ...row, ...body };
}

export async function save(value: unknown, itemId: unknown, baseRevision: unknown): Promise<EntrySummary> {
  const { secret, note, ...input } = entryInput(value);
  if (input.kind === 'login' && !input.username && !secret) throw new VaultError('请填写用户名或密码。');
  const { snapshot, catalog, key, session, vaultId } = await openVault();
  const entryId = itemId === undefined ? crypto.randomUUID() : id(itemId);
  const existing = catalog.items.find(({ id }) => id === entryId);
  if (itemId !== undefined && (!existing || existing.trashedAt || existing.revision !== id(baseRevision) || existing.kind !== input.kind)) {
    throw new VaultError('此条目已变化，请返回列表重新打开。');
  }
  if (!existing && catalog.items.length >= maxEntries) throw new VaultError('密码库已达到条目数量上限，请检查回收站。');
  const row = { ...input, id: entryId, revision: crypto.randomUUID(), favorite: existing?.favorite };
  const entry = { id: entryId, secret: await sealEntry(vaultId, key, row, { secret, note }) };
  const items = existing ? catalog.items.map((item) => item.id === entryId ? row : item) : [...catalog.items, row];
  const entries = existing ? snapshot.entries.map((record) => record.id === entryId ? entry : record) : [...snapshot.entries, entry];
  const state = await sealCatalog(snapshot.state.header, key, { ...catalog, items });
  await touchSession(session);
  await commitSnapshot({ ...snapshot, state, entries }, snapshotStamp(snapshot));
  return row;
}

type OpenVault = Awaited<ReturnType<typeof openVault>>;

async function updateLibrary(vault: OpenVault, rows: EntrySummary[], methods: MethodRecord[] | undefined,
  changes: { favorite?: boolean; trashedAt?: number }, purge = false): Promise<null> {
  const { snapshot, catalog, key, session, vaultId } = vault;
  const records = new Map(snapshot.entries.map(record => [record.id, record]));
  const items = new Map(catalog.items.map(row => [row.id, row]));
  const deleted = [...catalog.deleted];
  if (purge && deleted.length + rows.length > maxEntries) throw new VaultError('密码库已达到删除记录上限。');
  for (const row of rows) {
    const revision = crypto.randomUUID();
    if (purge) {
      items.delete(row.id);
      records.delete(row.id);
      deleted.push({ id: row.id, revision });
      continue;
    }
    const record = records.get(row.id);
    if (!record) throw new VaultError('无法读取条目，本次没有修改密码库。');
    const body = await openEntry(vaultId, key, row, record.secret);
    const next = { ...row, revision,
      favorite: changes.favorite === undefined ? row.favorite : changes.favorite ? true as const : undefined,
      trashedAt: changes.trashedAt === 0 ? undefined : changes.trashedAt ?? row.trashedAt };
    items.set(row.id, next);
    records.set(row.id, { id: row.id, secret: await sealEntry(vaultId, key, next, body) });
  }
  const state = await sealCatalog(snapshot.state.header, key, { ...catalog, items: [...items.values()], deleted, methods });
  await touchSession(session);
  await commitSnapshot({ ...snapshot, state, entries: [...records.values()] }, snapshotStamp(snapshot));
  return null;
}

export async function removeRecords(records: unknown, batch?: { vaultId: unknown; includeTags: boolean }): Promise<null> {
  if (!Array.isArray(records) || !records.length || records.length > 2 * maxEntries) throw new VaultError('请选择有效的待删除记录。');
  const revisions = new Map<string, string>();
  for (const value of records) {
    const row = object(value);
    revisions.set(id(row.id), id(row.revision));
  }
  if (revisions.size !== records.length) throw new VaultError('待删除记录有重复。');
  const vault = await openVault();
  const { catalog } = vault;
  if (batch && id(batch.vaultId) !== vault.vaultId) throw new VaultError('密码库已切换，请重新选择。');
  const matches = (row: { id: string; revision: string }) => revisions.get(row.id) === row.revision;
  const removed = catalog.items.filter(row => !row.trashedAt && matches(row));
  const tagCount = batch?.includeTags ? catalog.methods?.filter(row => 'tag' in row && row.tag && matches(row)).length ?? 0 : 0;
  if (removed.length + tagCount !== revisions.size) {
    throw new VaultError(batch ? '所选记录已变化，本次未删除任何记录。请重新选择。' : '此条目已变化，请返回列表重新打开。');
  }
  const trashedAt = Date.now();
  const methods = tagCount ? catalog.methods?.map(row => 'tag' in row && row.tag && matches(row)
    ? archiveMethodTag(row, trashedAt) : row) : catalog.methods;
  return updateLibrary(vault, removed, methods, { trashedAt });
}

export async function setFavorite(itemId: unknown, baseRevision: unknown, favorite: unknown): Promise<null> {
  const wanted = id(itemId);
  const revision = id(baseRevision);
  if (typeof favorite !== 'boolean') throw new VaultError('收藏状态无效。');
  const vault = await openVault();
  const { catalog } = vault;
  const entry = catalog.items.find(row => row.id === wanted && row.revision === revision && !row.trashedAt);
  if (entry) return !!entry.favorite === favorite ? null : updateLibrary(vault, [entry], catalog.methods, { favorite });
  const method = catalog.methods?.find(row => row.id === wanted && row.revision === revision && 'tag' in row && row.tag);
  if (!method || !('tag' in method)) throw new VaultError('此条目已变化，请重新打开。');
  if (!!method.favorite === favorite) return null;
  const methods = catalog.methods?.map(row => row === method
    ? { ...method, favorite: favorite ? true as const : undefined, revision: crypto.randomUUID() } : row);
  return updateLibrary(vault, [], methods, {});
}

export async function trashList(): Promise<TrashItem[]> {
  const { catalog } = await openVault();
  const entries: TrashItem[] = catalog.items.flatMap(row => row.trashedAt ? [{ id: row.id, revision: row.revision, title: row.title,
    kind: row.kind, detail: row.kind === 'login' ? row.username : undefined, trashedAt: row.trashedAt }] : []);
  const tags: TrashItem[] = (catalog.methods ?? []).flatMap(row => 'origin' in row ? (row.trash ?? []).map(item => ({
    id: item.id, revision: row.revision, title: new URL(row.origin).host, detail: item.tag.method, kind: 'method' as const,
    trashedAt: item.trashedAt, hasNewTag: !!row.tag,
  })) : []);
  return [...entries, ...tags].sort((a, b) => b.trashedAt - a.trashedAt);
}

export async function updateTrash(fields: Record<string, unknown>): Promise<null> {
  const wanted = id(fields.id);
  const revision = id(fields.revision);
  const purge = fields.action === 'purge';
  if (!purge && fields.action !== 'restore') throw new VaultError('回收站操作无效。');
  const vault = await openVault();
  const { catalog } = vault;
  const entry = catalog.items.find(row => row.id === wanted && row.revision === revision && row.trashedAt);
  if (entry) return updateLibrary(vault, [entry], catalog.methods, { trashedAt: 0 }, purge);
  const method = catalog.methods?.find(row => row.revision === revision && 'tag' in row && row.trash?.some(item => item.id === wanted));
  if (!method || !('tag' in method)) throw new VaultError('回收站条目已变化，请重新打开。');
  const archived = method.trash!.find(item => item.id === wanted)!;
  if (!purge && method.tag && fields.replaceTag !== true) throw new VaultError('本站已有登录方式，请先确认替换。');
  const next = !purge && method.tag ? archiveMethodTag(method, Date.now()) : method;
  const methods = catalog.methods?.map(row => row === method ? { ...next, revision: crypto.randomUUID(),
    ...(purge ? {} : { tag: archived.tag, favorite: archived.favorite }), trash: next.trash?.filter(item => item !== archived),
  } : row);
  return updateLibrary(vault, [], methods, {});
}

function importKey(entry: EntryInput | EntrySummary): string {
  return entry.kind === 'login'
    ? JSON.stringify([entry.kind, entry.title, entry.username, [...entry.urls].sort()])
    : JSON.stringify([entry.kind, entry.title]);
}

async function prepareImport(text: unknown, vault: Awaited<ReturnType<typeof openVault>>) {
  const matches = new Map<string, EntrySummary[]>();
  const encrypted = new Map(vault.snapshot.entries.map((record) => [record.id, record.secret]));
  const seen = new Set<string>();
  for (const item of vault.catalog.items) {
    if (item.trashedAt) continue;
    const key = importKey(item);
    const list = matches.get(key) ?? [];
    list.push(item);
    matches.set(key, list);
  }
  const parsed = parsePasswordFile(string(text, maxBackupBytes));
  for (const { row, entry } of parsed.rows) {
    if (!entry) continue;
    const key = importKey(entry);
    const fingerprint = JSON.stringify([key, entry.secret, entry.note || '']);
    let duplicate = seen.has(fingerprint);
    for (const prior of duplicate ? [] : matches.get(key) ?? []) {
      const secret = encrypted.get(prior.id);
      if (!secret) throw new VaultError('已有条目无法读取，请检查密码库。');
      const body = await openEntry(vault.vaultId, vault.key, prior, secret);
      if (body.secret === entry.secret && (body.note || '') === (entry.note || '')) { duplicate = true; break; }
    }
    if (duplicate) row.state = 'duplicate';
    seen.add(fingerprint);
  }
  assertLive(vault.session);
  return parsed;
}

export async function importPreview(text: unknown): Promise<ImportPreview> {
  const vault = await openVault();
  const { format, rows } = await prepareImport(text, vault);
  return { format, revision: vault.snapshot.state.revision, rows: rows.map(({ row }) => row) };
}

export async function importEntries(text: unknown, revision: unknown, approvals: unknown): Promise<number> {
  const vault = await openVault();
  if (vault.snapshot.state.revision !== id(revision)) throw new VaultError('密码库已更新，请重新选择导入文件。');
  const selected = object(approvals);
  const { rows } = await prepareImport(text, vault);
  const items = [...vault.catalog.items];
  const entries = [...vault.snapshot.entries];
  for (const { row, entry } of rows) {
    if (!entry || row.state !== 'ready') continue;
    const { secret, note, ...metadata } = entry.kind === 'login'
      ? entryInput({ ...entry, origins: selected[row.line] ?? [] }) : entry;
    const item = { ...metadata, id: crypto.randomUUID(), revision: crypto.randomUUID() };
    entries.push({ id: item.id, secret: await sealEntry(vault.vaultId, vault.key, item, { secret, note }) });
    items.push(item);
  }
  const added = items.length - vault.catalog.items.length;
  if (items.length > maxEntries) throw new VaultError('导入后将超过密码库的条目数量上限。');
  if (added) {
    const state = await sealCatalog(vault.snapshot.state.header, vault.key, { ...vault.catalog, items });
    await touchSession(vault.session);
    await commitSnapshot({ ...vault.snapshot, state, entries }, snapshotStamp(vault.snapshot));
  }
  return added;
}

export async function backup(password?: unknown): Promise<string> {
  const snapshot = await existingVault();
  const session = await liveSession(snapshot.state.header);
  if (!session) throw new VaultError('请先解锁密码库再导出。');
  if (snapshot.state.header.deviceBound) {
    const portablePassword = masterPassword(password, true);
    const raw = fromBase64(session.rawKey);
    try {
      const header = await wrapVaultKey(snapshot.state.header.id, raw, portablePassword);
      snapshot.state = { ...snapshot.state, header };
    } finally { raw.fill(0); }
  }
  const result = JSON.stringify(snapshot);
  await touchSession(session);
  return result;
}

export function describeRestore(catalog: Catalog, current?: { snapshot: VaultSnapshot; catalog: Catalog }): RestorePreview {
  const original = current?.catalog;
  const existing = original ? original.items.length + (original.methods ?? []).filter(row => 'enabled' in row || row.tag).length : 0;
  const active = catalog.items.filter(row => !row.trashedAt);
  const logins = active.filter(({ kind }) => kind === 'login').length;
  const trashed = catalog.items.length - active.length + (catalog.methods ?? []).reduce((count, row) => count + ('origin' in row ? row.trash?.length ?? 0 : 0), 0);
  return { expected: snapshotStamp(current?.snapshot), logins, notes: active.length - logins, existing,
    siteTags: (catalog.methods ?? []).filter(row => 'tag' in row && row.tag).length,
    ...(trashed && { trashed }),
    methodSwitch: catalog.methods?.find(row => 'enabled' in row)?.enabled };
}

export async function previewRestore(text: unknown, password: unknown): Promise<RestorePreview> {
  const current = await loadSnapshot() ? await openVault() : undefined;
  const { catalog } = await verifyBackup(string(text, maxBackupBytes), masterPassword(password));
  return describeRestore(catalog, current);
}

export async function restore(text: unknown, password: unknown, expected: unknown): Promise<null> {
  const current = await loadSnapshot();
  if (snapshotStamp(current) !== expected) throw new VaultError('本机密码库已变化，请重新验证备份。');
  const session = current ? await liveSession(current.state.header) : undefined;
  if (current && !session) throw new VaultError('请先解锁本机密码库。');
  const { snapshot } = await verifyBackup(string(text, maxBackupBytes), masterPassword(password));
  if (session) assertLive(session);
  await clearSession();
  await commitSnapshot(snapshot, snapshotStamp(current), null, null);
  return null;
}

export async function changePassword(current: unknown, next: unknown): Promise<null> {
  const password = masterPassword(next, true);
  const oldPassword = masterPassword(current);
  if (oldPassword === password) throw new VaultError('请输入与当前主密码不同的新主密码。');
  const { snapshot, session, vaultId } = await openVault();
  const rawKey = await unwrapVaultKey(snapshot.state.header, oldPassword);
  try {
    await openCatalog(snapshot.state, await importVaultKey(rawKey));
    const header = await wrapVaultKey(vaultId, rawKey, password);
    assertLive(session);
    await clearSession();
    await commitSnapshot({ ...snapshot, state: { ...snapshot.state, header } }, snapshotStamp(snapshot));
    return null;
  } finally {
    rawKey.fill(0);
  }
}
