import { commitSnapshot, snapshotStamp } from './db';
import { fromBase64, sealCatalog } from './crypto';
import { archiveMethodTag, httpsOrigin, maxEntries, methodSwitchId, readLoginTag, VaultError, type LoginTag, type MethodRecord } from './model';
import { openVault } from './service';
import { assertLive, touchSession } from './session';

type Vault = Awaited<ReturnType<typeof openVault>>;
export interface MethodState {
  vaultId: string;
  revision: string | null;
  upgrade: boolean;
  enabled: boolean;
  tag: LoginTag | null;
}

export function methodState(vault: Vault, origin?: string): MethodState {
  const records = vault.catalog.methods ?? [];
  const setting = records.find(record => 'enabled' in record);
  const record = origin ? records.find(row => 'origin' in row && row.origin === origin) : setting;
  assertLive(vault.session);
  return { vaultId: vault.vaultId, enabled: setting?.enabled ?? true, upgrade: !records.length,
    revision: record?.revision ?? null, tag: record && 'tag' in record ? record.tag : null };
}

async function siteId(vault: Vault, origin: string) {
  const raw = fromBase64(vault.session.rawKey);
  try {
    const key = await crypto.subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const data = new TextEncoder().encode(JSON.stringify(['KeyPocket login method', vault.vaultId, origin]));
    const bytes = new Uint8Array(await crypto.subtle.sign('HMAC', key, data)).subarray(0, 16);
    const hex = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
    return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
  } finally { raw.fill(0); }
}

export async function writeMethod(fields: Record<string, unknown>, origin?: string) {
  const vault = await openVault();
  const current = methodState(vault, origin);
  if (current.vaultId !== fields.vaultId || current.revision !== fields.revision) throw new VaultError('密码库或记录已变化，请重新打开。');
  const records = vault.catalog.methods ?? [];
  const revision = crypto.randomUUID();
  let record: MethodRecord;
  if (origin !== undefined) {
    if (httpsOrigin(origin) !== origin) throw new VaultError('请选择 HTTPS 网站。');
    const tag = fields.tag === null ? null : readLoginTag(fields.tag);
    if (tag?.method === current.tag?.method && tag?.remark === current.tag?.remark) return current;
    const previous = records.find(row => 'origin' in row && row.origin === origin);
    if (previous && 'tag' in previous) {
      record = tag ? { ...previous, revision, tag } : archiveMethodTag(previous, Date.now());
    } else {
      record = { id: await siteId(vault, origin), revision, origin, tag };
    }
    if (!current.revision && records.filter(row => 'origin' in row).length >= maxEntries) throw new VaultError('网站标签已达数量上限。');
  } else {
    if (typeof fields.enabled !== 'boolean') throw new VaultError('开关设置无效。');
    if (current.enabled === fields.enabled && current.revision) return current;
    record = { id: methodSwitchId, revision, enabled: fields.enabled };
  }
  const catalog = { ...vault.catalog, methods: [...records.filter(row => row.id !== record.id), record] };
  const state = await sealCatalog(vault.snapshot.state.header, vault.key, catalog);
  await touchSession(vault.session);
  await commitSnapshot({ ...vault.snapshot, state }, snapshotStamp(vault.snapshot));
  return methodState({ ...vault, catalog }, origin);
}
