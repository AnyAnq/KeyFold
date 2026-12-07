import { browser } from 'wxt/browser';
import { passwordCardClosed } from './protocol';

type CardKind = 'password' | 'method';
const cards: Partial<Record<CardKind, { token: string; frame: HTMLIFrameElement; remove: () => void }>> = {};

export function closeSaveCard(token?: string, kind: CardKind = 'password') {
  const card = cards[kind];
  if (card && (token === undefined || card.token === token)) card.remove();
}

export function showSaveCard(token: string, expiresAt: number, kind: CardKind = 'password') {
  if (kind === 'method' && cards.password) return;
  if (kind === 'password') closeSaveCard(undefined, 'method');
  const card = cards[kind];
  const modalSelector = CSS.supports('selector(:modal)') ? 'dialog:modal' : 'dialog[open]';
  const mount = kind === 'method' && document.querySelector(modalSelector) || document.documentElement;
  if (card?.token === token && card.frame.parentElement === mount) return;
  closeSaveCard(undefined, kind);
  const frame = document.createElement('iframe');
  frame.title = kind === 'method' ? 'KeyPocket 网站登录方式' : 'KeyPocket 保存登录';
  const url = new URL(browser.runtime.getURL(kind === 'method' ? '/site-method.html' : '/save-login.html'));
  frame.src = url.href;
  frame.referrerPolicy = 'no-referrer';
  frame.style.cssText = 'all:initial!important;display:block!important;position:fixed!important;z-index:2147483647!important;width:344px!important;height:0!important;margin:0 auto!important;border:0!important;border-radius:14px!important;box-shadow:0 3px 22px #13251b44!important;color-scheme:light dark!important;';
  const viewport = window.visualViewport;
  function position() {
    const left = viewport?.offsetLeft ?? 0;
    const top = viewport?.offsetTop ?? 0;
    const width = viewport?.width ?? innerWidth;
    const height = viewport?.height ?? innerHeight;
    frame.style.setProperty('left', kind === 'method' ? 'auto' : `calc(${left}px + max(8px, env(safe-area-inset-left)))`, 'important');
    frame.style.setProperty('right', `calc(${innerWidth - left - width}px + max(8px, env(safe-area-inset-right)))`, 'important');
    if (kind === 'method') frame.style.setProperty('bottom', `calc(${innerHeight - top - height}px + max(8px, env(safe-area-inset-bottom)))`, 'important');
    else frame.style.setProperty('top', `calc(${top}px + max(8px, env(safe-area-inset-top)))`, 'important');
    frame.style.setProperty('max-width', `calc(${width}px - max(8px, env(safe-area-inset-left)) - max(8px, env(safe-area-inset-right)))`, 'important');
    frame.style.setProperty('max-height', `calc(${height}px - max(8px, env(safe-area-inset-top)) - max(8px, env(safe-area-inset-bottom)))`, 'important');
  }
  const channel = new MessageChannel();
  const topLayer = typeof frame.showPopover === 'function';
  if (topLayer) frame.popover = 'manual';
  let modal: Element | null = null;
  function visibility() {
    if (!frame.isConnected) return;
    modal = document.querySelector(modalSelector);
    const visible = !document.hidden && (!modal || modal.contains(frame));
    frame.style.setProperty('display', visible ? 'block' : 'none', 'important');
    if (topLayer && frame.matches(':popover-open') !== visible) {
      if (visible) frame.showPopover();
      else frame.hidePopover();
    }
  }
  function onPagePopover(event: Event) {
    const other = event.target;
    if (!topLayer || other === frame || !(other instanceof HTMLElement) || !other.matches(':popover-open') || !frame.matches(':popover-open')) return;
    const a = frame.getBoundingClientRect();
    const b = other.getBoundingClientRect();
    if (a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom) {
      frame.hidePopover();
      frame.showPopover();
    }
  }
  // Modal dialogs make the rest of the page inert. Resume the same card when the dialog leaves.
  const dialogs = new MutationObserver(changes => {
    if (kind === 'method' && !frame.isConnected && expiresAt > Date.now()) {
      requestAnimationFrame(() => {
        if (cards[kind]?.frame === frame && !frame.isConnected) showSaveCard(token, expiresAt, kind);
      });
      return;
    }
    if (modal && !modal.isConnected || changes.some(change => change.target instanceof HTMLDialogElement || Array.from(change.addedNodes).some(n => n instanceof HTMLDialogElement))) {
      if (kind === 'method' && frame.parentElement !== (document.querySelector(modalSelector) ?? document.documentElement)) showSaveCard(token, expiresAt, kind);
      else visibility();
    }
  });
  dialogs.observe(kind === 'method' ? document : document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['open'] });
  document.addEventListener('visibilitychange', visibility);
  document.addEventListener('toggle', onPagePopover, true);
  window.addEventListener('resize', position);
  viewport?.addEventListener('resize', position);
  viewport?.addEventListener('scroll', position);
  const timer = window.setTimeout(() => closeSaveCard(token, kind), Math.max(0, expiresAt - Date.now()));
  cards[kind] = { token, frame, remove() {
    clearTimeout(timer);
    channel.port1.close();
    document.removeEventListener('visibilitychange', visibility);
    document.removeEventListener('toggle', onPagePopover, true);
    dialogs.disconnect();
    window.removeEventListener('resize', position);
    viewport?.removeEventListener('resize', position);
    viewport?.removeEventListener('scroll', position);
    frame.remove();
    delete cards[kind];
    if (kind === 'password') window.dispatchEvent(new Event(passwordCardClosed));
  } };
  channel.port1.onmessage = ({ data }) => {
    if (data === 'close') closeSaveCard(token, kind);
    else if (typeof data === 'number' && Number.isFinite(data)) frame.style.setProperty('height', Math.max(64, Math.min(480, data)) + 'px', 'important');
  };
  // Keep the token out of page markup and deliver it only to the extension's own frame.
  frame.addEventListener('load', () => frame.contentWindow?.postMessage({ cardToken: token }, url.origin, [channel.port2]), { once: true });
  mount.append(frame);
  position();
  visibility();
}
