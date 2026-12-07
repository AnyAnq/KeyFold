import { browser } from 'wxt/browser';
import { enabled, mayAskToSave } from '../fill/background';
import { httpsOrigin, methodOptions, object, VaultError } from '../vault/model';
import { openVault, site, tryOpenVault } from '../vault/service';
import { methodState, writeMethod } from '../vault/site-methods';
import { methodAttemptsKey, methodChannel, methodRefreshKey, type MethodCard, type MethodPageState } from './protocol';

type Sender = Browser.runtime.MessageSender;
interface Attempt {
  origin: string; document: string; method: string | null; until: number;
  child?: number; provider?: string; callback?: string; returned?: string; completedReturn?: boolean; asked?: boolean; signedBefore?: boolean; switched?: boolean;
}
interface Ticket {
  id: string; origin: string; display: string; document: string; revision: string | null;
  prompt: boolean; candidate: string | null; until: number; frameDocument?: string;
}
interface TabState { vaultId: string; attempt?: Attempt; card?: Ticket; dismissed?: string }
type Tabs = Record<string, TabState>;
const ttl = 10 * 60_000;

export async function supportsMethods() {
  const { os } = await browser.runtime.getPlatformInfo();
  return ['win', 'mac', 'linux', 'cros', 'openbsd', 'android'].includes(os);
}

async function tabs(): Promise<Tabs> {
  const saved = await browser.storage.session.get(methodAttemptsKey);
  return (saved[methodAttemptsKey] as Tabs | undefined) ?? {};
}
async function store(data: Tabs) { await browser.storage.session.set({ [methodAttemptsKey]: data }); }

export async function manualMethod(type: unknown, fields: Record<string, unknown>) {
  if (!await supportsMethods()) {
    if (type === 'method-state') return null;
    throw new VaultError('此平台暂不支持网站登录方式提醒。');
  }
  const origin = fields.origin;
  if (origin !== undefined || fields.scope === 'library') {
    if (typeof origin !== 'string' || httpsOrigin(origin) !== origin) throw new VaultError('请填写有效的 HTTPS 网站。');
    if (fields.scope !== 'library' && await site() !== origin) throw new VaultError('当前网站已变化，请重新打开「当前网站」。');
  }
  return type === 'method-write' ? writeMethod(fields, origin) : methodState(await openVault(), origin);
}

function provider(url: URL) {
  if (url.protocol !== 'https:') return;
  if (url.hostname === 'accounts.google.com') return 'Google 账号登录';
  if (url.hostname === 'github.com' && /^\/(?:login(?:\/|$)|sessions(?:\/|$)|session$)/.test(url.pathname)) return 'GitHub 登录';
  if (url.hostname === 'open.weixin.qq.com') return '微信授权';
  if (url.hostname === 'graph.qq.com') return 'QQ 授权';
}

function enterProvider(attempt: Attempt, url: URL) {
  const name = provider(url);
  if (!name || attempt.method && attempt.method !== name) return false;
  attempt.method = name;
  attempt.provider = url.origin;
  const callback = url.searchParams.get('redirect_uri');
  if (callback && httpsOrigin(callback)) { const target = new URL(callback); attempt.callback = target.origin + target.pathname; }
  return true;
}

export async function childOpened(event: Browser.webNavigation.WebNavigationSourceCallbackDetails) {
  if (!await supportsMethods()) return;
  const data = await tabs();
  const attempt = data[event.sourceTabId]?.attempt;
  if (!attempt || attempt.asked || attempt.until <= Date.now()) return;
  if (event.sourceFrameId !== 0) {
    const frame = await browser.webNavigation.getFrame({ tabId: event.sourceTabId, frameId: event.sourceFrameId });
    if (!frame || frame.parentDocumentId !== attempt.document || !provider(new URL(frame.url))) return;
  }
  const url = new URL(event.url);
  if (url.href !== 'about:blank' && !enterProvider(attempt, url) && url.origin !== attempt.origin) return;
  attempt.child = event.tabId;
  await store(data);
}

export async function navigated(event: Browser.webNavigation.WebNavigationTransitionCallbackDetails) {
  if (event.frameId !== 0 || !await supportsMethods()) return;
  const data = await tabs();
  const pair = Object.entries(data).find(([id, tab]) => tab.attempt?.child === event.tabId || Number(id) === event.tabId && tab.attempt);
  if (!pair) return;
  const [id, state] = pair;
  const attempt = state.attempt!;
  const url = new URL(event.url);
  if (attempt.until <= Date.now() || url.searchParams.has('error') || url.searchParams.has('error_description')) {
    delete state.attempt;
    delete state.card;
  } else if (attempt.asked) {
    const card = state.card;
    if (Number(id) !== event.tabId || !card?.prompt || card.document === event.documentId) return;
    const continues = (url.origin === card.display || url.origin === card.origin)
      && ['link', 'form_submit', 'reload'].includes(event.transitionType)
      && !event.transitionQualifiers.some(q => q === 'forward_back' || q === 'from_address_bar');
    if (continues) {
      // A callback can render before the site's final redirect. Bind its pending question to the new document.
      state.card = { ...card, display: url.origin, document: event.documentId, id: crypto.randomUUID(), frameDocument: undefined };
    } else {
      delete state.card;
      delete state.attempt;
    }
  } else if (enterProvider(attempt, url)) {
    await store(data);
    return;
  } else if (attempt.provider && !event.transitionQualifiers.includes('forward_back')
    && (url.origin === attempt.origin || url.origin + url.pathname === attempt.callback)) {
    attempt.returned = url.origin;
    attempt.completedReturn = url.searchParams.has('code') || (url.origin + url.pathname === attempt.callback
      && event.transitionQualifiers.some(q => q === 'server_redirect' || q === 'client_redirect'));
    if (Number(id) !== event.tabId) {
      void browser.tabs.sendMessage(Number(id), { channel: methodChannel, type: 'refresh' }, { frameId: 0 }).catch(() => undefined);
    }
  } else if (Number(id) === event.tabId && url.origin !== attempt.origin && url.origin !== attempt.provider) {
    delete state.attempt;
    delete state.card;
  } else return;
  await store(data);
}

export async function tabClosed(id: number) {
  const data = await tabs();
  let changed = false;
  if (data[id]) { delete data[id]; changed = true; }
  for (const state of Object.values(data)) {
    if (state.attempt?.child === id) { delete state.attempt.child; changed = true; }
  }
  if (changed) await store(data);
}

export async function pageMethod(type: string, raw: unknown, sender: Sender): Promise<MethodPageState> {
  const origin = httpsOrigin(sender.url ?? '');
  const tab = sender.tab?.id, document = sender.documentId;
  const quiet = { watch: false };
  if (!origin || sender.origin !== origin || sender.frameId !== 0 || tab === undefined || !document || !await supportsMethods()
    || sender.documentLifecycle && sender.documentLifecycle !== 'active' || !await enabled(origin)) return quiet;
  const vault = await tryOpenVault();
  if (!vault || !methodState(vault).enabled) return quiet;
  const data = await tabs();
  if (Object.values(data).some(state => state.attempt?.child === tab && state.attempt.until > Date.now())) return quiet;
  const previous = data[tab];
  const state = previous?.vaultId === vault.vaultId ? previous : { vaultId: vault.vaultId } as TabState;
  const before = JSON.stringify(state);
  const now = Date.now();
  if (state.attempt && state.attempt.until <= now) delete state.attempt;
  if (state.card && state.card.until <= now) delete state.card;
  if (state.card && state.card.document !== document) {
    if (state.card.prompt) return quiet;
    delete state.card;
  }
  const input = object(raw ?? {});
  const active = state.attempt;
  // The authorization provider is never the relying site for this attempt.
  if (active && origin === active.provider && origin !== active.origin) return quiet;
  const source = active && (origin === active.origin || origin === active.returned) ? active.origin : origin;
  const allowed = await enabled(source) && await mayAskToSave(vault.vaultId, source);
  if (type === 'cancel' || !allowed) {
    delete state.attempt;
    if (state.card?.prompt || type === 'cancel' && input.password === true) delete state.card;
  }
  if (type === 'begin' && allowed && typeof input.method === 'string' && methodOptions.includes(input.method)) {
    const switched = !!active && !active.asked && !!active.method && (active.switched || active.method !== input.method);
    state.attempt = { origin, document, method: input.method, signedBefore: input.signed === true, switched, until: now + ttl };
    delete state.card;
  }
  if (type === 'probe') {
    const attempt = state.attempt;
    const login = input.login === true;
    const signed = input.signed === true;
    const record = methodState(vault, source);
    if (state.card && (state.card.revision !== record.revision || !state.card.prompt && (!login || signed))) delete state.card;
    if (signed && state.dismissed === document) delete state.dismissed;
    if (allowed && attempt && !attempt.asked && input.awaitingAccount !== true && (origin === attempt.origin || origin === attempt.returned)
      && (signed && !attempt.signedBefore || attempt.completedReturn && (attempt.returned === origin || origin === attempt.origin))) {
      attempt.asked = true;
      attempt.until = now + ttl;
      const candidate = attempt.switched && !attempt.completedReturn ? null : attempt.method;
      if (candidate && candidate === record.tag?.method) {
        delete state.card;
        if (login && !signed) state.dismissed = document;
      } else {
        state.card = { id: crypto.randomUUID(), origin: source, display: origin, document, revision: record.revision,
          prompt: true, candidate, until: attempt.until };
      }
    } else if (login && !signed && origin === source) {
      if (allowed && (!attempt || attempt.asked && !state.card?.prompt && state.dismissed !== document)) {
        state.attempt = { origin, document, method: null, until: now + ttl };
      }
      if (allowed && state.attempt && (!state.attempt.method || state.attempt.method === '扫码登录') && typeof input.qr === 'string'
        && ['微信扫码', '支付宝扫码', '扫码登录'].includes(input.qr)) state.attempt.method = input.qr;
      if (record.tag && !state.card && state.dismissed !== document) {
        state.card = { id: crypto.randomUUID(), origin, display: origin, document, revision: record.revision,
          prompt: false, candidate: null, until: now + 30 * 60_000 };
      }
    }
  }
  if (before !== JSON.stringify(state)) { data[tab] = state; await store(data); }
  return { watch: true, ...(state.card && { token: state.card.id, expiresAt: state.card.until }) };
}

export async function frameMethod(type: string, token: unknown, raw: unknown, sender: Sender): Promise<MethodCard | null> {
  const expired = () => new VaultError('这条登录方式提醒已失效。');
  if (typeof token !== 'string' || !sender.documentId || !sender.frameId || sender.frameId < 1 || !await supportsMethods()) throw expired();
  const data = await tabs();
  const entry = Object.entries(data).find(([, state]) => state.card?.id === token);
  if (!entry) throw expired();
  const [id, state] = entry;
  const tabId = Number(id), card = state.card!;
  if (sender.tab ? sender.tab.id !== tabId : !(await browser.runtime.getContexts({
    tabIds: [tabId], frameIds: [sender.frameId], documentIds: [sender.documentId],
  })).length) throw expired();
  const top = await browser.webNavigation.getFrame({ tabId, frameId: 0 });
  // Chromium can omit an extension-owned child from webNavigation. The one-use handshake goes directly to its window.
  if (top?.documentId !== card.document || httpsOrigin(top.url) !== card.display
    || card.until <= Date.now() || !await enabled(card.origin) || !await enabled(card.display)) throw expired();
  const vault = await openVault();
  const saved = methodState(vault, card.origin);
  if (!saved.enabled || saved.vaultId !== state.vaultId || saved.revision !== card.revision
    || card.prompt && !await mayAskToSave(vault.vaultId, card.origin)) throw expired();
  if (type === 'read') {
    if (card.frameDocument !== sender.documentId) {
      if (card.frameDocument && (await browser.runtime.getContexts({ documentIds: [card.frameDocument] })).length) throw expired();
      card.frameDocument = sender.documentId;
      await store(data);
    }
    return { origin: card.origin, prompt: card.prompt, candidate: card.candidate, tag: saved.tag, upgrade: saved.upgrade };
  }
  if (card.frameDocument !== sender.documentId) throw expired();
  if (type === 'save' && card.prompt) {
    await writeMethod({ vaultId: state.vaultId, revision: card.revision, tag: object(raw) }, card.origin);
  } else if (type !== 'dismiss') throw expired();
  delete state.card;
  state.dismissed = card.document;
  await store(data);
  return null;
}

export async function refreshMethods(revoke = false) {
  if (!await supportsMethods()) return;
  if (revoke || !(await tryOpenVault().then(vault => vault && methodState(vault).enabled))) {
    await browser.storage.session.remove(methodAttemptsKey);
  }
  await browser.storage.session.set({ [methodRefreshKey]: crypto.randomUUID() });
  const pages = await browser.tabs.query({ url: 'https://*/*' });
  for (const page of pages) if (page.id !== undefined) {
    void browser.tabs.sendMessage(page.id, { channel: methodChannel, type: 'refresh', revoke }, { frameId: 0 }).catch(() => undefined);
  }
}
