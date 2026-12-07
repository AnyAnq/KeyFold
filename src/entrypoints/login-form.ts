import { browser } from 'wxt/browser';
import { defineUnlistedScript } from 'wxt/utils/define-unlisted-script';
import { fieldRole, findLoginPlan, inSameOriginFrames, planFor, samePlan, scriptedSubmitForm, submissionOwner, submittedLoginPlan, type FieldPlan, type SubmitGesture } from '../fill/form';
import { chooserSizeMessage, pageChannel, type PageTarget } from '../fill/protocol';
import { closeSaveCard, showSaveCard } from '../fill/save-card';
import { installMethodWatcher } from '../methods/page';

interface LoginNavigateEvent extends Event {
  userInitiated: boolean;
  navigationType: string;
  destination: { url: string; sameDocument: boolean };
  downloadRequest: string | null;
  formData: FormData | null;
}

type Preparation = 'automatic' | 'inspection' | 'chooser';

export default defineUnlistedScript(() => {
  const marker = '__keyPocketFormInstalled';
  const isolated = globalThis as typeof globalThis & Record<string, unknown>;
  if (isolated[marker] || !inSameOriginFrames()) return;
  isolated[marker] = true;
  installMethodWatcher();

  let prepared: { plan: FieldPlan; target: PageTarget; href: string; expiresAt: number; mode: Preparation } | undefined;
  let chooser: HTMLIFrameElement | undefined;
  let chooserHeight = 100;
  let timeout: number | undefined;
  let suggestions = false;
  let suppressFocusTrigger = false;
  let generation = 0;
  let reminderRegion: HTMLElement | null = null;
  let grant: { vaultId: string; expiresAt: number | null } | undefined;
  let checking: Promise<void> | undefined;
  let reminderRequest = 0;
  let loginEnterHeld = false;
  let submittedRegion: WeakRef<HTMLElement> | undefined;
  let loginNavigationUntil = 0;
  let scriptedClick: { confirm: () => void; cancel: () => void; allowReload?: boolean } | undefined;
  let loginFilled = false;
  let autoTimer = 0;
  let autoDeadline = 0;
  const formAttributes = ['type', 'disabled', 'readonly', 'action', 'formaction', 'hidden', 'aria-hidden', 'inert', 'autocomplete', 'style', 'class'];
  const extensionOrigin = new URL(browser.runtime.getURL('/chooser.html')).origin;
  const viewUpdates = new MutationObserver(() => { if (prepared && !proposal(prepared.target.token)) close(); });
  const autoUpdates = new MutationObserver(() => {
    if (!autoTimer) autoTimer = window.setTimeout(tryAutomaticFill, 100);
  });

  function close() {
    viewUpdates.disconnect();
    generation++;
    chooser?.remove();
    chooser = undefined;
    prepared = undefined;
    window.clearTimeout(timeout);
  }

  function prepare(plan: FieldPlan, mode: Preparation): PageTarget {
    close();
    const target = { token: crypto.randomUUID(), use: plan.use, username: Boolean(plan.username), password: Boolean(plan.password), destinations: plan.destinations };
    prepared = { plan, target, href: location.href, expiresAt: Date.now() + 90_000, mode };
    viewUpdates.observe(document.documentElement, { attributes: true, childList: true, subtree: true, attributeFilter: formAttributes });
    timeout = window.setTimeout(close, 90_000);
    return target;
  }

  function proposal(token: unknown) {
    if (!prepared || token !== prepared.target.token || prepared.href !== location.href || prepared.expiresAt <= Date.now()
      || document.visibilityState !== 'visible' || !inSameOriginFrames()) return undefined;
    const current = prepared.mode === 'automatic' ? findLoginPlan(true) : planFor(prepared.plan.trigger, prepared.plan.use);
    return current && samePlan(current, prepared.plan) ? current : undefined;
  }

  function withoutFocusTrigger(action: () => void) {
    const previous = suppressFocusTrigger;
    suppressFocusTrigger = true;
    try { action(); } finally { suppressFocusTrigger = previous; }
  }

  function apply(message: { token: unknown; username?: unknown; password?: unknown }) {
    const automatic = prepared?.mode === 'automatic';
    const plan = proposal(message.token);
    if (!plan) { close(); return { applied: false }; }
    const values = new Map<HTMLInputElement, string>();
    if (plan.use === 'login' && plan.username && typeof message.username === 'string' && message.username) values.set(plan.username, message.username);
    if (plan.password && typeof message.password === 'string' && message.password) {
      values.set(plan.password, message.password);
      if (plan.confirmation) values.set(plan.confirmation, message.password);
    }
    if (!values.size) return { applied: false };
    const username = plan.use === 'generate' ? (plan.username?.value ?? '').slice(0, 1024) : undefined;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    if (!setter) return { applied: false };
    if (plan.use === 'login') {
      loginFilled = true;
      stopAutomaticFill();
    }
    close();
    withoutFocusTrigger(() => {
      for (const [field, value] of values) setter.call(field, value);
      for (const field of values.keys()) {
        field.dispatchEvent(new Event('input', { bubbles: true }));
        field.dispatchEvent(new Event('change', { bubbles: true }));
      }
      if (!automatic && plan.trigger.isConnected) plan.trigger.focus({ preventScroll: true });
    });
    return { applied: true, username };
  }

  function stopAutomaticFill() {
    autoUpdates.disconnect();
    window.clearTimeout(autoTimer);
    window.clearTimeout(autoDeadline);
    autoTimer = autoDeadline = 0;
  }

  function tryAutomaticFill() {
    autoTimer = 0;
    if (document.hidden || prepared || !suggestions) return;
    const plan = findLoginPlan(true);
    if (!plan) return;
    stopAutomaticFill();
    const target = prepare(plan, 'automatic');
    void browser.runtime.sendMessage({ channel: pageChannel, type: 'auto-fill', target }).catch(() => undefined).finally(() => {
      if (prepared?.target.token === target.token) close();
    });
  }

  function watchForAutomaticFill() {
    if (!suggestions || window !== window.top || document.hidden || autoDeadline || prepared || loginFilled) return;
    autoUpdates.observe(document.documentElement, { attributes: true, childList: true, subtree: true, attributeFilter: formAttributes });
    // shortcut: watch deferred forms for ten seconds after opening, extend if sites need longer initialization.
    autoDeadline = window.setTimeout(stopAutomaticFill, 10_000);
    tryAutomaticFill();
  }

  function start(enabled: boolean) {
    if (suggestions === enabled) return;
    suggestions = enabled;
    if (suggestions) {
      document.addEventListener('click', onClick, true);
      document.addEventListener('mousedown', onLoginMouseDown, true);
      document.addEventListener('keydown', onKey, true);
      document.addEventListener('keyup', onKeyUp, true);
      document.addEventListener('focusin', onLoginFocus, true);
      document.addEventListener('submit', onSubmit, true);
      checkReminder(document.querySelector('input[type="password"]'));
      watchForAutomaticFill();
    } else {
      loginEnterHeld = false;
      loginNavigationUntil = 0;
      document.removeEventListener('click', onClick, true);
      document.removeEventListener('mousedown', onLoginMouseDown, true);
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('keyup', onKeyUp, true);
      document.removeEventListener('focusin', onLoginFocus, true);
      document.removeEventListener('submit', onSubmit, true);
      stopAutomaticFill();
      forgetForm();
      close();
    }
  }

  function forgetForm() {
    scriptedClick?.cancel();
    reminderRequest++;
    reminderRegion = null;
    grant = undefined;
    checking = undefined;
  }

  function onLoginFocus(event: FocusEvent) {
    if (!event.isTrusted) return;
    checkReminder(event.target);
    if (!suppressFocusTrigger && navigator.userActivation.isActive) openLoginChooser(event.target);
  }

  function onLoginMouseDown(event: MouseEvent) {
    if (event.isTrusted && event.button === 0) openLoginChooser(event.target);
  }

  function openLoginChooser(target: EventTarget | null) {
    if (!(target instanceof HTMLInputElement)) return;
    const role = fieldRole(target);
    if (role === 'username' || role === 'password') void open(target);
  }

  function checkReminder(field: EventTarget | null) {
    if (!suggestions || !(field instanceof HTMLInputElement)) return;
    if (!['username', 'password'].includes(fieldRole(field))) return;
    const scope = submissionOwner(field);
    if (scope === reminderRegion && (!grant || grant.expiresAt === null || grant.expiresAt > Date.now())) return checking;
    forgetForm();
    reminderRegion = scope;
    const request = reminderRequest;
    checking = browser.runtime.sendMessage({ channel: pageChannel, type: 'reminder-allowed' }).then(response => {
      if (request !== reminderRequest) return;
      if (response?.ok && response.data?.vaultId) grant = response.data;
      else forgetForm();
    }).catch(() => { if (request === reminderRequest) forgetForm(); });
    return checking;
  }

  function onSubmit(event: SubmitEvent) {
    if (event.isTrusted && event.target instanceof HTMLFormElement) {
      scriptedClick?.cancel();
      offerLogin(event.target, 'submit');
    }
  }

  function onCustomSubmit(event: MouseEvent | KeyboardEvent) {
    if (event.target instanceof Element && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey) {
      const form = event instanceof MouseEvent && scriptedSubmitForm(event.target);
      if (form && event instanceof MouseEvent) offerLogin(form, 'submit', event);
      else offerLogin(event.target, event.type === 'keydown' ? 'enter' : 'click');
    }
  }

  function offerLogin(trigger: Element, gesture: SubmitGesture, click?: MouseEvent) {
    if (document.hidden || !navigator.userActivation.isActive || !inSameOriginFrames()) return;
    const plan = submittedLoginPlan(trigger, gesture);
    if (!plan?.username || !plan.password || plan.destinations.some(origin => origin !== location.origin)) return;
    if (gesture === 'enter') loginEnterHeld = true;
    const scope = submissionOwner(plan.password);
    if (reminderRegion === scope && grant && (grant.expiresAt === null || grant.expiresAt > Date.now())) {
      sendLogin(plan.username, plan.password, grant.vaultId, click, plan.waitForDismissal);
      return;
    }
    // A prefilled login may be submitted without either field receiving focus.
    void checkReminder(plan.username)?.then(() => {
      if (!grant || reminderRegion !== scope || (grant.expiresAt !== null && grant.expiresAt <= Date.now())
        || document.hidden || !navigator.userActivation.isActive || !inSameOriginFrames()) return;
      const current = submittedLoginPlan(trigger, gesture);
      if (current?.username && current.password && samePlan(plan, current)) {
        sendLogin(current.username, current.password, grant.vaultId, click, current.waitForDismissal);
      }
    });
  }

  function sendLogin(account: HTMLInputElement, secret: HTMLInputElement, vaultId: string, click?: MouseEvent, waitForDismissal = false) {
    const { value: username } = account;
    const { value: password } = secret;
    if (!username.trim() || username.length > 1024 || !password || password.length > 64_000) return;
    let region = secret.form ?? secret.parentElement;
    while (region && !region.contains(account)) region = region.parentElement;
    function send() {
      submittedRegion = region ? new WeakRef(region) : undefined;
      loginNavigationUntil = Date.now() + 90_000;
      void browser.runtime.sendMessage({ channel: pageChannel, type: 'submitted-login', target: { vaultId, username, password } })
        .catch(() => undefined);
    }
    if (!waitForDismissal && (!click || !secret.form)) { send(); return; }
    if (!region) return;
    // A scripted login may still be rejected while its credential fields remain visible.
    const container = region;
    const confirm = () => {
      if ((!waitForDismissal && !click?.defaultPrevented) || document.hidden) return;
      cancel();
      send();
    };
    const observer = new MutationObserver(() => {
      if (!container.isConnected || (!account.checkVisibility() && !secret.checkVisibility())) confirm();
    });
    const cancel = () => { observer.disconnect(); clearTimeout(expiry); scriptedClick = undefined; };
    const expiry = window.setTimeout(cancel, 90_000);
    scriptedClick?.cancel();
    scriptedClick = { confirm, cancel, allowReload: waitForDismissal };
    observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style', 'hidden'] });
  }

  function loginRejected() {
    const region = submittedRegion?.deref();
    if (!region?.isConnected) return false;
    const errors = region.querySelectorAll<HTMLElement>('[role="alert"], [aria-live], [class*="error" i], [id*="error" i], [data-test="error"]');
    return Array.from(errors).some(el => el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
      && /(?:密码|账号|帐号|账户|用户名).{0,18}(?:不正确|错误|不匹配)|(?:invalid|incorrect|wrong)\s+(?:username|password|credentials)|(?:password|credentials).{0,24}(?:incorrect|invalid|do(?:es)? not match)/i.test(el.innerText ?? ''));
  }

  const navigation = (window as Window & { navigation?: EventTarget }).navigation;
  navigation?.addEventListener('navigate', event => {
    if (!event.isTrusted || window !== window.top) return;
    const nav = event as LoginNavigateEvent;
    if (nav.destination.sameDocument) return;
    if (scriptedClick && (['push', 'replace'].includes(nav.navigationType) || nav.navigationType === 'reload' && scriptedClick.allowReload)
      && !nav.userInitiated && nav.downloadRequest == null
      && nav.destination.url.startsWith('https://')) scriptedClick.confirm();
    if (loginNavigationUntil <= Date.now()) return;
    loginNavigationUntil = 0;
    if (!['push', 'replace'].includes(nav.navigationType) || nav.downloadRequest != null
      || (nav.userInitiated && !nav.formData)) return;
    const destination = new URL(nav.destination.url);
    if (destination.protocol === 'https:') void browser.runtime.sendMessage({
      channel: pageChannel, type: 'login-navigation', target: destination.origin,
    }).catch(() => undefined);
  });

  function position(frame: HTMLIFrameElement, plan: FieldPlan, contentHeight: number) {
    const rect = plan.trigger.getBoundingClientRect();
    const viewport = window.visualViewport;
    const left = viewport?.offsetLeft ?? 0;
    const top = viewport?.offsetTop ?? 0;
    const right = left + (viewport?.width ?? innerWidth);
    const bottom = top + (viewport?.height ?? innerHeight);
    if (rect.bottom < top || rect.top > bottom || rect.right < left || rect.left > right) { close(); return; }
    const width = Math.max(1, Math.min(332, right - left - 16));
    const x = Math.max(left + 8, Math.min(rect.left, right - width - 8));
    let belowStart = rect.bottom + 5;
    let belowEnd = bottom - 8;
    let aboveStart = top + 8;
    let aboveEnd = rect.top - 5;
    if (plan.use === 'login') {
      const other = (plan.trigger === plan.password ? plan.username : plan.password)?.getBoundingClientRect();
      if (other && other.left < x + width && other.right > x) {
        if (other.top < Math.min(belowEnd, belowStart + contentHeight) && other.bottom > belowStart) {
          if (belowEnd - other.bottom > other.top - belowStart) belowStart = other.bottom + 5;
          else belowEnd = other.top - 5;
        }
        if (other.bottom > Math.max(aboveStart, aboveEnd - contentHeight) && other.top < aboveEnd) {
          if (other.top - aboveStart > aboveEnd - other.bottom) aboveEnd = other.top - 5;
          else aboveStart = other.bottom + 5;
        }
      }
    }
    const below = belowEnd - belowStart;
    const above = aboveEnd - aboveStart;
    const down = below >= contentHeight || below >= above;
    const height = Math.max(1, Math.min(contentHeight, down ? below : above));
    frame.style.width = width + 'px';
    frame.style.height = height + 'px';
    frame.style.left = x + 'px';
    frame.style.top = (down ? belowStart : Math.max(top + 8, aboveEnd - height)) + 'px';
  }

  function positionChooser() {
    if (chooser && prepared) position(chooser, prepared.plan, chooserHeight);
  }

  window.addEventListener('message', event => {
    if (!chooser || !prepared || event.source !== chooser.contentWindow || event.origin !== extensionOrigin
      || event.data?.type !== chooserSizeMessage || !Number.isFinite(event.data.height)) return;
    chooserHeight = Math.min(320, Math.max(52, Math.ceil(event.data.height)));
    positionChooser();
    if (!chooser) return;
    chooser.style.opacity = '1';
    chooser.style.pointerEvents = 'auto';
  });

  async function open(field: HTMLInputElement, keyboard = false) {
    if (!keyboard && prepared?.mode === 'chooser' && prepared.plan.trigger === field && proposal(prepared.target.token)) return;
    const role = fieldRole(field);
    if (role === 'other' || role === 'otp') { close(); return; }
    const plan = planFor(field, role === 'new' ? 'generate' : 'login');
    if (!plan) { close(); return; }
    const target = prepare(plan, 'chooser');
    const request = generation;
    try {
      const response = await browser.runtime.sendMessage({ channel: pageChannel, type: 'arm', target }) as { ok: boolean; data?: string } | undefined;
      if (!suggestions || request !== generation) return;
      if (!response?.ok || !response.data || !proposal(target.token)) { close(); return; }
      const iframe = document.createElement('iframe');
      iframe.src = `${browser.runtime.getURL('/chooser.html')}${keyboard ? '?keyboard=1' : ''}#${response.data}`;
      iframe.title = 'KeyPocket 本站选项';
      iframe.referrerPolicy = 'no-referrer';
      iframe.style.cssText = 'all:initial;position:fixed;z-index:2147483647;opacity:0;pointer-events:none;border:0;border-radius:12px;box-shadow:0 5px 18px #172c2133;color-scheme:light dark;';
      chooserHeight = 100;
      chooser = iframe;
      positionChooser();
      if (!chooser) return;
      document.documentElement.append(iframe);
      if (keyboard) iframe.focus({ preventScroll: true });
    } catch { if (request === generation) close(); }
  }

  function onClick(event: MouseEvent) {
    if (!event.isTrusted) return;
    scriptedClick?.cancel();
    loginNavigationUntil = 0;
    if (event.button === 0) onCustomSubmit(event);
    if (event.target instanceof HTMLInputElement) { checkReminder(event.target); void open(event.target); }
    else {
      close();
      if (event.button === 0) watchForAutomaticFill();
    }
  }

  function onKey(event: KeyboardEvent) {
    if (!event.isTrusted) return;
    scriptedClick?.cancel();
    if (!event.repeat) loginNavigationUntil = 0;
    if (event.key === 'Enter' && !event.repeat && !event.isComposing && event.target instanceof HTMLInputElement
      && event.target === document.activeElement && event.target.type === 'password') {
      onCustomSubmit(event);
    }
    if (event.key === 'Escape' || event.key === 'Tab') close();
    if (event.key === 'ArrowDown' && event.altKey && event.target instanceof HTMLInputElement
      && ['username', 'password', 'new'].includes(fieldRole(event.target))) {
      event.preventDefault();
      void open(event.target, true);
    }
  }

  function onKeyUp(event: KeyboardEvent) {
    if (!event.isTrusted) return;
    if (event.key === 'Tab' && event.target instanceof HTMLInputElement) void open(event.target);
    if (event.key === 'Enter' && loginEnterHeld) {
      loginEnterHeld = false;
      void browser.runtime.sendMessage({ channel: pageChannel, type: 'login-enter-released' }).catch(() => undefined);
    }
  }

  browser.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== browser.runtime.id || sender.tab || message?.channel !== pageChannel) return;
    if (message.type === 'show-save-card') {
      const allowed = window === window.top && !document.hidden && location.origin === message.origin && message.expiresAt > Date.now();
      if (allowed) showSaveCard(message.token, message.expiresAt);
      respond(allowed);
    }
    if (message.type === 'close-save-card') closeSaveCard(message.token);
    if (message.type === 'retry-auto-fill') { watchForAutomaticFill(); restoreSaveCard(); }
    if (message.type === 'login-feedback') respond(loginRejected() ? 'rejected' : loginEnterHeld ? 'enter-held' : 'ready');
    if (message.type === 'forget-reminder') forgetForm();
    if (message.type === 'settings' && (!message.origin || message.origin === location.origin)) start(message.enabled === true);
    if (message.type === 'inspect') {
      const plan = findLoginPlan();
      respond(plan && inSameOriginFrames() ? prepare(plan, 'inspection') : null);
    }
    if (message.type === 'check') respond(Boolean(proposal(message.token)));
    if (message.type === 'apply') respond(apply(message));
    if (message.type === 'close' && prepared && message.token === prepared.target.token) {
      const trigger = prepared.plan.trigger;
      const returnFocus = document.activeElement === chooser;
      close();
      if (message.focus && returnFocus && trigger.isConnected) withoutFocusTrigger(() => trigger.focus({ preventScroll: true }));
    }
  });
  window.addEventListener('pagehide', () => { loginNavigationUntil = 0; loginEnterHeld = false; stopAutomaticFill(); close(); closeSaveCard(); forgetForm(); });
  window.addEventListener('blur', () => { loginEnterHeld = false; forgetForm(); });
  window.addEventListener('focus', () => {
    checkReminder(document.activeElement);
    watchForAutomaticFill();
  });
  window.addEventListener('resize', positionChooser);
  window.addEventListener('scroll', positionChooser, true);
  window.visualViewport?.addEventListener('resize', positionChooser);
  window.visualViewport?.addEventListener('scroll', positionChooser);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { stopAutomaticFill(); close(); forgetForm(); }
    else { watchForAutomaticFill(); restoreSaveCard(); }
  });
  function restoreSaveCard() {
    if (window === window.top && !document.hidden) {
      void browser.runtime.sendMessage({ channel: pageChannel, type: 'restore-save-card' }).catch(() => undefined);
    }
  }
  window.addEventListener('pageshow', event => { if (event.persisted) restoreSaveCard(); });
  start(true);
  restoreSaveCard();
});
