import { browser } from 'wxt/browser';
import { openEntry, openVaultData, sealVaultData } from '../vault/crypto';
import { loadSnapshot } from '../vault/db';
import { httpsOrigin, id, object, string, VaultError, type EntrySummary, type Sealed } from '../vault/model';
import { assertLive, isSessionLive, touchSession } from '../vault/session';
import { openVault, save, status, tryOpenVault } from '../vault/service';
import { disabledSitesKey, fillStepKey, fillUsageKey, generatedKey, generatePassword, hostPattern, pageChannel, reminderBlocksPrefix, submittedKey, type Choices, type ChooserMode, type FillPreferences, type GeneratedDraft, type PageTarget, type SubmissionDraft } from './protocol';
import { matchesLoginUrl } from './uri-match';

type Sender = Browser.runtime.MessageSender;
type Login = Extract<EntrySummary, { kind: 'login' }>;
interface TargetContext { tabId: number; documentId: string; origin: string }
type FrameLocation = { documentId: string; url: string };
interface FillContext extends TargetContext { chain: FrameLocation[]; crossOrigin: boolean }
interface Intent extends FillContext { target: PageTarget; expiresAt: number }
interface Step { id: string; origin: string; until: number }

const script = '/login-form.js';
const registrationId = 'keypocket-field-chooser';
const intentsKey = 'keypocket-fill-intents';
const autoFillSetting = 'keypocket-auto-fill';
const chooserModeSetting = 'keypocket-chooser-mode';
const reminderSetting = 'keypocket-save-reminders';

interface Submission {
  id: string;
  vaultId: string;
  origin: string;
  displayOrigin?: string;
  documentId?: string;
  nextOrigin?: string;
  expiresAt: number;
  sealed: Sealed;
  notified?: boolean;
  cardDocumentId?: string;
}

async function currentTab() {
  const [tab] = await browser.tabs.query({ active: true, lastFocusedWindow: true });
  const url = tab?.url;
  const origin = url && httpsOrigin(url);
  return origin && url && tab?.id !== undefined ? { tabId: tab.id, origin, url } : undefined;
}

async function frameContext(active: NonNullable<Awaited<ReturnType<typeof currentTab>>>, documentId: string, frames?: Browser.webNavigation.GetAllFrameResultDetails[]): Promise<FillContext | undefined> {
  const rows = frames ?? await browser.webNavigation.getAllFrames({ tabId: active.tabId }).catch(() => null);
  if (!rows) return undefined;
  const documents = new Map(rows.map(frame => [frame.documentId, frame]));
  let frame = documents.get(documentId);
  const origin = frame && httpsOrigin(frame.url);
  if (!origin) return undefined;
  const chain: FrameLocation[] = [];
  while (frame && frame.documentLifecycle === 'active' && !frame.errorOccurred && httpsOrigin(frame.url) && chain.length < rows.length) {
    chain.push({ documentId: frame.documentId, url: frame.url });
    if (frame.frameId === 0) {
      if (frame.url !== active.url) return undefined;
      return { tabId: active.tabId, documentId, origin, chain, crossOrigin: chain.some(row => httpsOrigin(row.url) !== origin) };
    }
    frame = frame.parentDocumentId ? documents.get(frame.parentDocumentId) : undefined;
  }
}

async function isCurrent({ tabId, origin, chain }: { tabId: number; origin: string; chain?: FrameLocation[] }) {
  const active = await currentTab();
  if (tabId !== active?.tabId) return false;
  if (!chain) return origin === active.origin;
  const current = await frameContext(active, chain[0]!.documentId);
  return current?.chain.length === chain.length && current.chain.every((row, index) => row.documentId === chain[index]!.documentId && row.url === chain[index]!.url);
}

function fromPage(sender: Sender, allowCross: boolean): TargetContext | undefined {
  const origin = sender.url && httpsOrigin(sender.url);
  const tabOrigin = httpsOrigin(sender.tab?.url ?? '');
  if (!origin || !tabOrigin || origin !== sender.origin || sender.tab?.id === undefined || !sender.documentId
    || sender.documentLifecycle && sender.documentLifecycle !== 'active') return undefined;
  if (origin !== tabOrigin && (!allowCross || !sender.frameId)) return undefined;
  return { origin, tabId: sender.tab.id, documentId: sender.documentId };
}

function pageTarget(value: unknown): PageTarget {
  const fields = object(value);
  if (fields.use !== 'login' && fields.use !== 'generate') throw new VaultError('字段类型已变化。');
  if (typeof fields.username !== 'boolean' || typeof fields.password !== 'boolean' || !(fields.username || fields.password)) throw new VaultError('页面字段不可用。');
  if (!Array.isArray(fields.destinations) || !fields.destinations.length || fields.destinations.length > 16
    || !fields.destinations.every((origin) => typeof origin === 'string' && httpsOrigin(origin) === origin)) throw new VaultError('表单提交地址无法验证。');
  return { token: id(fields.token), use: fields.use, username: fields.username, password: fields.password, destinations: fields.destinations };
}

async function disabledOrigins(): Promise<string[]> {
  const values = (await browser.storage.local.get(disabledSitesKey))[disabledSitesKey];
  return Array.isArray(values) ? values.filter((origin): origin is string => typeof origin === 'string' && httpsOrigin(origin) === origin) : [];
}

export async function enabled(origin: string): Promise<boolean> {
  return !(await disabledOrigins()).includes(origin) && await browser.permissions.contains({ origins: [hostPattern(origin)] });
}

export async function autoFillEnabled(): Promise<boolean> {
  return (await browser.storage.local.get(autoFillSetting))[autoFillSetting] !== false;
}

export async function setAutoFill(value: unknown): Promise<boolean> {
  if (typeof value !== 'boolean') throw new VaultError('自动填充设置无效。');
  await browser.storage.local.set({ [autoFillSetting]: value });
  await refreshFillPages();
  return value;
}

async function refreshFillPages() {
  for (const tab of await browser.tabs.query({ url: 'https://*/*' })) {
    if (tab.id !== undefined) void browser.tabs.sendMessage(tab.id, { channel: pageChannel, type: 'settings' }).catch(() => undefined);
  }
}

export async function chooserMode(): Promise<ChooserMode> {
  const mode = (await browser.storage.local.get(chooserModeSetting))[chooserModeSetting];
  return mode === 'button' || mode === 'off' ? mode : 'focus';
}

export async function setChooserMode(mode: unknown): Promise<ChooserMode> {
  if (mode !== 'focus' && mode !== 'button' && mode !== 'off') throw new VaultError('网页候选设置无效。');
  await browser.storage.local.set({ [chooserModeSetting]: mode });
  await refreshFillPages();
  return mode;
}

export async function removeLegacyRegistration(): Promise<void> {
  const [registered] = await browser.scripting.getRegisteredContentScripts({ ids: [registrationId] });
  if (registered) await browser.scripting.unregisterContentScripts({ ids: [registrationId] });
  await browser.storage.local.remove('keypocket-field-sites');
}

async function inject(tabId: number) {
  try {
    return await browser.scripting.executeScript({ target: { tabId, allFrames: true }, files: [script] });
  } catch {
    try {
      return await browser.scripting.executeScript({ target: { tabId }, files: [script] });
    } catch { throw new VaultError('无法访问当前页面。请从该网站的工具栏打开 KeyFold。'); }
  }
}

export async function siteSettings(): Promise<boolean> {
  const active = await currentTab();
  return active ? enabled(active.origin) : false;
}

export async function updateSite(value: unknown, activeValue: unknown): Promise<boolean> {
  const active = await currentTab();
  if (!active || value !== active.origin || typeof activeValue !== 'boolean') throw new VaultError('当前网站已变化，请重新打开弹窗。');
  if (activeValue && !await browser.permissions.contains({ origins: [hostPattern(active.origin)] })) throw new VaultError('尚未授予当前网站访问权限。');
  const previous = await disabledOrigins();
  const next = previous.filter((origin) => origin !== active.origin);
  if (!activeValue) next.push(active.origin);
  await browser.storage.local.set({ [disabledSitesKey]: next });
  if (activeValue) await inject(active.tabId);
  await refreshFillPages();
  return activeValue;
}

async function readIntents(): Promise<Record<string, Intent>> {
  const values = (await browser.storage.session.get(intentsKey))[intentsKey] ?? {};
  return Object.fromEntries(Object.entries(values as Record<string, Intent>).filter(([, intent]) => intent.chain?.length && intent.expiresAt > Date.now()));
}

function sendPage<T>(target: TargetContext, type: string, data: object = {}): Promise<T | undefined> {
  return browser.tabs.sendMessage(target.tabId, { channel: pageChannel, type, ...data }, { documentId: target.documentId }).catch(() => undefined);
}

export async function pageMessage(type: unknown, target: unknown, sender: Sender) {
  const context = fromPage(sender, type === 'auto-fill' || type === 'arm' || type === 'preferences');
  if (!context) return false;
  if (type === 'preferences') {
    const tabOrigin = httpsOrigin(sender.tab?.url ?? '')!;
    const [allowed, automatic, chooser] = await Promise.all([
      enabled(context.origin), autoFillEnabled(), chooserMode(),
    ]);
    return { enabled: allowed && (tabOrigin === context.origin || await enabled(tabOrigin)), automatic, chooser } satisfies FillPreferences;
  }
  if (type === 'restore-save-card' && sender.frameId === 0) {
    await showSubmission(context.tabId, context.documentId);
    return;
  }
  if (type === 'reminder-allowed') {
    if (!await isCurrent(context) || !await enabled(context.origin)) return false;
    const vault = await tryOpenVault();
    return vault && await remindersEnabled(vault.vaultId) && !(await blockedSites(vault.vaultId)).includes(context.origin)
      ? { vaultId: vault.vaultId, expiresAt: vault.session.expiresAt } : false;
  }
  if (type === 'submitted-login') return offerSubmission(context, target);
  if (type === 'login-navigation') {
    if (sender.frameId !== 0 || typeof target !== 'string' || httpsOrigin(target) !== target) return false;
    const pending = await submissions();
    const item = pending[context.tabId];
    if (!item || item.documentId !== context.documentId || item.origin !== context.origin || item.expiresAt <= Date.now()) return false;
    item.nextOrigin = target;
    await writeSubmissions(pending);
    return true;
  }
  if (type === 'login-enter-released') return true;
  if (type !== 'arm' && type !== 'auto-fill') return false;
  const fields = pageTarget(target);
  const active = await currentTab();
  if (active?.tabId !== context.tabId) return false;
  const frame = await frameContext(active, context.documentId);
  if (!frame || frame.chain[0]?.url !== sender.url || frame.origin !== context.origin || !await frameEnabled(frame)) return false;
  if (frame.crossOrigin && (fields.use !== 'login' || !fields.username || !fields.password
    || fields.destinations.some(origin => origin !== frame.origin))) return false;
  if (type === 'auto-fill') {
    if (!await autoFillEnabled() || fields.use !== 'login' || fields.destinations.some(origin => origin !== frame.origin)) return false;
    return apply({ ...frame, target: fields, expiresAt: Date.now() + 15_000 });
  }
  if (await chooserMode() === 'off') return false;
  const intents = await readIntents();
  for (const [key, intent] of Object.entries(intents)) {
    if (intent.tabId === context.tabId) delete intents[key];
  }
  const token = crypto.randomUUID();
  await browser.storage.session.set({ [intentsKey]: { ...intents, [token]: { ...frame, target: fields, expiresAt: Date.now() + 90_000 } } });
  return token;
}

async function frameEnabled(context: FillContext) {
  const origins = new Set(context.chain.map(row => new URL(row.url).origin));
  return (await Promise.all([...origins].map(enabled))).every(Boolean);
}

function canFill(item: EntrySummary, { origin, chain, target }: Intent): item is Login {
  return !item.trashedAt && item.kind === 'login' && chain.every(row => matchesLoginUrl(item, row.url))
    && target.destinations.every(destination => destination === origin || matchesLoginUrl(item, destination));
}

async function apply(intent: Intent, entryId?: string): Promise<null> {
  const automatic = entryId === undefined;
  const { token } = intent.target;
  if (intent.target.use !== 'login' || intent.expiresAt <= Date.now() || !await isCurrent(intent)
    || (!automatic && !await sendPage<boolean>(intent, 'check', { token }))) throw new VaultError('页面或字段已变化，请重新选择。');
  const vault = automatic ? await tryOpenVault() : await openVault();
  if (!vault) return null;
  const matches = vault.catalog.items.filter((item): item is Login => (automatic || item.id === entryId) && canFill(item, intent));
  const [entry] = matches;
  if (!entry || matches.length !== 1) {
    if (automatic) return null;
    if (intent.crossOrigin) throw new VaultError(`该记录未获准填充登录框 ${intent.origin}。请核对记录中的填充授权。`);
    throw new VaultError('该账号未获准用于当前网站或表单。');
  }
  const fields: { username?: string; password?: string } = {};
  if (intent.target.username) fields.username = entry.username;
  if (automatic && !await sendPage<boolean>(intent, 'check', { token, username: fields.username })) return null;
  if (intent.target.password) {
    const encrypted = vault.snapshot.entries.find(({ id }) => id === entry.id);
    if (!encrypted) throw new VaultError('条目密文无法读取。');
    fields.password = (await openEntry(vault.vaultId, vault.key, entry, encrypted.secret)).secret;
  }
  assertLive(vault.session);
  if (!await isCurrent(intent)) throw new VaultError('已经切换网站或标签页。');
  assertLive(vault.session);
  const result = await sendPage<{ applied: boolean }>(intent, 'apply', { token, ...fields });
  if (!result?.applied) throw new VaultError('未找到仍可填充的字段，请重新选择。');
  if (automatic) return null;
  if (isSessionLive(vault.session)) await touchSession(vault.session);
  const usage = (await browser.storage.local.get(fillUsageKey))[fillUsageKey] as Record<string, number> | undefined;
  await browser.storage.local.set({ [fillUsageKey]: { ...usage, [entry.id]: Date.now() } });
  const steps = await readSteps();
  if (intent.target.username && !intent.target.password) {
    steps[intent.tabId] = { id: entry.id, origin: intent.origin, until: Date.now() + 120_000 };
  } else delete steps[intent.tabId];
  await browser.storage.session.set({ [fillStepKey]: steps });
  return null;
}

async function readSteps(): Promise<Record<number, Step>> {
  const values = (await browser.storage.session.get(fillStepKey))[fillStepKey] as Record<number, Step> | undefined;
  return Object.fromEntries(Object.entries(values ?? {}).filter(([, value]) => value.until > Date.now()));
}

export async function fillCurrent(value: unknown): Promise<null> {
  const entryId = id(value);
  const active = await currentTab();
  if (!active) throw new VaultError('请在要填充的 HTTPS 网站上打开工具栏。');
  const injected = await inject(active.tabId);
  const frames = await browser.webNavigation.getAllFrames({ tabId: active.tabId }).catch(() => null);
  if (!frames) throw new VaultError('页面已变化，请重新打开工具栏。');
  const candidates: Intent[] = [];
  for (const { documentId } of injected) {
    if (!documentId) continue;
    const context = await frameContext(active, documentId, frames);
    if (!context) continue;
    const found = await sendPage<PageTarget>(context, 'inspect');
    if (!found) continue;
    const target = pageTarget(found);
    if (context.crossOrigin && (!target.username || !target.password || target.destinations.some(destination => destination !== context.origin))) continue;
    candidates.push({ ...context, target, expiresAt: Date.now() + 15_000 });
  }
  if (candidates.length === 1) return apply(candidates[0]!, entryId);
  if (candidates.length > 1) {
    const entry = (await openVault()).catalog.items.find(item => item.id === entryId);
    const allowed = entry && candidates.filter(intent => canFill(entry, intent));
    if (allowed && allowed.length === 1) return apply(allowed[0]!, entryId);
  }
  throw new VaultError('无法确定唯一的登录表单。请点选要填充的登录字段。');
}

async function choices(intent: Intent): Promise<Choices> {
  const [vault, usageStore, steps] = await Promise.all([tryOpenVault(), browser.storage.local.get(fillUsageKey), readSteps()]);
  if (!vault) return { state: 'locked', use: intent.target.use, origin: intent.origin, items: [] };
  const usage = usageStore[fillUsageKey] as Record<string, number> | undefined;
  const step = steps[intent.tabId];
  const preferred = intent.target.password && step?.origin === intent.origin ? step.id : undefined;
  const items = intent.target.use === 'login' ? vault.catalog.items.filter((item) => canFill(item, intent)) : [];
  items.sort((a, b) => Number(b.id === preferred) - Number(a.id === preferred) || (usage?.[b.id] ?? 0) - (usage?.[a.id] ?? 0));
  assertLive(vault.session);
  return { state: 'open', use: intent.target.use, origin: intent.origin, items: items.map(({ id, title, username }) => ({ id, title, username })) };
}

export async function chooserMessage(type: unknown, value: unknown, entry: unknown, sender: Sender, options?: unknown): Promise<Choices | null> {
  const token = id(value);
  const intents = await readIntents();
  const intent = intents[token];
  if (!intent || sender.tab?.id !== intent.tabId || sender.documentLifecycle !== 'active') {
    throw new VaultError('登录页面已变化，请在原字段重新打开。');
  }
  const [visible, allowed, valid] = await Promise.all([isCurrent(intent), frameEnabled(intent), type === 'close' || sendPage<boolean>(intent, 'check', { token: intent.target.token })]);
  if (!visible || !allowed || !valid) throw new VaultError('登录页面或字段已变化，请重新打开。');
  if (type === 'choices') return choices(intent);
  if (type === 'unlock') {
    await browser.action.openPopup();
    return null;
  }
  const settings = type === 'generate' && options !== undefined ? object(options) : undefined;
  if (settings && (typeof settings.length !== 'number' || typeof settings.symbols !== 'boolean')) throw new VaultError('密码生成设置无效。');
  const password = type === 'generate' ? generatePassword(settings?.length as number | undefined, settings?.symbols as boolean | undefined) : '';
  delete intents[token];
  await browser.storage.session.set({ [intentsKey]: intents });
  if (type === 'close') {
    await sendPage(intent, 'close', { token: intent.target.token, focus: true });
    return null;
  }
  if (type === 'apply') return apply(intent, id(entry));
  if (type === 'add' && intent.target.use === 'login') {
    await openVault();
    await sendPage(intent, 'close', { token: intent.target.token });
    const editor = new URL(browser.runtime.getURL('/options.html'));
    const origins = new Set(intent.chain.toReversed().map(row => new URL(row.url).origin));
    for (const origin of origins) editor.searchParams.append('newLogin', origin);
    editor.hash = 'manage';
    await browser.tabs.create({ url: editor.href });
    return null;
  }
  if (type !== 'generate' || intent.target.use !== 'generate' || intent.target.destinations.some((origin) => origin !== intent.origin)) throw new VaultError('无法为当前表单生成密码。');
  const vault = await openVault();
  if (!await isCurrent(intent)) throw new VaultError('已经切换网站或标签页。');
  assertLive(vault.session);
  const result = await sendPage<{ applied: boolean; username?: string }>(intent, 'apply', { token: intent.target.token, password });
  if (!result?.applied) throw new VaultError('新密码字段已变化。');
  await browser.storage.session.set({ [generatedKey]: { origin: intent.origin, tabId: intent.tabId, vaultId: vault.vaultId,
    username: result.username ?? '', password, expiresAt: Date.now() + 90_000 } });
  if (isSessionLive(vault.session)) await touchSession(vault.session);
  void browser.action.openPopup().catch(() => undefined);
  return null;
}

export async function generatedDraft(): Promise<GeneratedDraft | null> {
  const active = await currentTab();
  if (!active) return null;
  const stored = (await browser.storage.session.get(generatedKey))[generatedKey] as (GeneratedDraft & { expiresAt: number; tabId: number; vaultId: string }) | undefined;
  const vault = await status();
  if (!stored || stored.origin !== active.origin || stored.tabId !== active.tabId || stored.expiresAt <= Date.now()
    || vault.state !== 'open' || vault.vaultId !== stored.vaultId) return null;
  const { origin, username, password } = stored;
  return { origin, username, password };
}

export async function dismissGeneratedDraft(): Promise<null> {
  await browser.storage.session.remove(generatedKey);
  return null;
}

async function blockedSites(vaultId: string): Promise<string[]> {
  const key = reminderBlocksPrefix + vaultId;
  const values = (await browser.storage.local.get(key))[key];
  return Array.isArray(values) ? values.filter((value): value is string => typeof value === 'string' && httpsOrigin(value) === value) : [];
}

export async function reminderBlocks(unblock?: unknown): Promise<string[]> {
  const { vaultId } = await openVault();
  const origins = await blockedSites(vaultId);
  if (unblock === undefined) return origins;
  const next = origins.filter(origin => origin !== unblock);
  await browser.storage.local.set({ [reminderBlocksPrefix + vaultId]: next });
  return next;
}

export async function saveReminders() {
  const { vaultId } = await openVault();
  return remindersEnabled(vaultId);
}

export async function migrateReminderSettings() {
  const previous = (await browser.storage.local.get(reminderSetting))[reminderSetting];
  if (!Array.isArray(previous)) return;
  // The old setting listed only enabled vaults; preserve existing choices without disabling future vaults.
  const vaultId = (await loadSnapshot())?.state.header.id;
  const disabled = vaultId && !previous.includes(vaultId) ? [vaultId] : [];
  await browser.storage.local.set({ [reminderSetting]: { disabled } });
}

async function disabledReminderVaults(): Promise<string[]> {
  const settings = (await browser.storage.local.get(reminderSetting))[reminderSetting] as { disabled?: string[] } | undefined;
  return settings?.disabled ?? [];
}

async function remindersEnabled(vaultId: string) {
  return !(await disabledReminderVaults()).includes(vaultId);
}

export async function mayAskToSave(vaultId: string, origin: string) {
  return await remindersEnabled(vaultId) && !(await blockedSites(vaultId)).includes(origin);
}

export async function forgetReminderForms() {
  const tabs = await browser.tabs.query({ active: true, url: 'https://*/*' });
  await Promise.all(tabs.map(tab => tab.id === undefined ? undefined : browser.tabs.sendMessage(tab.id, {
    channel: pageChannel, type: 'forget-reminder',
  }).catch(() => undefined)));
}

export async function setSaveReminders(value: unknown) {
  if (typeof value !== 'boolean') throw new VaultError('保存提醒设置无效。');
  const { vaultId } = await openVault();
  const disabled = (await disabledReminderVaults()).filter(key => key !== vaultId);
  if (!value) disabled.push(vaultId);
  await browser.storage.local.set({ [reminderSetting]: { disabled } });
  if (!value) {
    await browser.storage.session.remove(submittedKey);
    await forgetReminderForms();
  }
  return value;
}

async function submissions(): Promise<Record<number, Submission>> {
  return (await browser.storage.session.get(submittedKey))[submittedKey] as Record<number, Submission> | undefined ?? {};
}

async function writeSubmissions(pending: Record<number, Submission>) {
  const remaining = Object.values(pending);
  if (remaining.length) {
    await browser.storage.session.set({ [submittedKey]: pending });
    await browser.alarms.create(submittedKey, { when: Math.min(...remaining.map(item => item.expiresAt)) });
  } else {
    await browser.storage.session.remove(submittedKey);
    await browser.alarms.clear(submittedKey);
  }
}

export async function cleanSubmissions(closedTabId?: number) {
  const pending = await submissions();
  const stale = Object.keys(pending).map(Number).filter(tab => tab === closedTabId || pending[tab]!.expiresAt <= Date.now());
  if (!stale.length) return;
  for (const tab of stale) delete pending[tab];
  await writeSubmissions(pending);
}

export async function submissionNavigation(event: Browser.webNavigation.WebNavigationTransitionCallbackDetails) {
  const { tabId, url, transitionType, transitionQualifiers } = event;
  const pending = await submissions();
  const item = pending[tabId];
  if (!item) return;
  const next = httpsOrigin(url);
  const fromPage = (transitionType === 'link' || transitionType === 'form_submit')
    && !transitionQualifiers.includes('forward_back') && !transitionQualifiers.includes('from_address_bar');
  const expected = item.nextOrigin && (next === item.nextOrigin || transitionQualifiers.includes('server_redirect'));
  const relay = item.displayOrigin && transitionQualifiers.includes('client_redirect');
  if (item.expiresAt > Date.now() && next && fromPage && (expected || relay)) {
    // Only the popup follows the redirect. Saving and filling always use the original login origin.
    item.displayOrigin = next;
    delete item.nextOrigin;
  } else if (item.expiresAt > Date.now() && next === (item.displayOrigin ?? item.origin)) {
    if (!item.nextOrigin) return;
    delete item.nextOrigin;
  } else {
    delete pending[tabId];
  }
  await writeSubmissions(pending);
}

async function loginFeedback(tabId: number, item: Submission) {
  if (!item.documentId) return;
  // A document in the back/forward cache cannot answer until the browser resumes it.
  const frame = await browser.webNavigation.getFrame({ tabId, documentId: item.documentId }).catch(() => null);
  if (frame?.documentLifecycle === 'active' && httpsOrigin(frame.url) === item.origin) {
    return sendPage<'rejected' | 'enter-held' | 'ready'>({ tabId, origin: item.origin, documentId: item.documentId }, 'login-feedback');
  }
}

export async function showSubmission(tabId: number, readyDocumentId?: string) {
  const pending = await submissions();
  const item = pending[tabId];
  if (!item || item.expiresAt <= Date.now()) return;
  const origin = item.displayOrigin ?? item.origin;
  if (!item.cardDocumentId && item.notified) return;
  const mobileCard = !!item.cardDocumentId || (await browser.runtime.getPlatformInfo()).os === 'android';
  // The next mobile document can show the first card even while its images are loading.
  if (readyDocumentId && (!mobileCard || (!item.cardDocumentId && readyDocumentId === item.documentId))) return;
  const feedback = item.cardDocumentId ? undefined : await loginFeedback(tabId, item);
  if (feedback === 'rejected') return dismissSubmission(item.id);
  if (feedback === 'enter-held') return;
  const tab = await browser.tabs.get(tabId).catch(() => undefined);
  if (!tab || tab.pendingUrl || (!readyDocumentId && !item.cardDocumentId && tab.status !== 'complete' && feedback !== 'ready')
    || !await isCurrent({ tabId, origin })) return;
  if (mobileCard) {
    const frame = await browser.webNavigation.getFrame({ tabId, frameId: 0 });
    if (!frame?.documentId || httpsOrigin(frame.url) !== origin) return;
    if (readyDocumentId && readyDocumentId !== frame.documentId) return;
    if (!await enabled(origin)) return;
    const shown = await sendPage<boolean>({ tabId, origin, documentId: frame.documentId }, 'show-save-card',
      { token: item.id, origin, expiresAt: item.expiresAt });
    if (!shown || item.cardDocumentId === frame.documentId) return;
    item.cardDocumentId = frame.documentId;
  } else {
    await browser.action.setPopup({ tabId, popup: savePopupUrl(item.id) });
  }
  item.notified = true;
  await writeSubmissions(pending);
  if (!item.cardDocumentId) {
    void browser.action.openPopup({ windowId: tab.windowId }).catch(() => undefined);
  }
}

const savePopupUrl = (token: string) => browser.runtime.getURL('/save-login.html') + '#' + token;

export async function restoreToolbarPopup(tabId: number, token: string) {
  if (await browser.action.getPopup({ tabId }) === savePopupUrl(token)) {
    await browser.action.setPopup({ tabId, popup: browser.runtime.getURL('/popup.html') });
  }
}

export async function dismissSubmission(token: string, fromToolbar = false) {
  const pending = await submissions();
  const tab = Object.keys(pending).map(Number).find(tab => pending[tab]?.id === token);
  if (tab === undefined || (fromToolbar && pending[tab]!.cardDocumentId)) return;
  delete pending[tab];
  await writeSubmissions(pending);
}

function matchingAccounts(items: EntrySummary[], origin: string, username: string) {
  return items.filter((item): item is Login => !item.trashedAt && item.kind === 'login' && item.username === username
    && item.urls.some(url => httpsOrigin(url) === origin));
}

export async function submissionMessage(token: string, type: unknown, raw: unknown, sender: Sender): Promise<SubmissionDraft | null> {
  const pending = await submissions();
  const source = Object.entries(pending).find(([, item]) => item.id === token && item.notified);
  if (!source) throw new VaultError('这次保存提醒已结束。');
  const [tabId, item] = source;
  if (item.cardDocumentId) {
    if (!(sender.frameId && sender.frameId > 0) || sender.tab && sender.tab.id !== Number(tabId)) throw new VaultError('这次保存提醒已结束。');
    if (!sender.tab) {
      const contexts = sender.documentId && await browser.runtime.getContexts?.({
        tabIds: [Number(tabId)], frameIds: [sender.frameId], documentIds: [sender.documentId],
      }).catch(() => []);
      if (!contexts?.length) throw new VaultError('这次保存提醒已结束。');
    }
    // The card token reaches only the extension frame in the selected top-level document.
    const top = await browser.webNavigation.getFrame({ tabId: Number(tabId), frameId: 0 }).catch(() => null);
    if (top?.documentId !== item.cardDocumentId) throw new VaultError('这次保存提醒已结束。');
  } else if (sender.tab || (sender.frameId ?? 0) !== 0) {
    throw new VaultError('这次保存提醒已结束。');
  }
  const { origin, vaultId } = item;
  if (type === 'save-submission' && await loginFeedback(Number(tabId), item) === 'rejected') {
    await dismissSubmission(item.id);
    throw new VaultError('网站已提示登录失败，请核对账号和密码后重试。');
  }
  const displayOrigin = item.displayOrigin ?? origin;
  if (item.expiresAt <= Date.now()) throw new VaultError('这条保存提醒已过期，请重新提交登录表单。');
  const tab = await browser.tabs.get(Number(tabId)).catch(() => undefined);
  if (!tab) throw new VaultError('原登录标签页已关闭。');
  const sourceUrl = tab.url || (await browser.webNavigation.getFrame({ tabId: Number(tabId), frameId: 0 }).catch(() => null))?.url;
  if (!sourceUrl || httpsOrigin(sourceUrl) !== displayOrigin || (tab.pendingUrl && httpsOrigin(tab.pendingUrl) !== displayOrigin)) {
    throw new VaultError('无法确认原登录标签页仍在同一网站，请重新提交登录表单。');
  }
  if (!await isCurrent({ tabId: Number(tabId), origin: displayOrigin })) throw new VaultError('请回到原登录标签页打开保存提醒。');
  if (item.cardDocumentId && type === 'dismiss-submission') {
    await dismissSubmission(token);
    return null;
  }
  const vault = await openVault();
  if (vault.vaultId !== vaultId) throw new VaultError('当前密码库已切换，请重新提交登录表单。');
  if (!await enabled(origin) || !await remindersEnabled(vaultId)) throw new VaultError('当前网站的访问权限或保存提醒已关闭。');
  const blocked = await blockedSites(vaultId);
  if (item.cardDocumentId && displayOrigin !== origin && !await enabled(displayOrigin)) throw new VaultError('当前页面的网站访问权限已关闭。');
  if (blocked.includes(origin)) throw new VaultError('已屏蔽此网站的保存提醒。');
  const fields = raw === undefined ? {} : object(raw);
  if (type === 'block-submission') {
    await browser.storage.local.set({ [reminderBlocksPrefix + vaultId]: [...blocked, origin] });
    for (const [key, draft] of Object.entries(pending)) {
      if (draft.vaultId === vaultId && draft.origin === origin) delete pending[Number(key)];
    }
  } else {
    const data = object(await openVaultData(vaultId, vault.key, 'submitted:' + item.id, item.sealed));
    const username = string(data.username, 1024);
    const matches = matchingAccounts(vault.catalog.items, origin, username);
    const entry = fields.entryId === undefined ? (type === 'submission-draft' && matches.length === 1 ? matches[0] : undefined)
      : matches.find(row => row.id === id(fields.entryId));
    if (fields.entryId !== undefined && !entry) throw new VaultError('原条目已变化，请重新登录。');
    if (type === 'submission-draft') {
      const record = entry && vault.snapshot.entries.find(row => row.id === entry.id);
      if (entry && !record) throw new VaultError('条目密文无法读取。');
      const body = entry && record && await openEntry(vaultId, vault.key, entry, record.secret);
      assertLive(vault.session);
      return { origin, username, password: string(data.password, 64_000), expiresAt: Math.min(item.expiresAt, vault.session.expiresAt ?? Infinity),
        note: body?.note ?? '', entryId: entry?.id, matches: matches.map(({ id, title, revision }) => ({ id, title, revision })) };
    }
    if (type !== 'save-submission') throw new VaultError('不支持的操作。');
    const account = string(fields.username, 1024);
    const secret = string(fields.password, 64_000);
    if (!account.trim() || !secret) throw new VaultError('请填写用户名和密码。');
    if (!entry && matches.length) throw new VaultError('请选择要更新的条目。');
    if ((!entry || account !== entry.username) && matchingAccounts(vault.catalog.items, origin, account).length) {
      throw new VaultError('该用户名已有记录，请在密码库中核对。');
    }
    const base = entry ?? { kind: 'login', title: new URL(origin).hostname.slice(0, 200), urls: [origin], origins: [origin] };
    await save({ ...base, username: account, secret, note: fields.note }, entry?.id, fields.revision);
    delete pending[Number(tabId)];
  }
  await writeSubmissions(pending);
  return null;
}

async function offerSubmission(context: TargetContext, raw: unknown) {
  const input = object(raw);
  const selected = id(input.vaultId);
  if (!await remindersEnabled(selected) || !await isCurrent(context) || !await enabled(context.origin)) return false;
  const username = string(input.username, 1024);
  const password = string(input.password, 64_000);
  if (!username.trim() || !password) return false;
  const vault = await tryOpenVault();
  if (!vault || vault.vaultId !== selected || (await blockedSites(selected)).includes(context.origin)) return false;
  const pending = await submissions();
  for (const item of matchingAccounts(vault.catalog.items, context.origin, username)) {
    const record = vault.snapshot.entries.find(entry => entry.id === item.id);
    if (record && (await openEntry(vault.vaultId, vault.key, item, record.secret)).secret === password) {
      if (pending[context.tabId]) { delete pending[context.tabId]; await writeSubmissions(pending); }
      return false;
    }
  }
  const token = crypto.randomUUID();
  const sealed = await sealVaultData(vault.vaultId, vault.key, 'submitted:' + token, { username, password });
  assertLive(vault.session);
  pending[context.tabId] = { id: token, vaultId: vault.vaultId, origin: context.origin, documentId: context.documentId, sealed, expiresAt: Date.now() + 90_000 };
  await writeSubmissions(pending);
  return true;
}
