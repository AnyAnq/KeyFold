import { browser } from 'wxt/browser';
import { defineBackground } from 'wxt/utils/define-background';
import { channel, type Reply } from '../messages';
import { object, VaultError } from '../vault/model';
import * as vault from '../vault/service';
import { configurePin, createPinVault, pinEnabled, setMasterPassword, unlockPin } from '../vault/pin';
import { sessionName } from '../vault/session';
import * as fill from '../fill/background';
import { chooserChannel, pageChannel, savePopupPort, submittedKey } from '../fill/protocol';
import * as cloud from '../sync/service';
import { readSyncChoices } from '../sync/merge';
import { childOpened, frameMethod, manualMethod, navigated, pageMethod, refreshMethods, supportsMethods, tabClosed } from '../methods/background';
import { methodChannel } from '../methods/protocol';
import { exportPasswords } from '../vault/export';

async function dispatch(type: unknown, data: unknown): Promise<unknown> {
  const fields = data === undefined ? {} : object(data);
  switch (type) {
    case 'status': return vault.status();
    case 'site-url': return vault.siteUrl();
    case 'site': return vault.site();
    case 'reset-vault': return vault.resetVault(fields.vaultId);
    case 'unlock': return vault.unlock(fields.password);
    case 'pin-enabled': return pinEnabled();
    case 'create-pin-vault': return createPinVault(fields.pin);
    case 'configure-pin': return configurePin(fields.current, fields.pin);
    case 'set-master-password': return setMasterPassword(fields.pin, fields.password);
    case 'unlock-pin': return unlockPin(fields.pin);
    case 'set-lock-policy': return vault.setLockPolicy(fields);
    case 'lock': return vault.lock();
    case 'activity': return vault.activity();
    case 'list': return vault.list(await supportsMethods());
    case 'read': return vault.read(fields.id);
    case 'save': return vault.save(fields.entry, fields.id, fields.expectedRevision);
    case 'remove': return vault.removeRecords([{ id: fields.id, revision: fields.expectedRevision }]);
    case 'remove-many': return vault.removeRecords(fields.records, { vaultId: fields.vaultId, includeTags: await supportsMethods() });
    case 'set-favorite': return vault.setFavorite(fields.id, fields.revision, fields.favorite);
    case 'trash-list': return vault.trashList();
    case 'trash-update': return vault.updateTrash(fields);
    case 'backup': return vault.backup(fields.password);
    case 'restore-preview': return vault.previewRestore(fields.text, fields.password);
    case 'restore': return vault.restore(fields.text, fields.password, fields.expected);
    case 'change-master-password': return cloud.changePassword(fields.current, fields.next);
    case 'import-preview': return vault.importPreview(fields.text);
    case 'import-entries': return vault.importEntries(fields.text, fields.revision, fields.approvals);
    case 'site-settings': return fill.siteSettings();
    case 'update-site': return fill.updateSite(fields.origin, fields.enabled);
    case 'export-passwords': return exportPasswords(fields.format);
    case 'fill-current': return fill.fillCurrent(fields.id);
    case 'auto-fill-enabled': return fill.autoFillEnabled();
    case 'set-auto-fill': return fill.setAutoFill(fields.enabled);
    case 'chooser-mode': return fill.chooserMode();
    case 'set-chooser-mode': return fill.setChooserMode(fields.mode);
    case 'save-reminders': return fill.saveReminders();
    case 'set-save-reminders': return fill.setSaveReminders(fields.enabled);
    case 'method-state':
    case 'method-write': return manualMethod(type, fields);
    case 'generated-draft': return fill.generatedDraft();
    case 'dismiss-generated-draft': return fill.dismissGeneratedDraft();
    case 'blocked-reminder-sites': return fill.reminderBlocks();
    case 'unblock-reminder-site': return fill.reminderBlocks(fields.origin);
    case 'webdav-connect': return cloud.webDavConnect(fields.config);
    case 'webdav-list': return cloud.webDavList(fields.config);
    case 'webdav-upload': return cloud.webDavUpload(fields.password);
    case 'webdav-download': return cloud.webDavDownload(fields.name, fields.config);
    case 'webdav-restore-preview': return cloud.webDavRestorePreview(fields.text, fields.password, fields.config);
    case 'webdav-restore': return cloud.webDavRestore(fields.text, fields.password, fields.config, fields.expected);
    case 'cloud-status': return cloud.cloudStatus();
    case 'cloud-preview': return cloud.cloudPreview(fields.config, fields.password);
    case 'cloud-confirm': return cloud.cloudConfirm(fields.config, fields.password, fields.token, readSyncChoices(fields.choices));
    case 'cloud-sync': return cloud.cloudSync(fields.token, false, readSyncChoices(fields.choices));
    case 'cloud-disconnect': return cloud.cloudDisconnect();
    default: throw new VaultError('不支持的操作。');
  }
}

async function prepareStorage() {
  try {
    await browser.storage.session.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
    await browser.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
  } catch {
    throw new VaultError('此浏览器无法将扩展存储限制在受信环境中，密码库无法打开。请使用支持扩展存储隔离的浏览器。');
  }
  await fill.migrateReminderSettings();
}

export default defineBackground(() => {
  const trusted = prepareStorage();
  const pages = new Set([browser.runtime.getURL('/popup.html'), browser.runtime.getURL('/options.html')]);
  const chooserPage = browser.runtime.getURL('/chooser.html');
  const savePage = browser.runtime.getURL('/save-login.html');
  const methodPage = browser.runtime.getURL('/site-method.html');
  let pending: Promise<unknown> = trusted.catch(() => undefined);

  function enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = pending.then(() => trusted).then(vault.resumeDeviceReset).then(operation);
    pending = result.catch(() => undefined);
    return result;
  }

  function scheduleReminder(tabId: number) {
    // Let the login navigation settle before presenting the captured origin.
    setTimeout(() => { void enqueue(() => fill.showSubmission(tabId)).catch(() => undefined); }, 450);
  }

  function popupToken(sender: Browser.runtime.MessageSender | undefined) {
    if (sender?.id !== browser.runtime.id || (sender.tab && sender.tab.id === undefined) || (sender.frameId ?? 0) !== 0 || !sender.url) return;
    const url = new URL(sender.url);
    if (url.origin + url.pathname === savePage && !url.search && url.hash) return url.hash.slice(1);
  }

  browser.runtime.onConnect.addListener(port => {
    const token = port.name === savePopupPort && !port.sender?.tab && popupToken(port.sender);
    if (token) port.onDisconnect.addListener(() => { void enqueue(() => fill.dismissSubmission(token, true)).catch(() => undefined); });
  });

  browser.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== browser.runtime.id || !sender.url) return;
    const url = new URL(sender.url);
    url.search = '';
    url.hash = '';
    let handle: () => Promise<unknown>;
    let syncAfterSave = false;
    if (message?.channel === channel && pages.has(url.href) && (!sender.frameId || sender.frameId === 0)) {
      handle = async () => {
        const result = await dispatch(message.type, message.data);
        if (['remove-many', 'trash-update'].includes(message.type)) await refreshMethods().catch(() => undefined);
        if (message.type === 'webdav-restore') await refreshMethods(true).catch(() => undefined);
        if (['method-write', 'cloud-sync', 'cloud-confirm', 'restore', 'update-site', 'set-save-reminders'].includes(message.type)) {
          await refreshMethods(message.type === 'set-save-reminders' || message.type === 'update-site' || message.type === 'method-write' && message.data?.enabled === false);
        }
        return result;
      };
      syncAfterSave = ['remove', 'remove-many', 'set-favorite', 'trash-update', 'method-write'].includes(message.type)
        || message.type === 'save' && message.data?.entry?.kind === 'login';
    } else if (message?.channel === methodChannel && sender.url === methodPage && sender.origin === url.origin && (sender.frameId ?? 0) > 0) {
      syncAfterSave = message.type === 'save';
      handle = async () => {
        const data = await frameMethod(message.type, message.token, message.value, sender);
        if (message.type === 'save') await refreshMethods();
        return data;
      };
    } else if (message?.channel === methodChannel && url.protocol === 'https:') {
      handle = () => pageMethod(message.type, message.value, sender);
    } else if (message?.channel === channel && url.href === savePage) {
      const inCard = (sender.frameId ?? 0) > 0 && sender.origin === url.origin && sender.url === savePage;
      const token = inCard ? message.data?.cardToken : popupToken(sender);
      syncAfterSave = message.type === 'save-submission';
      handle = async () => {
        if (typeof token !== 'string' || !token) throw new VaultError('这次保存提醒已结束。');
        return fill.submissionMessage(token, message.type, message.data, sender);
      };
    } else if (message?.channel === chooserChannel && url.href === chooserPage && sender.origin === url.origin && (sender.frameId ?? 0) > 0) {
      handle = () => fill.chooserMessage(message.type, message.token, message.id, sender, message.options);
    } else if (message?.channel === pageChannel && url.protocol === 'https:') {
      handle = async () => {
        const result = await fill.pageMessage(message.type, message.target, sender);
        if ((message.type === 'submitted-login' || message.type === 'login-enter-released') && result === true && sender.tab?.id !== undefined) {
          scheduleReminder(sender.tab.id);
        }
        return result;
      };
    } else return;

    const result = enqueue(handle);
    void result.then(
      (data) => respond({ ok: true, data } satisfies Reply<unknown>),
      (error: unknown) => respond({ ok: false, error: error instanceof VaultError ? error.message : '操作失败，请重试。' } satisfies Reply<never>),
    );
    if (syncAfterSave) {
      // Reserve the next slot before another request can switch the active vault.
      void enqueue(async () => {
        await result;
        const sync = await cloud.cloudSync(undefined, true);
        if (sync?.outcome === 'done' && sync.incoming) await refreshMethods();
      }).catch(() => undefined);
    }
    return true;
  });

  browser.alarms.onAlarm.addListener(({ name }) => {
    if (name === sessionName) void enqueue(vault.status).catch(() => undefined);
    if (name === submittedKey) void enqueue(() => fill.cleanSubmissions()).catch(() => undefined);
  });
  browser.tabs.onRemoved.addListener(tabId => { void enqueue(async () => { await fill.cleanSubmissions(tabId); await tabClosed(tabId); }).catch(() => undefined); });
  browser.webNavigation.onCreatedNavigationTarget.addListener(event => { void enqueue(() => childOpened(event)).catch(() => undefined); });
  browser.tabs.onActivated.addListener(({ tabId }) => {
    void browser.tabs.sendMessage(tabId, { channel: pageChannel, type: 'retry-auto-fill' }).catch(() => undefined);
  });
  browser.webNavigation.onCommitted.addListener(event => {
    if (event.frameId === 0 && event.documentLifecycle === 'active') {
      void enqueue(async () => { await navigated(event); await fill.submissionNavigation(event); }).catch(() => undefined);
    }
  });
  function changedRoute({ tabId, frameId }: { tabId: number; frameId: number }) {
    void browser.tabs.sendMessage(tabId, { channel: pageChannel, type: 'retry-auto-fill', navigation: true }, frameId ? { frameId } : undefined).catch(() => undefined);
  }
  browser.webNavigation.onHistoryStateUpdated.addListener(changedRoute);
  browser.webNavigation.onReferenceFragmentUpdated.addListener(changedRoute);
  browser.tabs.onUpdated.addListener((tabId, change) => {
    if (change.status === 'complete') scheduleReminder(tabId);
  });
  browser.storage.onChanged.addListener((changes, area) => {
    const session = changes[sessionName] as { oldValue?: { vaultId: string }; newValue?: { vaultId: string } } | undefined;
    if (area === 'session' && session && session.oldValue?.vaultId !== session.newValue?.vaultId) {
      void enqueue(() => refreshMethods(true)).catch(() => undefined);
      void browser.tabs.query({ active: true, lastFocusedWindow: true }).then(([tab]) => {
        if (tab?.id !== undefined) return browser.tabs.sendMessage(tab.id, { channel: pageChannel, type: 'retry-auto-fill' });
      }).catch(() => undefined);
    }
    const drafts = changes[submittedKey];
    if (area === 'session' && drafts?.oldValue) {
      const after = drafts.newValue as Record<string, { id: string }> | undefined;
      for (const [tab, old] of Object.entries(drafts.oldValue as Record<string, { id: string; notified?: boolean; cardDocumentId?: string }>)) {
        if (old.cardDocumentId && old.id !== after?.[tab]?.id) {
          void browser.tabs.sendMessage(Number(tab), { channel: pageChannel, type: 'close-save-card', token: old.id },
            { documentId: old.cardDocumentId }).catch(() => undefined);
          continue;
        }
        if (old.notified && old.id !== after?.[tab]?.id) void enqueue(() => fill.restoreToolbarPopup(Number(tab), old.id)).catch(() => undefined);
      }
    }
    if (area === 'session' && changes[sessionName]?.oldValue && !changes[sessionName]?.newValue) {
      void fill.forgetReminderForms().catch(() => undefined);
    }
  });
  browser.runtime.onInstalled.addListener(() => { void enqueue(fill.removeLegacyRegistration).catch(() => undefined); });
});
