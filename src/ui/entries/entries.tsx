import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { browser } from 'wxt/browser';
import { errorMessage, request } from '../client';
import { httpsOrigin, type Entry, type EntrySummary } from '../../vault/model';
import type { GeneratedDraft } from '../../fill/protocol';
import { EntryForm } from './entry-form';
import { AccountMark, Icon } from '../action-row';
import { SiteMethodControl } from '../site-method';
import type { LibraryTag, MethodLibrary } from '../../messages';
import { methodRefreshKey } from '../../methods/protocol';
import { SiteTagForm } from './site-tag-form';
import { BulkDelete, type SelectableRecord } from './bulk-delete';

const entryOrder = new Intl.Collator('zh-CN');
const pageSize = 40;
const tabs = [
  { kind: 'login', label: '密码', icon: 'lock', add: '添加登录', empty: '还没有登录记录。', hint: '点「添加登录」保存第一个账号。' },
  { kind: 'note', label: '安全笔记', icon: 'note', add: '新建笔记', empty: '还没有安全笔记。', hint: '点「新建笔记」保存内容。' },
  { kind: 'method', label: '登录标签', icon: 'globe', add: '添加标签', empty: '还没有登录标签。', hint: '点「添加标签」记录网站的登录方式。' },
  { kind: 'favorite', label: '收藏', icon: 'star', add: '', empty: '还没有收藏。', hint: '点击条目右侧的星标，即可添加收藏。' },
] as const;
type Kind = typeof tabs[number]['kind'];
type Editor = { kind: EntrySummary['kind']; original?: Entry; generated?: GeneratedDraft }
  | { kind: 'method'; library: MethodLibrary; original?: LibraryTag };

function savedWebsite(entry: Extract<EntrySummary, { kind: 'login' }>): string | undefined {
  for (const address of entry.urls) {
    try {
      const url = new URL(address);
      if (['http:', 'https:'].includes(url.protocol) && !url.username && !url.password) return url.href;
    } catch {
      // An imported URI can be stored without being an HTTP navigation target.
    }
  }
}

export function Entries({ active, managerVaultId }: { active: boolean; managerVaultId?: string }) {
  const manager = !!managerVaultId;
  const [items, setItems] = useState<EntrySummary[]>();
  const [uses, setUses] = useState<Record<string, number>>({});
  const [methods, setMethods] = useState<MethodLibrary | null>(null);
  const [kind, setKind] = useState<Kind>('login');
  const visibleTabs = methods ? tabs : tabs.filter(tab => tab.kind !== 'method');
  const tabIndex = visibleTabs.findIndex(tab => tab.kind === kind);
  const currentTab = visibleTabs[tabIndex]!;
  const [site, setSite] = useState<string | null>(null);
  const [siteExpanded, setSiteExpanded] = useState(true);
  const [suggestions, setSuggestions] = useState(false);
  const [siteBusy, setSiteBusy] = useState(false);
  const [generated, setGenerated] = useState<GeneratedDraft>();
  const [query, setQuery] = useState('');
  const searching = Boolean(query.trim());
  const [limit, setLimit] = useState(pageSize);
  const [selected, setSelected] = useState(-1);
  const [selection, setSelection] = useState(() => new Map<string, SelectableRecord>());
  const [editor, setEditor] = useState<Editor>();
  const [copyMenu, setCopyMenu] = useState<string>();
  const [favoritePending, setFavoritePending] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const list = useRef<HTMLUListElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const scroll = useRef(0);
  const mounted = useRef(true);
  const openRequest = useRef(0);
  const listRequest = useRef(0);

  function loadList() {
    const sequence = ++listRequest.current;
    return request('list').then(({ items, uses, methods }) => {
      if (sequence === listRequest.current) { setItems(items); setUses(uses); setMethods(methods); }
    }, (failure: unknown) => { if (sequence === listRequest.current) setError(errorMessage(failure)); });
  }

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    if (!active) return;
    let current = true;
    function reload() {
      if (!manager) {
        void request('site').then(value => { if (current) setSite(value); }, () => undefined);
        void request('site-settings').then(value => { if (current) setSuggestions(value); }, () => undefined);
        void request('generated-draft').then(value => { if (current) setGenerated(value ?? undefined); }, () => undefined);
      }
      loadList();
    }
    const methodsChanged = (changes: Record<string, unknown>, area: string) => { if (area === 'session' && methodRefreshKey in changes) loadList(); };
    reload();
    search.current?.focus({ preventScroll: true });
    window.addEventListener('focus', reload);
    browser.storage.onChanged.addListener(methodsChanged);
    return () => { current = false; listRequest.current++; window.removeEventListener('focus', reload); browser.storage.onChanged.removeListener(methodsChanged); };
  }, [active, manager]);

  useEffect(() => {
    if (!editor) {
      search.current?.focus({ preventScroll: true });
      if (list.current) list.current.scrollTop = scroll.current;
    }
  }, [editor]);

  const ordered = useMemo(() => {
    const tags = methods?.tags.map(row => ({ ...row, kind: 'method' as const, title: new URL(row.origin).host })) ?? [];
    return [...(items ?? []), ...tags].sort((a, b) => {
      const aHere = Boolean(site && a.kind === 'login' && a.origins.includes(site));
      const bHere = Boolean(site && b.kind === 'login' && b.origins.includes(site));
      return Number(bHere) - Number(aHere) || (aHere && bHere ? (uses[b.id] ?? 0) - (uses[a.id] ?? 0) : 0) || entryOrder.compare(a.title, b.title);
    });
  }, [items, methods, site, uses]);

  const shown = useMemo(() => {
    const term = query.trim().toLocaleLowerCase();
    return ordered.filter((item) => {
      if (!term) return kind === 'favorite' ? item.favorite === true : item.kind === kind;
      const indexed = item.kind === 'login' ? [item.title, item.username, ...item.urls]
        : item.kind === 'method' ? [item.origin, item.tag.method, item.tag.remark] : [item.title];
      return indexed.some((value) => value.toLocaleLowerCase().includes(term));
    });
  }, [ordered, kind, query]);

  const localMatches = useMemo(() => site && !searching
    ? ordered.filter((item): item is Extract<EntrySummary, { kind: 'login' }> => item.kind === 'login' && item.origins.includes(site))
    : [], [ordered, site, searching]);

  function resetList() {
    openRequest.current++;
    setLimit(pageSize);
    setSelected(-1);
    setCopyMenu(undefined);
    if (list.current) list.current.scrollTop = 0;
  }

  function chooseKind(next: Kind) {
    if (next === kind) return;
    setKind(next);
    setNotice('');
    resetList();
  }

  function selectRows(rows: SelectableRecord[], checked: boolean) {
    setSelection(previous => {
      const next = new Map(previous);
      for (const row of rows) {
        if (!checked) next.delete(row.id);
        else if (!next.has(row.id)) next.set(row.id, row);
      }
      return next;
    });
  }

  async function toggleFavorite(row: typeof ordered[number]) {
    setFavoritePending(true);
    setError('');
    try {
      await request('set-favorite', { id: row.id, revision: row.revision, favorite: !row.favorite });
      await loadList();
      setNotice(row.favorite ? '已取消收藏' : '已添加收藏');
    } catch (failure) { setError(errorMessage(failure)); }
    finally { setFavoritePending(false); }
  }

  async function deleteSelection() {
    if (!managerVaultId || !selection.size) return;
    setError('');
    setNotice('');
    try {
      const records = Array.from(selection.values(), ({ id, revision }) => ({ id, revision }));
      await request('remove-many', { vaultId: managerVaultId, records });
      if (!mounted.current) return;
      setItems(previous => previous?.filter(row => !selection.has(row.id)));
      setMethods(previous => previous && { ...previous, tags: previous.tags.filter(row => !selection.has(row.id)) });
      setNotice(`已删除 ${records.length} 项。`);
      resetList();
    } catch (failure) {
      if (!mounted.current) return;
      setError(errorMessage(failure));
      loadList();
    }
    setSelection(new Map());
    requestAnimationFrame(() => search.current?.focus({ preventScroll: true }));
  }

  function loadMore(container: HTMLElement, count: number) {
    if (limit < count && container.scrollHeight - container.scrollTop - container.clientHeight < 80) setLimit(Math.min(count, limit + pageSize));
  }

  function startEditing(value: Editor) {
    openRequest.current++;
    scroll.current = list.current?.scrollTop ?? 0;
    setError('');
    setNotice('');
    setCopyMenu(undefined);
    setEditor(value);
  }

  async function openEntry(id: string, draft?: GeneratedDraft) {
    const sequence = ++openRequest.current;
    try {
      const original = await request('read', { id });
      if (mounted.current && sequence === openRequest.current) startEditing({ kind: original.kind, original, generated: draft });
    } catch (failure) {
      setError(errorMessage(failure));
    }
  }

  function openRow(row: typeof ordered[number]) {
    if (row.kind !== 'method') void openEntry(row.id);
    else if (methods) startEditing({ kind: 'method', library: methods, original: row });
  }

  async function copy(row: Extract<EntrySummary, { kind: 'login' }>, field: 'username' | 'password') {
    setError('');
    setNotice('');
    try {
      let value = row.username;
      if (field === 'password') {
        const entry = await request('read', { id: row.id });
        if (entry.kind !== 'login') return;
        value = entry.secret;
      } else {
        await request('activity');
      }
      if (!mounted.current) return;
      await navigator.clipboard.writeText(value);
      setNotice(field === 'password' ? '已复制密码' : '已复制用户名');
      setCopyMenu(undefined);
    } catch (failure) {
      setError(errorMessage(failure));
    }
  }

  function saveEntry(entry: EntrySummary) {
    setItems((previous = []) => previous.some(({ id }) => id === entry.id)
      ? previous.map((row) => row.id === entry.id ? entry : row)
      : [...previous, entry]);
    if (!editor?.original) setQuery('');
    if (editor?.kind === 'login' && editor.generated) discardGenerated();
    setNotice('已保存');
    setEditor(undefined);
  }

  function discardGenerated() {
    setGenerated(undefined);
    void request('dismiss-generated-draft').catch(() => undefined);
  }

  async function toggleSuggestions() {
    if (!site || !httpsOrigin(site) || siteBusy) return;
    setSiteBusy(true);
    setError('');
    try {
      setSuggestions(await request('update-site', { origin: site, enabled: !suggestions }));
    } catch (failure) { setError(errorMessage(failure)); }
    finally { setSiteBusy(false); }
  }

  async function fillCurrent(id: string) {
    setError('');
    try { await request('fill-current', { id }); window.close(); }
    catch (failure) { setError(errorMessage(failure)); }
  }

  if (editor?.kind === 'method') return <SiteTagForm library={editor.library} original={editor.original} site={site}
    onBack={() => setEditor(undefined)} onSaved={message => { setNotice(message); setEditor(undefined); }} />;
  if (editor) return <EntryForm original={editor.original} generated={editor.generated} kind={editor.kind} site={editor.generated?.origin ?? site}
    onBack={() => setEditor(undefined)} onSave={saveEntry} onDelete={(id) => {
      setItems((previous) => previous?.filter((entry) => entry.id !== id));
      setNotice('已移入回收站');
      setEditor(undefined);
    }} />;

  const draftMatches = items?.filter((item): item is Extract<EntrySummary, { kind: 'login' }> =>
    item.kind === 'login' && !!generated && item.origins.includes(generated.origin)) ?? [];
  const typeTabs = !searching && <div class="type-tabs" style={{ '--tabs': visibleTabs.length, '--index': tabIndex }} role="group" aria-label="条目类型"
    onPointerDown={event => {
      if (event.isPrimary && event.button === 0) event.currentTarget.setPointerCapture(event.pointerId);
    }}
    onPointerUp={event => {
      const bar = event.currentTarget;
      if (!bar.hasPointerCapture(event.pointerId)) return;
      const rect = bar.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) return;
      const index = Math.min(visibleTabs.length - 1, Math.floor((event.clientX - rect.left) / rect.width * visibleTabs.length));
      const type = visibleTabs[index]!.kind;
      bar.querySelector<HTMLButtonElement>(`button[value="${type}"]`)?.focus({ preventScroll: true });
      chooseKind(type);
    }}>
    {visibleTabs.map(({ kind: type, label, icon }, index) => <button key={type} type="button" value={type} aria-pressed={type === kind} aria-controls="vault-entries"
      onClick={() => chooseKind(type)} onKeyDown={event => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault();
        const count = visibleTabs.length;
        const nextIndex = event.key === 'Home' ? 0 : event.key === 'End' ? count - 1 : (index + (event.key === 'ArrowLeft' ? -1 : 1) + count) % count;
        const next = visibleTabs[nextIndex]!.kind;
        event.currentTarget.parentElement?.querySelector<HTMLButtonElement>(`button[value="${next}"]`)?.focus();
        chooseKind(next);
      }}><Icon name={icon} />{label}</button>)}
  </div>;
  const itemCount = <span class="item-count" aria-live={searching ? 'polite' : 'off'}>{shown.length} 项</span>;
  return <div class="vault-list">
    {manager && <h1 id="manager-heading">密码库管理</h1>}
    <div class="search-field"><Icon name="search" />
      <input ref={search} type="search" aria-label="搜索整个密码库" placeholder="搜索整个密码库" aria-controls="vault-entries"
      value={query} onInput={(event) => {
        setQuery(event.currentTarget.value);
        resetList();
      }} onKeyDown={(event) => {
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          if (!shown.length) return;
          event.preventDefault();
          const offset = event.key === 'ArrowDown' ? 1 : -1;
          const next = selected < 0 ? (offset === 1 ? 0 : shown.length - 1) : (selected + offset + shown.length) % shown.length;
          setSelected(next);
          if (next >= limit) setLimit(Math.min(shown.length, next + pageSize));
          requestAnimationFrame(() => list.current?.children[next]?.scrollIntoView({ block: 'nearest' }));
        } else if (event.key === 'Enter' && shown[selected]) {
          event.preventDefault();
          openRow(shown[selected]);
        }
      }} />
      {query && <button type="button" aria-label="清除搜索" title="清除搜索" class="quiet clear-search"
        onClick={() => { setQuery(''); resetList(); search.current?.focus(); }}><Icon name="close" /></button>}
    </div>
    {error && <p class="error" role="alert">{error}</p>}
    {notice && <p class="success" role="status">{notice}</p>}
    {!searching && generated && <section class="draft-panel stack" aria-label="保存新密码">
      <h2>保存新密码</h2>
      <p class="muted small">{new URL(generated.origin).host}{generated.username ? ` · ${generated.username}` : ''}</p>
      <div class="cluster">
      <button type="button" class="primary" onClick={() => startEditing({ kind: 'login', generated })}>保存为新登录</button>
      {draftMatches.map((item) =>
        <button key={item.id} type="button" class="button" onClick={() => void openEntry(item.id, generated)}>更新 {item.title} · {item.username}</button>)}
      <button type="button" class="quiet" onClick={() => discardGenerated()}>暂不保存</button>
      </div>
    </section>}
    {!manager && !searching && items && <section class="suggest-box" aria-labelledby="suggest-heading">
      <div class="section-heading">
        <h2 class="suggest-title"><button type="button" class="quiet suggest-toggle" aria-expanded={siteExpanded}
          aria-controls="suggest-content" onClick={() => setSiteExpanded(open => !open)}>
          <span class="chevron" aria-hidden="true" /><span id="suggest-heading">当前网站</span>
          {site && <span class="suggest-host" title={site}>{new URL(site).host}</span>}
        </button></h2>
        {site && httpsOrigin(site) && <button type="button" class="quiet site-permission" disabled={siteBusy} aria-pressed={suggestions}
          title={suggestions ? '关闭本站自动填充和字段候选' : '开启本站自动填充和字段候选'} aria-label="本站网页填充"
          onClick={() => void toggleSuggestions()}><span>网页填充</span><span class="switch-track" aria-hidden="true" /></button>}
      </div>
      <div id="suggest-content" class="suggest-content" hidden={!siteExpanded}>
        {localMatches.length ? <div class="suggest-items" onScroll={e => loadMore(e.currentTarget, localMatches.length)}>
          {localMatches.slice(0, limit).map(item => <button type="button" class="suggest-account" key={item.id}
            aria-label={`填充 ${item.title} ${item.username}`} title={[item.title, item.username].filter(Boolean).join(' · ')} onClick={() => void fillCurrent(item.id)}>
            <AccountMark value={item.username || item.title} /><span class="account-text"><strong>{item.username || item.title}</strong>{item.username && item.title !== item.username && <small>{item.title}</small>}</span>
            <span class="fill-label">填充<Icon name="fill" /></span>
          </button>)}
        </div> : <p class="small muted">{!site || !httpsOrigin(site) ? '打开 HTTPS 登录页即可查看本站账号。'
          : '还没有允许在此网站填充的登录。'}</p>}
        {site && httpsOrigin(site) && <SiteMethodControl key={site} origin={site} />}
      </div>
    </section>}
    {items ? <section class="all-items" aria-labelledby={manager && !searching ? 'manager-heading' : 'all-heading'}>
      <div class="section-heading">
        {manager && !searching ? <div class="library-filters">{typeTabs}{itemCount}</div>
          : <div class="library-title"><h2 id="all-heading">{searching ? '搜索结果' : '密码库'}</h2>{itemCount}</div>}
        {!manager && !searching && <a class="quiet library-manage" href={browser.runtime.getURL('/options.html') + '#manage'}
          target="_blank" rel="noopener" title="打开管理页" aria-label="打开管理页"><Icon name="external" /></a>}
        {!searching && kind !== 'favorite' && <button type="button" class="quiet add-entry" onClick={() => {
          if (kind !== 'method') startEditing({ kind });
          else if (methods) startEditing({ kind, library: methods });
        }}>
          <Icon name="plus" />{currentTab.add}
        </button>}
      </div>
      {!manager && typeTabs}
      {manager && <BulkDelete rows={shown} selection={selection} searching={searching} onSelect={selectRows}
        onClear={() => setSelection(new Map())} onDelete={deleteSelection} />}
      <ul class="entries" id="vault-entries" ref={list} onScroll={e => loadMore(e.currentTarget, shown.length)}>
      {shown.slice(0, limit).map((entry, index) => <li key={entry.id} aria-setsize={shown.length} aria-posinset={index + 1}>
        <div class={`entry-row${index === selected ? ' current' : ''}`}>
          {manager && <label class="row-select"><input type="checkbox" checked={selection.has(entry.id)}
            aria-label={`选择 ${entry.title}${entry.kind === 'login' && entry.username ? ` · ${entry.username}` : ''}`}
            onChange={event => selectRows([entry], event.currentTarget.checked)} /></label>}
          <button type="button" class="entry-body" aria-current={index === selected ? 'true' : undefined} onClick={() => openRow(entry)}>
            {entry.kind === 'login' ? <AccountMark value={entry.title} /> : <span class="note-mark"><Icon name={entry.kind === 'method' ? 'globe' : 'note'} /></span>}
            <span class="account-text"><strong id={`entry-title-${entry.id}`}>{entry.title}</strong>
              {entry.kind === 'login' && <small>{entry.username || '未填写用户名'}</small>}
              {entry.kind === 'note' && searching && <small>安全笔记</small>}
              {entry.kind === 'method' && <small>{[entry.tag.method, entry.tag.remark].filter(Boolean).join(' · ')}</small>}
            </span>
          </button>
          <div class="row-actions">
            <button type="button" class="quiet favorite-action" aria-label={entry.favorite ? '取消收藏' : '收藏条目'}
              aria-pressed={!!entry.favorite} aria-describedby={`entry-title-${entry.id}`} title={entry.favorite ? '取消收藏' : '收藏'} disabled={favoritePending}
              onClick={() => void toggleFavorite(entry)}><Icon name="star" /></button>
            {entry.kind === 'login' && <>
            {searching && site && entry.origins.includes(site) && <button type="button" class="result-fill"
              aria-label={`填充 ${entry.title} ${entry.username}`} onClick={() => void fillCurrent(entry.id)}>填充</button>}
            <button type="button" class="quiet" aria-label="复制" title="复制" aria-expanded={copyMenu === entry.id} onClick={() => setCopyMenu(copyMenu === entry.id ? undefined : entry.id)}><Icon name="copy" /></button>
            <button type="button" class="quiet" aria-label="转至网站" title="转至网站" disabled={!savedWebsite(entry)} onClick={() => {
              const url = savedWebsite(entry);
              if (url) void browser.tabs.create({ url }).catch((failure: unknown) => setError(errorMessage(failure)));
            }}><Icon name="external" /></button>
            </>}
          </div>
        </div>
        {entry.kind === 'login' && copyMenu === entry.id && <div class="copy-menu">
          <button type="button" class="button" onClick={() => void copy(entry, 'password')}>复制密码</button>
          <button type="button" class="button" onClick={() => void copy(entry, 'username')}>复制用户名</button>
        </div>}
      </li>)}
      </ul>
      {shown.length === 0 && <div class="empty"><Icon name={searching ? 'search' : kind === 'login' ? 'vault' : currentTab.icon} />
        <p>{searching ? '没有找到匹配的条目。' : currentTab.empty}</p>
        <small>{searching ? '试试网站、用户名或条目名称。' : currentTab.hint}</small>
      </div>}
    </section> : !error && <p class="muted" role="status">正在读取条目…</p>}
  </div>;
}
