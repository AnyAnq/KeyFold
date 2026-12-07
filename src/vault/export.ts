import { passwordCsvCell, passwordCsvColumns } from '../password-csv';
import { openEntry } from './crypto';
import { maxBackupBytes, VaultError } from './model';
import { openVault } from './service';
import { touchSession } from './session';

export async function exportPasswords(format: unknown): Promise<string> {
  if (format !== 'json' && format !== 'csv') throw new VaultError('不支持的导出格式。');
  const { snapshot, catalog, vaultId, key, session } = await openVault();
  const records = new Map(snapshot.entries.map(entry => [entry.id, entry.secret]));
  if (records.size !== snapshot.entries.length || records.size !== catalog.items.length) {
    throw new VaultError('密码库目录与条目数量不一致。');
  }

  const csv = format === 'csv';
  const start = csv ? '\uFEFF' + passwordCsvColumns.join(',') + '\r\n' : '{"encrypted":false,"folders":[],"items":[\n';
  const end = csv ? '' : '\n]}\n';
  const encoder = new TextEncoder();
  let size = encoder.encode(start + end).length;
  const parts = [start];
  for (const item of catalog.items) {
    if (item.trashedAt) continue;
    const record = records.get(item.id);
    if (!record) throw new VaultError('密码库中有条目无法读取。');
    const { secret, note } = await openEntry(vaultId, key, item, record);
    let row: string;
    if (csv) {
      const cells = item.kind === 'login' ? ['login', item.title, item.username, secret, JSON.stringify(item.urls), note ?? '']
        : ['note', item.title, '', '', '', secret];
      row = cells.map(passwordCsvCell).join(',') + '\r\n';
    } else {
      const entry = item.kind === 'login' ? { type: 1, name: item.title, notes: note ?? '',
        login: { username: item.username, password: secret, uris: item.urls.map(uri => ({ uri, match: null })) } }
        : { type: 2, name: item.title, notes: secret, secureNote: { type: 0 } };
      row = (parts.length === 1 ? '' : ',\n') + JSON.stringify(entry);
    }
    size += encoder.encode(row).length;
    if (size > maxBackupBytes) throw new VaultError('明文文件超过 32 MB 导出上限。');
    parts.push(row);
  }
  await touchSession(session);
  return parts.join('') + end;
}
