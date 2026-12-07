import { sealCatalog } from '../vault/crypto';
import { id, maxEntries, object, VaultError, type Catalog, type EncryptedEntry, type EntrySummary, type MethodRecord, type VaultSnapshot } from '../vault/model';

export interface Revision { id: string; revision: string; deleted?: true }
export interface Version extends Revision { item?: EntrySummary; ciphertext?: EncryptedEntry; method?: MethodRecord }
export type SyncChoices = Record<string, 'local' | 'remote'>;
export function readSyncChoices(raw: unknown): SyncChoices {
  if (raw === undefined) return {};
  return Object.fromEntries(Object.entries(object(raw)).map(([key, side]) => {
    if (side !== 'local' && side !== 'remote') throw new VaultError('同步选择无效。');
    return [id(key), side];
  }));
}
export interface MethodConflict { id: string; local: MethodRecord; remote: MethodRecord }
interface EntryConflict { id: string; local: Version; remote: Version }
interface Side { snapshot: VaultSnapshot; catalog: Catalog }
interface MergePlan {
  versions: Version[];
  conflicts: EntryConflict[];
  methodConflicts: MethodConflict[];
  outgoing: number;
  incoming: number;
}

export function index(catalog: Catalog): Revision[] {
  const live = [...catalog.items, ...(catalog.methods ?? [])].map(({ id, revision }) => ({ id, revision }));
  return [...live, ...catalog.deleted.map(({ id, revision }) => ({ id, revision, deleted: true as const }))];
}

function versions(side: Side | null): Map<string, Version> {
  if (!side) return new Map();
  const encrypted = new Map(side.snapshot.entries.map((entry) => [entry.id, entry]));
  const active = side.catalog.items.map((item): Version => {
    const ciphertext = encrypted.get(item.id);
    if (!ciphertext) throw new VaultError('同步目录与条目不一致。');
    return { id: item.id, revision: item.revision, item, ciphertext };
  });
  const deleted = side.catalog.deleted.map(({ id, revision }): Version => ({ id, revision, deleted: true }));
  const methods = (side.catalog.methods ?? []).map((method): Version => ({ id: method.id, revision: method.revision, method }));
  return new Map([...active, ...deleted, ...methods].map((row) => [row.id, row]));
}

function same(a?: Revision, b?: Revision): boolean {
  return a?.revision === b?.revision && a?.deleted === b?.deleted;
}

export function planMerge(local: Side, remote: Side | null, previous: Revision[], choices: SyncChoices = {}): MergePlan {
  const a = versions(local);
  const b = versions(remote);
  const baseline = new Map(previous.map((item) => [item.id, item]));
  const result: MergePlan = { versions: [], conflicts: [], methodConflicts: [], outgoing: 0, incoming: 0 };
  for (const id of new Set([...a.keys(), ...b.keys()])) {
    const lhs = a.get(id);
    const rhs = b.get(id);
    const base = baseline.get(id);
    let merged: Version;
    if (!lhs) merged = rhs!;
    else if (!rhs || same(lhs, rhs)) merged = lhs;
    else if (same(lhs, base)) merged = rhs;
    else if (same(rhs, base)) merged = lhs;
    else if (lhs.method || rhs.method) {
      const left = lhs.method, right = rhs.method;
      if (!left || !right || ('origin' in left ? !('origin' in right) || left.origin !== right.origin : 'origin' in right)) {
        throw new VaultError('同步记录的网站身份不一致。');
      }
      const equal = 'enabled' in left && 'enabled' in right ? left.enabled === right.enabled
        : 'tag' in left && 'tag' in right && left.tag?.method === right.tag?.method && left.tag?.remark === right.tag?.remark
          && left.favorite === right.favorite && JSON.stringify(left.trash ?? []) === JSON.stringify(right.trash ?? []);
      if (equal) merged = lhs.revision < rhs.revision ? lhs : rhs;
      else {
        result.methodConflicts.push({ id, local: left, remote: right });
        merged = choices[id] === 'remote' ? rhs : lhs;
      }
    }
    else if (lhs.deleted && rhs.deleted) merged = lhs.revision < rhs.revision ? lhs : rhs;
    else {
      result.conflicts.push({ id, local: lhs, remote: rhs });
      merged = choices[id] === 'remote' ? rhs : lhs;
    }
    result.versions.push(merged);
    if (!same(merged, lhs)) result.incoming++;
    if (!same(merged, rhs)) result.outgoing++;
  }
  return result;
}

export async function mergeSnapshot(local: Side, plan: MergePlan, key: CryptoKey): Promise<Side> {
  if (!plan.incoming) return local;
  const items: EntrySummary[] = [];
  const deleted: Catalog['deleted'] = [];
  const entries: EncryptedEntry[] = [];
  const methods: MethodRecord[] = [];
  for (const version of plan.versions) {
    if (version.method) methods.push(version.method);
    else if (version.deleted) deleted.push({ id: version.id, revision: version.revision });
    else if (version.item && version.ciphertext) { items.push(version.item); entries.push(version.ciphertext); }
  }
  const { header } = local.snapshot.state;
  if (items.length > maxEntries || deleted.length > maxEntries) throw new VaultError('同步后将超过密码库的条目数量上限。');
  if (methods.filter(row => 'origin' in row).length > maxEntries) throw new VaultError('同步后将超过网站标签数量上限。');
  const catalog: Catalog = { ...local.catalog, items, deleted, ...(methods.length && { methods }) };
  const state = await sealCatalog(header, key, catalog);
  return { snapshot: { ...local.snapshot, state, entries }, catalog };
}
