import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { browser } from 'wxt/browser';
import { errorMessage, request } from '../client';
import { httpsOrigin, type Entry, type EntrySummary } from '../../vault/model';
import { matchesLoginUrl } from '../../fill/uri-match';
import type { GeneratedDraft } from '../../fill/protocol';
import { EntryForm } from './entry-form';
import { AccountMark, Icon } from '../action-row';
import type { LibraryTag, MethodLibrary } from '../../messages';
import { methodRefreshKey } from '../../methods/protocol';
import { SiteTagForm } from './site-tag-form';
import { BulkDelete, type SelectableRecord } from './bulk-delete';
import { EntryDetails, type LibraryRow } from './entry-details';

const entryOrder = new Intl.Collator('zh-CN');
const pageSize = 40;
const tabs = [
  { kind: 'login', label: '密码', icon: 'lock' },
  { kind: 'note', label: '安全笔记', icon: 'note' },
  { kind: 'method', label: '登录方式', icon: 'globe' },
  { kind: 'favorite', label: '收藏', icon: 'star' },
] as const;
export type EntryFilter = 'all' | typeof tabs[number]['kind'];
type Editor = { kind: EntrySummary['kind']; original?: Entry; generated?: GeneratedDraft }
  | { kind: 'method'; library: MethodLibrary; original?: LibraryTag };

export function Entries({ active, managerVaultId, newLoginUrls, onShowAll, surface = managerVaultId ? 'manager' : 'site', filter = 'all' }: {
  active: boolean; managerVaultId?: string; newLoginUrls?: string; surface?: 'site' | 'vault' | 'manager'; filter?: EntryFilter; onShowAll?: () => void;
}) {
  const manager = surface === 'manager';
  const sitePage = surface === 'site';
  const [items, setItems] = useState<EntrySummary[]>();
  const [uses, setUses] = useState<Record<string, number>>({});
  const [methods, setMethods] = useState<MethodLibrary | null>(null);
  const [category, setCategory] = useState<EntryFilter>('login');
  const kind = manager ? filter : category;
  const visibleTabs = methods ? tabs : tabs.filter(tab => tab.kind !== 'method');
  const [siteUrl, setSiteUrl] = useState<string | null>(null);
  const site = siteUrl ? new URL(siteUrl).origin : null;
  const [suggestions, setSuggestions] = useState(false);
  const [siteBusy, setSiteBusy] = useState(false);
  const [generated, setGenerated] = useState<GeneratedDraft>();
  const [query, setQuery] = useState('');
  const searching = Boolean(query.trim());
  const [limit, setLimit] = useState(pageSize);
  const [selected, setSelected] = useState(-1);
  const [selection, setSelection] = useState(() => new Map<string, SelectableRecord>());
  const [editor, setEditor] = useState<Editor | undefined>(newLoginUrls ? { kind: 'login' } : undefined);
  const [detailId, setDetailId] = useState<string>();
  const [creating, setCreating] = useState(false);
  const [favoritePending, setFavoritePending] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const list = useRef<HTMLUListElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const beforeSearch = useRef({ top: 0, limit: pageSize });
  const openedRow = useRef<HTMLButtonElement | null>(null);
  const editorReturn = useRef<string>();
  const savedSelection = useRef<string>();
  const mounted = useRef(true);
  const openRequest = useRef(0);
  const listRequest = useRef(0);

  function loadList() {
    const sequence = ++listRequest.current;
    return request('list').then(({ items, uses, methods }) => {
      if (mounted.current && sequence === listRequest.current) {
        setItems(items); setUses(uses); setMethods(methods);
        return methods;
      }
    }, (failure: unknown) => { if (sequence === listRequest.current) setError(errorMessage(failure)); });
  }

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    if (!active) {
      openRequest.current++;
      setEditor(undefined);
      setDetailId(undefined);
      setGenerated(undefined);
      setCreating(false);
      setNotice('');
      setError('');
      return;
    }
    let current = true;
    function reload() {
      if (!manager) {
        void request('site-url').then(value => { if (current) setSiteUrl(value); }, () => undefined);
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
    setDetailId(filter === 'all' ? savedSelection.current : undefined);
    savedSelection.current = undefined;
    setCreating(false);
    if (!newLoginUrls) setEditor(undefined);
    setSelected(-1);
    setQuery('');
    setLimit(pageSize);
    if (list.current) list.current.scrollTop = 0;
  }, [surface, filter]);

  const matched = useMemo(() => new Set((items ?? []).filter(item => siteUrl && item.kind === 'login' && matchesLoginUrl(item, siteUrl)).map(item => item.id)), [items, siteUrl]);
  const ordered = useMemo(() => {
    const tags = methods?.tags.map(row => ({ ...row, kind: 'method' as const, title: new URL(row.origin).host })) ?? [];
    return [...(items ?? []), ...tags].sort((a, b) => {
      const aHere = matched.has(a.id);
      const bHere = matched.has(b.id);
      return Number(bHere) - Number(aHere) || (aHere && bHere ? (uses[b.id] ?? 0) - (uses[a.id] ?? 0) : 0) || entryOrder.compare(a.title, b.title);
    });
  }, [items, methods, matched, uses]);

  const shown = useMemo(() => {
    const term = query.trim().toLocaleLowerCase();
    return ordered.filter((item) => {
      if (!term) return kind === 'favorite' ? item.favorite === true : kind === 'all' || item.kind === kind;
      const indexed = item.kind === 'login' ? [item.title, item.username, ...item.urls]
        : item.kind === 'method' ? [item.origin, item.tag.method, item.tag.remark] : [item.title];
      return indexed.some((value) => value.toLocaleLowerCase().includes(term));
    });
  }, [ordered, kind, query]);

  const localMatches = useMemo(() => site && !searching
    ? ordered.filter((item): item is Extract<EntrySummary, { kind: 'login' }> => item.kind === 'login' && matched.has(item.id))
    : [], [ordered, site, searching, matched]);

  const sharedSiteTitles = useMemo(() => {
    const users = new Map<string, string>();
    const shared = new Set<string>();
    for (const row of localMatches) {
      const title = row.title.trim().toLocaleLowerCase();
      if (users.has(title) && users.get(title) !== row.username) shared.add(title);
      users.set(title, row.username);
    }
    return shared;
  }, [localMatches]);

  function resetList() {
    openRequest.current++;
    setLimit(pageSize);
    setSelected(-1);
    if (list.current) list.current.scrollTop = 0;
  }

  function chooseKind(next: EntryFilter) {
    if (next === kind) return;
    setCategory(next);
    setDetailId(undefined);
    setCreating(false);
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
      if (row.favorite && kind === 'favorite' && !searching) returnToList();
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
    editorReturn.current = detailId;
    setError('');
    setNotice('');
    setCreating(false);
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

  function openRow(row: LibraryRow, trigger?: HTMLButtonElement) {
    openRequest.current++;
    openedRow.current = trigger || null;
    setNotice('');
    setError('');
    setCreating(false);
    setEditor(undefined);
    setDetailId(row.id);
  }

  function showSaved(kind: 'login' | 'note' | 'method', id?: string) {
    const created = !editor?.original;
    if (created) {
      setQuery('');
      if (!manager) setCategory(kind);
    }
    setEditor(undefined);
    const selected = manager && wide ? id : undefined;
    setDetailId(selected);
    if (created && manager && filter !== 'all' && filter !== kind && onShowAll) {
      savedSelection.current = selected;
      onShowAll();
    }
  }

  function saveEntry(entry: EntrySummary) {
    setItems((previous = []) => previous.some(({ id }) => id === entry.id)
      ? previous.map((row) => row.id === entry.id ? entry : row)
      : [...previous, entry]);
    if (editor?.kind === 'login' && editor.generated) discardGenerated();
    setNotice('已保存');
    showSaved(entry.kind, entry.id);
  }
  function removed(id: string) {
    setItems(previous => previous?.filter(entry => entry.id !== id));
    setNotice('已移入回收站');
    returnToList();
  }
  function discardGenerated() {
    setGenerated(undefined);
    void request('dismiss-generated-draft').catch(() => undefined);
  }
  async function toggleSuggestions() {
    if (!site || !httpsOrigin(site) || siteBusy) return;
    setSiteBusy(true);
    setError('');
    try { setSuggestions(await request('update-site', { origin:site, enabled:!suggestions })); }
    catch (failure) { setError(errorMessage(failure)); }
    finally { setSiteBusy(false); }
  }
  async function fillCurrent(id: string) {
    setError('');
    try { await request('fill-current', { id }); window.close(); }
    catch (failure) { setError(errorMessage(failure)); }
  }

  const [wide, setWide] = useState(() => window.matchMedia('(min-width: 801px)').matches);
  useEffect(() => {
    const media = window.matchMedia('(min-width: 801px)');
    const resize = () => setWide(media.matches);
    media.addEventListener('change', resize);
    return () => media.removeEventListener('change', resize);
  }, []);

  const siteHome = sitePage && !searching;
  const rows: LibraryRow[] = siteHome ? localMatches : shown;
  const detail = ordered.find(row => row.id === detailId) ?? (wide && manager ? rows[0] : undefined);
  const paneOpen = !!(editor || (detailId && detail));
  const tag = methods?.tags.find(row => row.origin === site);
  const heading = manager ? (tabs.find(tab => tab.kind === filter)?.label ?? '全部条目') : '密码库';
  const listId = 'vault-entries-' + surface;

  function rowText(entry: LibraryRow) {
    if (entry.kind === 'login') return siteHome && entry.username && sharedSiteTitles.has(entry.title.trim().toLocaleLowerCase())
      ? [entry.username, entry.title] : [entry.title, entry.username || '未填写用户名'];
    return [entry.title, entry.kind === 'note' ? '安全笔记' : [entry.tag.method, entry.tag.remark].filter(Boolean).join(' · ')];
  }

  function returnToList() {
    setCreating(false);
    setEditor(undefined);
    setDetailId(undefined);
    requestAnimationFrame(() => {
      const target = openedRow.current;
      (target?.isConnected ? target : search.current)?.focus({ preventScroll: true });
    });
  }
  function cancelEdit() {
    setEditor(undefined);
    setDetailId(editorReturn.current);
    if (!editorReturn.current) returnToList();
  }
  function changeQuery(value: string) {
    if (!searching && value.trim()) beforeSearch.current = { top: list.current?.scrollTop ?? 0, limit };
    setQuery(value);
    setDetailId(undefined);
    setEditor(undefined);
    setCreating(false);
    resetList();
    if (searching && !value.trim()) {
      setLimit(beforeSearch.current.limit);
      requestAnimationFrame(() => { if (list.current) list.current.scrollTop = beforeSearch.current.top; });
    }
  }
  function create(kind: 'login' | 'note' | 'method') {
    if (kind === 'method') { if (methods) startEditing({ kind, library: methods }); }
    else startEditing({ kind });
    editorReturn.current = undefined;
  }
  function openFromList(row: LibraryRow, trigger?: HTMLButtonElement) {
    openRow(row, trigger);
    if (!manager || !wide) requestAnimationFrame(() => document.querySelector<HTMLElement>('.records-layout.open-pane .detail-back')?.focus());
  }
  const searchField = <div class="search-field"><Icon name="search" />
    <input ref={search} type="search" aria-label="搜索整个密码库" placeholder="搜索整个密码库" aria-controls={listId}
      value={query} onInput={event => changeQuery(event.currentTarget.value)} onKeyDown={event => {
        if (event.key === 'Escape' && query) { event.preventDefault(); changeQuery(''); return; }
        if (event.key === 'Enter' && rows[selected]) { event.preventDefault(); openFromList(rows[selected]); return; }
        if (!rows.length || !['ArrowDown', 'ArrowUp'].includes(event.key)) return;
        event.preventDefault();
        const offset = event.key === 'ArrowDown' ? 1 : -1;
        const next = selected < 0 ? (offset === 1 ? 0 : rows.length - 1) : (selected + offset + rows.length) % rows.length;
        setSelected(next);
        if (next >= limit) setLimit(Math.min(rows.length, next + pageSize));
        requestAnimationFrame(() => list.current?.children[next]?.scrollIntoView({ block: 'nearest' }));
      }} />
      {query && <button type="button" aria-label="清除搜索" title="清除搜索" class="quiet clear-search"
        onClick={() => { changeQuery(''); search.current?.focus(); }}><Icon name="close" /></button>}
    </div>;

  const draftMatches = generated ? (items ?? []).filter((item): item is Extract<EntrySummary, { kind: 'login' }> =>
    item.kind === 'login' && item.origins.includes(generated.origin)) : [];
  const formSite = editor?.kind === 'login' && editor.generated ? editor.generated.origin : newLoginUrls ?? site;
  const panel = editor?.kind === 'method' ? <SiteTagForm key={editor.original?.id ?? 'new-method'} library={editor.library}
    original={editor.original} site={site} onBack={cancelEdit} onSaved={async (message, origin) => {
      const sequence = openRequest.current;
      const library = await loadList();
      if (!mounted.current || sequence !== openRequest.current) return;
      setNotice(message);
      if (origin) showSaved('method', library?.tags.find(item => item.origin === origin)?.id);
      else returnToList();
    }} /> : editor ? <EntryForm key={editor.original?.id ?? editor.kind} original={editor.original} generated={editor.generated}
      kind={editor.kind} site={formSite} onBack={cancelEdit} onSave={saveEntry} onDelete={removed} /> : detail && active ? <EntryDetails key={detail.id + detail.revision} row={detail} onDelete={removed} onBack={returnToList} favoritePending={favoritePending}
        onFavorite={() => void toggleFavorite(detail)} onEdit={original => {
          if (detail.kind === 'method') { if (methods) startEditing({ kind:'method', library:methods, original:detail }); }
          else if (original) startEditing({ kind:original.kind, original });
        }} /> : null;

  return <div class={'records-layout ' + (manager ? 'records-manager' : 'records-popup') + (paneOpen ? ' open-pane' : '')}>
    <section class="vault-list records-column" aria-label={sitePage ? '本站' : '密码库条目'}>
      {!sitePage && <header class="section-heading library-heading"><h1>{heading}</h1>
        <button type="button" class="button add-entry" aria-expanded={creating} onClick={() => setCreating(!creating)}><Icon name="plus" />新建</button>
        {!manager && <a class="quiet library-manage" href={browser.runtime.getURL('/options.html') + '#manage'} target="_blank"
          rel="noopener" title="打开完整密码库" aria-label="打开完整密码库"><Icon name="external" /></a>}
      </header>}
      {creating && <div class="record-new-actions" role="group" aria-label="选择新建类型">
        <button type="button" class="button" onClick={() => create('login')}>添加登录</button>
        <button type="button" class="button" onClick={() => create('note')}>新建笔记</button>
        {methods && <button type="button" class="button" onClick={() => create('method')}>记录登录方式</button>}
      </div>}
      {searchField}
      {error && <p class="error" role="alert">{error}</p>}
      {notice && <p class="success" role="status">{notice}</p>}
      {!searching && sitePage && generated && <section class="draft-panel stack" aria-label="保存新密码">
        <h2>保存新密码</h2>
        <p class="muted small">{new URL(generated.origin).host}{generated.username ? ' · ' + generated.username : ''}</p>
        <div class="cluster"><button type="button" class="primary" onClick={() => startEditing({ kind:'login', generated })}>保存为新登录</button>
          {draftMatches.map(item => <button key={item.id} type="button" class="button" onClick={() => void openEntry(item.id, generated)}>更新 {item.title} · {item.username}</button>)}
          <button type="button" class="quiet" onClick={discardGenerated}>暂不保存</button></div>
      </section>}
      {siteHome && <header class="current-site"><span class="site-mark"><Icon name="globe" /></span>
        <div class="site-name"><small>当前网站</small><h2>{site ? new URL(site).host : '浏览器页面'}</h2></div>
        {site && httpsOrigin(site) && <button type="button" class="quiet site-permission" disabled={siteBusy} aria-pressed={suggestions}
          aria-label="本站网页填充" onClick={() => void toggleSuggestions()}><span class="switch-track" aria-hidden="true" />网页填充</button>}
      </header>}
      {siteHome && tag && <button type="button" class="method-reminder" onClick={event => openFromList(
        { ...tag, kind:'method', title:new URL(tag.origin).host }, event.currentTarget)}><Icon name="globe" /><span>上次使用 <strong>{tag.tag.method}</strong>{tag.tag.remark && ' · ' + tag.tag.remark}</span><Icon name="external" /></button>}
      {!sitePage && !manager && !searching && <div class="type-tabs" role="group" aria-label="条目类型" onPointerDown={event => {
        if (event.isPrimary && event.button === 0) event.currentTarget.setPointerCapture(event.pointerId);
      }} onPointerUp={event => {
        if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
        const bounds = event.currentTarget.getBoundingClientRect();
        const index = Math.floor((event.clientX - bounds.left) / bounds.width * visibleTabs.length);
        if (event.clientY >= bounds.top && event.clientY <= bounds.bottom && visibleTabs[index]) {
          event.currentTarget.querySelector<HTMLButtonElement>('button[value="' + visibleTabs[index].kind + '"]')?.focus();
          chooseKind(visibleTabs[index].kind);
        }
      }}>
        {visibleTabs.map((tab,index) => <button key={tab.kind} type="button" value={tab.kind} aria-pressed={kind === tab.kind} onClick={() => chooseKind(tab.kind)}
          onKeyDown={event => {
            if (!['Home','End','ArrowLeft','ArrowRight'].includes(event.key)) return;
            event.preventDefault();
            const length = visibleTabs.length;
            const offset = event.key === 'ArrowLeft' ? -1 : 1;
            const next = event.key === 'Home' ? 0 : event.key === 'End' ? length-1 : (index + offset + length) % length;
            const destination = visibleTabs[next]!.kind;
            event.currentTarget.parentElement?.querySelector<HTMLButtonElement>('button[value="' + destination + '"]')?.focus();
            chooseKind(destination);
          }}>{tab.label}</button>)}
      </div>}
      {!items && !error && <p class="muted" role="status">正在读取条目…</p>}
      {items && <>
        <div class="section-heading record-count"><h2>{searching ? '搜索结果' : siteHome ? '可填充账号' : '条目'}</h2><span class="item-count">{rows.length} 项</span></div>
        {manager && <BulkDelete rows={rows} selection={selection} searching={searching} onSelect={selectRows}
          onClear={() => setSelection(new Map())} onDelete={deleteSelection} />}
        <ul class="entries" id={listId} ref={list} onScroll={event => loadMore(event.currentTarget, rows.length)}>
          {rows.slice(0,limit).map((entry,index) => {
            const [primary, secondary] = rowText(entry);
            return <li key={entry.id} aria-setsize={rows.length} aria-posinset={index + 1}>
            <div class={'entry-row' + ((manager && detail?.id === entry.id) || selected === index ? ' current' : '')}>
              {manager && <label class="row-select"><input type="checkbox" checked={selection.has(entry.id)}
                aria-label={'选择 ' + entry.title + (entry.kind === 'login' && entry.username ? ' · ' + entry.username : '')}
                onChange={event => selectRows([entry],event.currentTarget.checked)} /></label>}
              <button type="button" class="entry-body" onClick={event => openFromList(entry,event.currentTarget)}>
                {entry.kind === 'login' ? <AccountMark value={entry.title} /> : <span class="note-mark"><Icon name={entry.kind === 'method' ? 'globe' : 'note'} /></span>}
                <span class="account-text"><strong>{primary}</strong><small>{secondary}</small></span>
              </button>
              {!manager && (siteHome || searching) && matched.has(entry.id) && entry.kind === 'login' &&
                <button type="button" class="result-fill" aria-label={'填充 ' + entry.title + ' ' + entry.username}
                  onClick={() => void fillCurrent(entry.id)}>填充<Icon name="fill" /></button>}
            </div>
          </li>; })}
        </ul>
        {!rows.length && <div class="empty">
          <p>{searching ? '没有找到匹配的条目。' : siteHome ? site && httpsOrigin(site) ? '本站没有可填充的账号。' : '此页面无法填充。'
            : kind === 'method' ? '还没有登录方式。' : kind === 'favorite' ? '还没有收藏。' : '还没有条目。'}</p>
          {searching && <small>试试网站、用户名或条目名称。</small>}
        </div>}
        {siteHome && site && httpsOrigin(site) && <div class="site-shortcuts">
          {!localMatches.length && <button class="button" type="button" onClick={() => create('login')}><Icon name="plus" />添加本站账号</button>}
          {!tag && methods && <button class="quiet" type="button" onClick={() => create('method')}>记录登录方式</button>}
        </div>}
      </>}
    </section>
    {(manager || panel) && <section class="record-inspector" aria-label="选中条目">
      {panel || <p class="muted">选择条目以查看详情。</p>}
    </section>}
  </div>;
}
