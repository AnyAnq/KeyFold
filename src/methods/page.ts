import { browser } from 'wxt/browser';
import { closeSaveCard, showSaveCard } from '../fill/save-card';
import { passwordCardClosed } from '../fill/protocol';
import { methodChannel, type MethodPageState } from './protocol';

const controls = 'button,a,[role="button"],[role="tab"],input[type="submit"],[aria-label],[title]';
const loginWords = /登[录入]|扫码|sign\s*in|log\s*in|continue with|使用.{0,12}(?:账号|帐号)/i;
const signedWords = /退出登[录入]|退出账号|个人中心|账户菜单|账号菜单|sign\s*out|log\s*out|account menu|user menu/i;
const unrelated = /绑定|关联|连接仓库|link (?:your )?account|connect (?:a )?repository|download|下载/i;

function label(el: Element) {
  return [el.getAttribute('aria-label'), el.getAttribute('title'), el.getAttribute('alt'),
    el instanceof HTMLInputElement ? el.type === 'submit' ? el.value : '' : el.textContent?.slice(0, 120),
    el.querySelector('img[alt]')?.getAttribute('alt')].filter(Boolean).join(' ').slice(0, 320);
}
function visible(el: Element) { return el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) && !!el.getClientRects().length; }
function method(text: string) {
  if (unrelated.test(text)) return;
  if (/github/i.test(text)) return 'GitHub 登录';
  if (/google/i.test(text)) return 'Google 账号登录';
  if (/微信|weixin|wechat/i.test(text)) return /扫码|二维码|scan|qr/i.test(text) ? '微信扫码' : '微信授权';
  if (/支付宝|alipay/i.test(text)) return '支付宝扫码';
  if (/\bqq\b/i.test(text)) return 'QQ 授权';
  if (/扫码|二维码登录|scan.{0,12}(?:qr|log in)/i.test(text)) return '扫码登录';
}

function screen() {
  const cloudflare = location.origin === 'https://dash.cloudflare.com';
  const path = location.pathname;
  if (cloudflare && /^\/login\/github\/?$/.test(path)) return { login: false, signed: false, awaitingAccount: true };
  let login = !!document.querySelector('input[type="password"]') && Array.from(document.querySelectorAll('input[type="password"]')).some(visible);
  let signed = false;
  for (const el of document.querySelectorAll(controls + ',h1,h2,[role="heading"]')) {
    if (el instanceof HTMLIFrameElement && el.src.startsWith('chrome-extension://')) continue;
    const text = label(el);
    if ((!loginWords.test(text) && !signedWords.test(text)) || !visible(el)) continue;
    if (signedWords.test(text)) signed = true;
    else login = true;
    if (login && signed) break;
  }
  const providerFrames = Array.from(document.querySelectorAll<HTMLIFrameElement>('iframe[src]')).filter(el =>
    /^https:\/\/(?:accounts\.google\.com\/gsi\/|open\.weixin\.qq\.com\/connect\/qrconnect)/i.test(el.src) && visible(el));
  const qr = Array.from(document.querySelectorAll('img[alt],img[class*="qr" i],canvas,[role="img"]')).find(el => {
    const hint = [el.getAttribute('alt'), el.getAttribute('aria-label'), el.getAttribute('class')].join(' ');
    return /扫码|二维码|qr[-_ ]?code/i.test(hint) && visible(el) && (login || loginWords.test(hint));
  });
  let qrMethod: string | undefined;
  if (qr) {
    const hint = label(qr) + ' ' + (qr.parentElement?.textContent ?? '').slice(0, 140);
    qrMethod = /微信|wechat/i.test(hint) ? '微信扫码' : /支付宝|alipay/i.test(hint) ? '支付宝扫码' : '扫码登录';
  }
  if (providerFrames.some(el => el.src.startsWith('https://open.weixin.qq.com/'))) qrMethod = '微信扫码';
  if (location.origin === 'https://weread.qq.com') {
    const qrImage = document.querySelector('.wr_login_modal_wrapper .wr_login_modal_qr_img');
    const avatar = document.querySelector('.wr_index_page_top_section_header_action_avatar');
    if (qrImage && visible(qrImage)) { login = true; qrMethod = '微信扫码'; }
    if (avatar && visible(avatar)) signed = true;
  }
  const awaitingAccount = cloudflare && /^\/login\/?$/.test(path);
  if (cloudflare && /^\/[\da-f]{32}\/home\/?$/i.test(path)
    && /^(?:Account home|[账帐]户主[页頁]|帳戶主頁)(?:\s*[|·–-]|$)/i.test(document.title)) signed = true;
  return { login: login || !!qr || !!providerFrames.length, signed: signed && !awaitingAccount, qr: qrMethod, awaitingAccount };
}

export function installMethodWatcher() {
  if (window !== window.top) return;
  let watching = false, generation = 0, timer = 0, last = '', lastLogin = false, lastSigned = false, skipPassword = false;
  const observer = new MutationObserver(schedule);
  function stop() {
    watching = false; last = ''; lastLogin = false; skipPassword = false;
    observer.disconnect(); clearTimeout(timer); timer = 0;
    closeSaveCard(undefined, 'method');
  }
  async function send(type: string, data: object = {}) {
    const seq = ++generation;
    const reply = await browser.runtime.sendMessage({ channel: methodChannel, type, value: data }).catch(() => null);
    if (seq !== generation) return;
    const state: MethodPageState | undefined = reply?.ok ? reply.data : undefined;
    if (!state?.watch) { stop(); return; }
    if (!watching) {
      watching = true;
      observer.observe(document.documentElement, { subtree: true, childList: true, characterData: true, attributes: true,
        attributeFilter: ['hidden', 'class', 'style', 'aria-label', 'aria-hidden', 'src', 'alt', 'title', 'open'] });
      schedule();
    }
    if (state.token && state.expiresAt && !document.hidden) showSaveCard(state.token, state.expiresAt, 'method');
    else closeSaveCard(undefined, 'method');
  }
  function inspect() {
    timer = 0;
    if (!watching || document.hidden) return;
    const state = screen();
    lastSigned = state.signed;
    lastLogin = state.login && !state.signed;
    if (skipPassword) return;
    const fingerprint = JSON.stringify(state);
    if (fingerprint !== last) { last = fingerprint; void send('probe', state); }
  }
  function schedule() { if (!timer && watching && !document.hidden) timer = window.setTimeout(inspect, 90); }
  function refresh(revoke = false) {
    if (revoke) { generation++; stop(); }
    last = ''; if (!document.hidden) void send('check').then(schedule);
  }
  function begin(candidate: string) { skipPassword = false; void send('begin', { method: candidate, signed: lastSigned }); }
  function password() {
    if (!watching) return;
    skipPassword = true;
    closeSaveCard(undefined, 'method');
    void send('cancel', { password: true });
  }
  document.addEventListener('submit', event => {
    if (event.isTrusted && event.target instanceof HTMLFormElement && event.target.querySelector('input[type="password"]')) password();
  }, true);
  document.addEventListener('click', event => {
    if (!watching || !event.isTrusted || event.button !== 0 || !(event.target instanceof Element)) return;
    const el = event.target.closest(controls + ',img[alt]');
    if (!el) return;
    const text = label(el);
    const link = el.closest('a');
    const href = link?.getAttribute('href') ?? '';
    if (link?.hasAttribute('download') || unrelated.test(text)) return;
    if (/关闭|取消|放弃|\bcancel\b|\bclose\b/i.test(text)) {
      if (lastLogin) { last = ''; void send('cancel').then(schedule); }
      return;
    }
    const inLogin = loginWords.test(text) || lastLogin || loginWords.test(el.closest('form,[role="dialog"]')?.textContent?.slice(0, 260) ?? '');
    if (!inLogin) return;
    if (/^https:\/\/github\.com\//i.test(href) && !/^https:\/\/github\.com\/login(?:[/?]|$)/i.test(href)) return;
    const candidate = method(text) ?? method(href.match(/google|github/i)?.[0] ?? '');
    if (candidate) begin(candidate);
    else if (loginWords.test(text) && el.closest('form')?.querySelector('input[type="password"]')) password();
  }, true);
  window.addEventListener('blur', () => {
    if (!watching) return;
    setTimeout(() => {
      const frame = document.activeElement;
      if (watching && frame instanceof HTMLIFrameElement && /^https:\/\/accounts\.google\.com\/gsi\//i.test(frame.src)) begin('Google 账号登录');
    }, 0);
  });
  browser.runtime.onMessage.addListener((msg, sender) => {
    if (sender.id === browser.runtime.id && !sender.tab && msg?.channel === methodChannel && msg.type === 'refresh') refresh(msg.revoke === true);
  });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
  window.addEventListener(passwordCardClosed, () => {
    if (watching && !document.hidden) { skipPassword = false; refresh(); }
  });
  window.addEventListener('pageshow', () => refresh());
  window.addEventListener('pagehide', () => { generation++; stop(); });
  refresh();
}
