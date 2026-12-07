import { entryInput, httpsOrigin, maxBackupBytes, maxEntries, object, string, VaultError, type EntryInput } from './vault/model';
import { passwordCsvColumns, readPasswordCsvCell } from './password-csv';

interface CsvRow { line: number; cells: string[] }

interface ImportRow {
  line: number;
  title: string;
  state: 'ready' | 'duplicate' | 'review';
  origins: string[];
  reason?: string;
}

export interface ImportPreview {
  format: string;
  revision: string;
  rows: ImportRow[];
}

function csv(text: string): CsvRow[] {
  const rows: CsvRow[] = [];
  let cells: string[] = [];
  let cell = '';
  let state: 'value' | 'quoted' | 'closed' = 'value';
  let line = 1;
  let rowLine = line;
  function finishCell() {
    if (cells.length >= 256) throw new VaultError('CSV 列数过多。');
    cells.push(cell);
    cell = '';
    state = 'value';
  }
  function finishRow() {
    finishCell();
    if (cells.some((value) => value.length > 0)) rows.push({ line: rowLine, cells });
    if (rows.length > maxEntries + 1) throw new VaultError('CSV 超过条目数量上限。');
    cells = [];
  }

  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (state === 'quoted') {
      if (char === '"') {
        if (text[i + 1] === '"') { cell += char; i++; }
        else state = 'closed';
      } else {
        cell += char;
        if (char === '\n' || (char === '\r' && text[i + 1] !== '\n')) line++;
      }
    } else if (char === ',') {
      finishCell();
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[i + 1] === '\n') i++;
      finishRow();
      rowLine = ++line;
    } else if (char === '"' && state === 'value' && !cell) {
      state = 'quoted';
    } else if (char === '"' || state === 'closed') {
      throw new VaultError(`CSV 第 ${rowLine} 行的引号格式无效。`);
    } else {
      cell += char;
    }
  }
  if (state === 'quoted') throw new VaultError(`CSV 第 ${rowLine} 行的引号未结束。`);
  finishRow();
  return rows;
}

function urlsFromCell(value: string): string[] {
  if (value.includes('"')) return csv(value).flatMap(({ cells }) => cells);
  return value.split(/,\s*(?=[a-z][a-z\d+.-]*:\/\/|[\w-]+(?:\.[\w-]+)+)/i);
}

type Fields = Record<string, unknown>;
interface ParsedRow { row: ImportRow; entry?: EntryInput }
interface ParsedFile { format: string; rows: ParsedRow[] }

function field(value: unknown): string { return string(value ?? '', maxBackupBytes); }
function array(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw new VaultError('记录列表格式无效。');
  return value;
}

function parseRow(line: number, title: unknown, read: () => EntryInput): ParsedRow {
  try {
    const entry = entryInput(read());
    if (entry.kind === 'login' && !entry.username && !entry.secret) throw new VaultError('用户名和密码均为空');
    const origins = entry.kind === 'login' ? [...new Set(entry.urls.map(httpsOrigin).filter(origin => origin !== undefined))] : [];
    return { entry, row: { line, title: entry.title, state: 'ready', origins } };
  } catch (error) {
    return { row: { line, title: typeof title === 'string' && title.trim() ? title.trim().slice(0, 200) : '未命名记录',
      state: 'review', reason: error instanceof VaultError ? error.message : '记录格式无效', origins: [] } };
  }
}

function login(title: string, username: string, secret: string, urls: string[], note: string): EntryInput {
  return { kind: 'login', title, username, secret, urls, note, origins: [] };
}

function tableSource(keys: string[]) {
  const has = (...columns: string[]) => columns.every(key => keys.includes(key));
  if (has(...passwordCsvColumns)) return 'KeyPocket';
  if (has('type', 'name', 'notes', 'login_uri', 'login_username', 'login_password')) return 'Bitwarden';
  if (has('title', 'note') && keys.every(key => ['title', 'note', 'category'].includes(key))) return 'Dashlane 安全笔记';
  if (has('url', 'username', 'password') || has('website', 'username', 'password')) {
    if (has('username2') || has('otpsecret') || has('otpurl') || has('title', 'note')) return 'Dashlane';
    if (has('title')) return '1Password';
    return 'Chrome / Edge';
  }
  throw new VaultError('无法识别文件字段。请选择受支持的登录或安全笔记导出文件。');
}

function tableEntry(source: string, data: Fields): EntryInput {
  const read = (key: string) => field(data[key]);
  if (source === 'KeyPocket') {
    const cell = (key: string) => readPasswordCsvCell(read(key));
    if (cell('keypocket_type') === 'note') return { kind: 'note', title: cell('title'), secret: cell('notes') };
    if (cell('keypocket_type') !== 'login') throw new VaultError('当前支持登录和安全笔记');
    const urls = array(JSON.parse(cell('urls'))).map(field);
    return login(cell('title'), cell('username'), cell('password'), urls, cell('notes'));
  }
  if (['login_totp', 'fields', 'otpauth', 'otpsecret', 'otpurl'].some(key => read(key).trim())
    || !['', '0', 'false'].includes(String(data.reprompt ?? '').trim().toLowerCase())) throw new VaultError('含自定义字段、验证码或再次确认设置');
  if (!['', '0', 'false', 'no'].includes(String(data.archived ?? '').trim().toLowerCase())) throw new VaultError('已归档的记录');
  if (source === 'Bitwarden') {
    const title = read('name');
    if (read('type') === 'note') return { kind: 'note', title, secret: read('notes') };
    if (read('type') !== 'login') throw new VaultError('当前支持登录和安全笔记');
    return login(title, read('login_username'), read('login_password'), urlsFromCell(read('login_uri')), read('notes'));
  }
  if (source === 'Dashlane 安全笔记') return { kind: 'note', title: read('title'), secret: read('note') };
  if (data.type && data.type !== 'login') throw new VaultError('当前支持登录和安全笔记');
  const url = read('url') || read('website');
  let title = read('title') || read('name');
  if (!title) {
    try { title = new URL(url).hostname; } catch { throw new VaultError('缺少名称或有效网址'); }
  }
  const usernames = [...new Set([read('username'), read('username2'), read('username3')].filter(Boolean))];
  const notes = [read('note') || read('notes'), ...usernames.slice(1).map(value => '其他用户名：' + value)];
  return login(title, usernames[0] ?? '', read('password'), [url], notes.filter(Boolean).join('\n'));
}

function bitwardenItem(item: Fields): EntryInput {
  const title = field(item.name);
  if (item.deletedDate || item.archivedDate) throw new VaultError('已删除或归档的记录');
  if (array(item.fields ?? []).length || array(item.attachments ?? []).length || (item.reprompt ?? 0) !== 0) {
    throw new VaultError('含自定义字段、附件或再次确认设置');
  }
  if (item.type === 2) return { kind: 'note', title, secret: field(item.notes) };
  if (item.type !== 1) throw new VaultError('当前支持登录和安全笔记');
  const data = object(item.login);
  if (data.totp || array(data.fido2Credentials ?? []).length) throw new VaultError('含验证码或通行密钥');
  const urls = array(data.uris ?? []).map(value => {
    const uri = object(value);
    if (uri.match != null) throw new VaultError('含自定义网址匹配规则');
    return field(uri.uri);
  });
  return login(title, field(data.username), field(data.password), urls, field(item.notes));
}

function onePasswordItem(item: Fields): EntryInput {
  const overview = object(item.overview);
  const details = object(item.details);
  const title = field(overview.title);
  if (item.state && item.state !== 'active') throw new VaultError('已归档或删除的记录');
  if (!['001', '003', '005'].includes(field(item.categoryUuid))) throw new VaultError('当前支持登录和安全笔记');
  let password = field(details.password);
  for (const section of array(details.sections ?? [])) {
    for (const raw of array(object(section).fields ?? [])) {
      const part = object(raw);
      const value = object(part.value);
      if (item.categoryUuid === '005' && part.id === 'password' && typeof value.concealed === 'string') password = value.concealed;
      else if (Object.values(value).some(content => content != null && content !== '')) throw new VaultError('含自定义字段、附件或验证码');
    }
  }
  if (details.documentAttributes || item.file) throw new VaultError('含附件');
  if (item.categoryUuid === '003') return { kind: 'note', title, secret: field(details.notesPlain) };
  let username = '';
  for (const raw of array(details.loginFields ?? [])) {
    const value = object(raw);
    if (value.designation === 'username') username = field(value.value);
    else if (value.designation === 'password') password = field(value.value);
    else if (value.value) throw new VaultError('含其他已保存的表单字段');
  }
  const urls = [field(overview.url), ...array(overview.urls ?? []).map(value => field(object(value).url))];
  return login(title, username, password, urls, field(details.notesPlain));
}

function parseJson(text: string): ParsedFile {
  let data: unknown;
  try { data = JSON.parse(text); } catch { throw new VaultError('JSON 格式无效，请重新选择导出文件。'); }
  const rows: ParsedRow[] = [];
  function append(items: unknown, reader: (item: Fields) => EntryInput) {
    const records = array(items);
    if (records.length + rows.length > maxEntries) throw new VaultError('JSON 超过条目数量上限。');
    for (const value of records) {
      const record = value as Fields | null;
      const title = record?.name ?? record?.title ?? (record?.overview as Fields | null)?.title;
      rows.push(parseRow(rows.length + 1, title, () => reader(object(value))));
    }
  }
  if (Array.isArray(data)) {
    let recognized = false;
    append(data, item => {
      const fields = Object.fromEntries(Object.entries(item).map(([key, value]) => [key.toLowerCase(), value]));
      const source = tableSource(Object.keys(fields));
      recognized = true;
      return tableEntry(source, fields);
    });
    if (!recognized) throw new VaultError('无法识别 JSON 导出格式。');
    return { format: '表格 JSON', rows };
  }
  const root = object(data);
  if (root.encrypted === true || root.passwordProtected === true) throw new VaultError('请选择未加密的 JSON 导出文件。');
  if (Array.isArray(root.items)) {
    append(root.items, bitwardenItem);
    return { format: 'Bitwarden JSON', rows };
  }
  if (Array.isArray(root.accounts)) {
    for (const account of root.accounts) {
      for (const vault of array(object(account).vaults)) append(object(vault).items, onePasswordItem);
    }
    return { format: '1Password JSON', rows };
  }
  if (Array.isArray(root.AUTHENTIFIANT) || Array.isArray(root.SECURENOTE)) {
    for (const [category, items] of Object.entries(root)) {
      if (!Array.isArray(items)) continue;
      append(items, item => {
        if (!['', '0', 'false'].includes(String(item.secured ?? '').toLowerCase())) throw new VaultError('含再次确认设置');
        if (category === 'SECURENOTE') {
          const body = item.content ?? item.note;
          if (typeof body !== 'string') throw new VaultError('无法识别安全笔记正文');
          return { kind: 'note', title: field(item.title), secret: body };
        }
        if (category !== 'AUTHENTIFIANT') throw new VaultError('当前支持登录和安全笔记');
        return tableEntry('Dashlane', { ...item, url: item.domain, username: item.login, username2: item.secondaryLogin,
          username3: item.email, otpsecret: item.otpSecret, otpurl: item.otpUrl });
      });
    }
    return { format: 'Dashlane JSON', rows };
  }
  throw new VaultError('无法识别 JSON 导出格式。');
}

export function parsePasswordFile(text: string): ParsedFile {
  if (new TextEncoder().encode(text).length > maxBackupBytes) throw new VaultError('导入文件超过 32 MB。');
  const content = text.replace(/^\uFEFF/, '');
  if (/^\s*[\[{]/.test(content)) return parseJson(content);
  const [header, ...rows] = csv(content);
  if (!header) throw new VaultError('导入文件为空。');
  const keys = header.cells.map(key => key.trim().toLowerCase());
  if (new Set(keys).size !== keys.length) throw new VaultError('CSV 表头含重复列名。');
  const source = tableSource(keys);
  return { format: source + ' CSV', rows: rows.map(({ line, cells }) => {
    const data = Object.fromEntries(keys.map((key, i) => [key, cells[i]]));
    const title = source === 'KeyPocket' ? readPasswordCsvCell(data.title ?? '') : data.name ?? data.title;
    return parseRow(line, title, () => {
      if (cells.length !== keys.length) throw new VaultError('列数与表头不一致');
      return tableEntry(source, data);
    });
  }) };
}
