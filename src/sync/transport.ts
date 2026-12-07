import { AwsClient } from 'aws4fetch';
import { toBase64 } from '../vault/crypto';
import { httpsOrigin, maxBackupBytes, object, string, VaultError } from '../vault/model';

export type CloudConfig = {
  endpoint: string;
} & ({ kind: 'webdav'; username: string; password: string }
  | { kind: 's3'; bucket: string; region: string; prefix: string; accessKeyId: string; secretAccessKey: string; sessionToken?: string });

export interface RemoteObject { text: string; etag: string }
export const cloudFile = 'keypocket-v1.kpb';
export const maxCloudBytes = maxBackupBytes + 1024;

export function isWebDavBackupName(name: unknown): name is string {
  return typeof name === 'string' && (name === cloudFile
    || /^keypocket-\d{8}T\d{9}Z-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\.kpb$/.test(name));
}

export class CloudRace extends VaultError {
  constructor() { super('云端版本已更新，请重新预览后再同步。'); }
}

export function readCloudConfig(value: unknown): CloudConfig {
  const row = object(value);
  const address = string(row.endpoint, 4096).trim();
  let url: URL;
  try { url = new URL(address); } catch { throw new VaultError('请输入有效的 HTTPS 存储地址。'); }
  url.pathname = url.pathname.replace(/\/+$/, '') + '/';
  const endpoint = url.href;
  if (!httpsOrigin(url.href) || url.search || url.hash) throw new VaultError('存储地址须使用 HTTPS，连接凭据请填在专用字段。');
  if (row.kind === 'webdav') {
    const username = string(row.username, 1024).trim();
    const password = string(row.password, 4096);
    if (!username || username.includes(':') || !password) throw new VaultError('请输入 WebDAV 用户名和应用密码。');
    return { kind: 'webdav', endpoint, username, password };
  }
  if (row.kind !== 's3') throw new VaultError('请选择 WebDAV 或 S3。');
  const bucket = string(row.bucket, 63).trim();
  const region = string(row.region, 64).trim();
  const prefix = string(row.prefix ?? '', 512).trim().replace(/^\/+|\/+$/g, '');
  const accessKeyId = string(row.accessKeyId, 1024).trim();
  const secretAccessKey = string(row.secretAccessKey, 4096);
  const sessionToken = row.sessionToken ? string(row.sessionToken, 4096) : undefined;
  if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket) || !/^[a-z0-9-]+$/.test(region) || !accessKeyId || !secretAccessKey) {
    throw new VaultError('请输入有效的 S3 存储桶、区域和访问密钥。');
  }
  if (prefix.split('/').some((part) => part === '.' || part === '..')) throw new VaultError('S3 前缀格式无效。');
  return { kind: 's3', endpoint, bucket, region, prefix, accessKeyId, secretAccessKey, sessionToken };
}

export function targetUrl(config: CloudConfig, key = cloudFile): string {
  const parts = config.kind === 's3' ? [config.bucket, ...config.prefix.split('/').filter(Boolean), key] : [key];
  return new URL(parts.map(encodeURIComponent).join('/'), config.endpoint).href;
}

async function readLimited(response: Response, limit = maxCloudBytes): Promise<string> {
  const size = Number(response.headers.get('content-length') ?? 0);
  const reader = response.body?.getReader();
  if (!reader || size > limit) { await reader?.cancel(); throw new VaultError('云端快照为空或超过允许大小。'); }
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let count = 0;
  let text = '';
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) return text + decoder.decode();
      count += chunk.value.length;
      if (count > limit) throw new VaultError('云端快照超过允许大小。');
      text += decoder.decode(chunk.value, { stream: true });
    }
  } catch (failure) {
    await reader.cancel().catch(() => undefined);
    if (failure instanceof VaultError) throw failure;
    throw new VaultError('无法读取完整的云端快照。');
  } finally { reader.releaseLock(); }
}

function failed(status: number): VaultError {
  if (status === 401 || status === 403) return new VaultError('存储认证或授权失败，请核对凭据和对象权限。');
  return new VaultError(`存储请求未完成（HTTP ${status}）。`);
}

export function transport(config: CloudConfig) {
  const auth = config.kind === 'webdav'
    ? `Basic ${toBase64(new TextEncoder().encode(`${config.username}:${config.password}`))}` : undefined;
  const s3 = config.kind === 's3' ? new AwsClient({ ...config, service: 's3', retries: 0 }) : undefined;
  async function request(key: string, init: RequestInit): Promise<Response> {
    const headers = new Headers(init.headers);
    if (auth) headers.set('Authorization', auth);
    const options: RequestInit = { ...init, headers, redirect: 'error', credentials: 'omit', cache: 'no-store', signal: AbortSignal.timeout(10_000) };
    const url = targetUrl(config, key);
    try { return await (s3 ? s3.fetch(url, options) : fetch(url, options)); }
    catch { throw new VaultError('无法连接所选存储，请检查 HTTPS 地址、证书和网络。'); }
  }

  async function read(key = cloudFile): Promise<RemoteObject | null> {
    const response = await request(key, { method: 'GET' });
    if (response.status === 404) return null;
    if (!response.ok) throw failed(response.status);
    const etag = response.headers.get('etag');
    if (!etag || !/^"[^"\r\n]{1,256}"$/.test(etag)) throw new VaultError('所选存储必须返回可用于条件写的强 ETag。');
    return { etag, text: await readLimited(response) };
  }

  async function put(text: string, expected: string | null, key = cloudFile): Promise<void> {
    const headers = { 'Content-Type': 'application/octet-stream', ...(expected === null ? { 'If-None-Match': '*' } : { 'If-Match': expected }) };
    const response = await request(key, { method: 'PUT', headers, body: text });
    if (response.status === 409 || response.status === 412 || response.status === 404 && expected !== null) throw new CloudRace();
    if (!response.ok) throw failed(response.status);
  }

  async function verifyConditionalWrite(): Promise<void> {
    const key = `.keypocket-probe-${crypto.randomUUID()}`;
    await put('KeyPocket conditional write probe', null, key);
    try {
      const existing = await read(key);
      if (!existing) throw new VaultError('无法读回同步探测对象。');
      for (const expected of [null, `"stale-${crypto.randomUUID()}"`]) {
        try { await put('KeyPocket probe', expected, key); }
        catch (failure) { if (failure instanceof CloudRace) continue; throw failure; }
        throw new VaultError('所选存储未拒绝过期的条件写。');
      }
      await put('KeyPocket verified probe', existing.etag, key);
    } finally {
      const cleanup = await request(key, { method: 'DELETE' });
      if (!cleanup.ok && cleanup.status !== 404) throw new VaultError('无法清理同步探测对象，请检查存储的删除权限。');
    }
  }

  async function webDavDirectory(depth: '0' | '1'): Promise<Response> {
    const response = await request('', {
      method: 'PROPFIND', headers: { Depth: depth, 'Content-Type': 'application/xml; charset=utf-8' },
      body: '<d:propfind xmlns:d="DAV:"><d:prop><d:resourcetype/></d:prop></d:propfind>',
    });
    if (response.status === 207) return response;
    await response.body?.cancel().catch(() => undefined);
    if (response.status === 404) throw new VaultError('WebDAV 目录无法访问（HTTP 404）。请核对完整目录地址，并确认目录已创建。');
    throw failed(response.status);
  }

  async function checkWebDavDirectory(): Promise<void> {
    const response = await webDavDirectory('0');
    await response.body?.cancel().catch(() => undefined);
  }

  async function listWebDavDirectory(): Promise<string> {
    return readLimited(await webDavDirectory('1'), 4 * 1024 * 1024);
  }

  async function uploadWebDavBackup(backup: string): Promise<string> {
    const timestamp = new Date().toISOString().replace(/[-:.]/g, '');
    const name = `keypocket-${timestamp}-${crypto.randomUUID()}.kpb`;
    const response = await request(name, { method: 'PUT', headers: { 'Content-Type': 'application/octet-stream' }, body: backup });
    await response.body?.cancel().catch(() => undefined);
    if (!response.ok) throw failed(response.status);
    return name;
  }

  async function downloadWebDavBackup(name: unknown): Promise<string> {
    if (!isWebDavBackupName(name)) throw new VaultError('WebDAV 备份文件名无效。');
    const response = await request(name, { method: 'GET' });
    if (response.status === 404) throw new VaultError('此备份已不存在，请重新获取备份列表。');
    if (response.status !== 200) throw failed(response.status);
    return readLimited(response, name === cloudFile ? maxCloudBytes : maxBackupBytes);
  }

  return { read, put, verifyConditionalWrite, checkWebDavDirectory, listWebDavDirectory, uploadWebDavBackup, downloadWebDavBackup };
}
