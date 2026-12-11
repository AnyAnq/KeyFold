import { httpsOrigin } from '../vault/model';
import { activeInput, fillRoots, type FillRoot } from './dom';

type FieldUse = 'login' | 'generate';

export interface FieldPlan {
  use: FieldUse;
  username?: HTMLInputElement;
  password?: HTMLInputElement;
  confirmation?: HTMLInputElement;
  trigger: HTMLInputElement;
  destinations: string[];
  waitForDismissal?: boolean;
}

const loginWords = /log[ -]?in|sign[ -]?in|continue|next|登录|登入|下一步|继续/i;
const signInWords = /\blog[ -]?in\b|\bsign[ -]?in\b|登\s*[录入]/i;
const registrationWords = /sign[ -]?up|register|create(?: an?)? account|reset password|change password|注册|创建账号|重置密码|修改密码/i;
const otpWords = /one[ -]?time|verification|\b(?:otp|totp|mfa|2fa|captcha)\b|验证码|校验码|动态码/i;
const newWords = /new[ _-]?password|confirm|repeat|retype|新密码|确认密码|再次输入/i;
const userWords = /user(?:name|[ _-]?id)?|e[ -]?mail|account|login|手机号|用户名|邮箱|账号|帐号/i;
const unrelatedText = /password|passcode|\bpin\b|search|captcha|密码|验证码|搜索|邀请码/i;
const loginRegion = 'section, dialog, [role="dialog"], [role="form"]';
const submissionBoundary = 'form, [role="form"], dialog, [role="dialog"], main, article, aside, header, nav, [role="navigation"], footer';
const buttons = 'button, input[type="button"], input[type="submit"], [role="button"]';
const otherActions = 'a, nav, [form], [formaction], [role="link"], [role="tab"], [role="tablist"], [disabled], [inert], [aria-disabled="true"], [aria-hidden="true"]';

function reminderScope(element: Element): HTMLElement | null {
  if (element instanceof HTMLInputElement && element.form) return element.form;
  return element.closest<HTMLElement>('form, ' + loginRegion);
}

function loginContext(element: Element): boolean {
  const scope = element.closest('form, section, dialog, [role="dialog"], [role="form"], main, article');
  const heading = scope?.querySelector('h1,h2,h3,legend,[role="heading"]')?.textContent?.trim() || document.title;
  return signInWords.test(heading) && !registrationWords.test(heading);
}

function isLoginButton(target: Element, region: HTMLElement, allowSubmit = false): boolean {
  const form = target.closest('form');
  if (!region.contains(target) || (form && form !== region) || target.closest(otherActions)
    || !target.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
  const control = target.closest(buttons);
  if (control && !region.contains(control)) return false;
  for (let el: Element | null = control ?? target; el && el !== region; el = el.parentElement) {
    const button = el.matches(buttons);
    if (!button && !(el.matches('div, span') && getComputedStyle(el).cursor === 'pointer')) continue;
    const label = el.getAttribute('aria-label') || (el instanceof HTMLInputElement ? el.value : el.textContent);
    if (/^(?:登\s*[录入]|log\s*in|sign\s*in)$/i.test(label?.trim() ?? '')) return true;
    if (allowSubmit && button && /^(?:submit|提交)$/i.test(label?.trim() ?? '') && loginContext(el)) return true;
    if (button) return false;
  }
  return false;
}

function hasLoginButton(region: HTMLElement, owner?: HTMLElement, allowSubmit = false): boolean {
  return Array.from(region.querySelectorAll(buttons + ', div, span')).some(el =>
    (owner ? submissionOwner(el) === owner : el.closest(loginRegion) === region) && isLoginButton(el, region, allowSubmit));
}

function fieldLabel(field: HTMLInputElement, includeAdjacent = true): string {
  const labels = Array.from(field.labels ?? [], label => label.textContent);
  const aria = field.getAttribute('aria-label');
  const root = field.getRootNode();
  const referenced = (root instanceof Document || root instanceof ShadowRoot)
    ? field.getAttribute('aria-labelledby')?.trim().split(/\s+/).map(id => root.getElementById(id)?.textContent?.trim()).filter(Boolean).join(' ') : undefined;
  const previous = field.previousElementSibling ?? field.parentElement?.previousElementSibling;
  const adjacent = includeAdjacent && !aria && !referenced && !field.placeholder && !labels.length && previous?.matches('label, span, div, p')
    && !previous.childElementCount ? previous.textContent?.trim() : undefined;
  return [aria, referenced, field.placeholder, field.name, field.id, ...labels, adjacent && adjacent.length <= 40 ? adjacent : ''].filter(Boolean).join(' ');
}

export function fieldRole(field: HTMLInputElement): 'username' | 'password' | 'new' | 'otp' | 'other' {
  const tokens = field.autocomplete.toLowerCase().split(/\s+/);
  const currentPassword = (field.type === 'text' || field.type === 'password')
    && tokens.includes('current-password') && !tokens.includes('new-password');
  const label = fieldLabel(field, !currentPassword);
  if (tokens.includes('one-time-code') || otpWords.test(label)) return 'otp';
  if (currentPassword) return 'password';
  const namedPassword = field.type === 'text' && !tokens.includes('username') && !tokens.includes('email')
    && /(?:^|[\s_.:-])(?:password|passwd|pwd)\d*(?=$|[\s_.:-])/i.test(field.name + ' ' + field.id);
  if (field.type === 'password' || namedPassword) {
    if (tokens.includes('new-password')) return 'new';
    return newWords.test(label) ? 'new' : 'password';
  }
  if (['text', 'email', 'tel'].includes(field.type) && (tokens.includes('username') || tokens.includes('email') || field.type === 'email' || userWords.test(label))) return 'username';
  return 'other';
}

function editable(field: HTMLInputElement): boolean {
  if (!field.isConnected || field.matches(':disabled') || field.readOnly) return false;
  for (let element: Element | null = field; element;) {
    if (element.closest('[hidden], [inert], [aria-hidden="true"]')) return false;
    const root = element.getRootNode();
    element = root instanceof ShadowRoot ? root.host : null;
  }
  return field.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) && field.getClientRects().length > 0;
}

function imageChallenge(field: HTMLInputElement): boolean {
  const label = fieldLabel(field);
  return field.type === 'text' && !field.autocomplete.toLowerCase().split(/\s+/).includes('one-time-code')
    && /(?:^|\s)(?:captcha|(?:图片|图形|图像)?验证码)(?:$|\s)/i.test(label)
    && !/短信|邮箱|邮件|动态|\b(?:otp|totp|sms|mfa|2fa)\b/i.test(label)
    && !!field.parentElement?.querySelector('img')?.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
}

function destinationsFor(form: HTMLFormElement | null): string[] | undefined {
  if (!form) return [location.origin];
  const destinations = [form.getAttribute('action') || location.href];
  for (const control of Array.from(form.elements)) {
    if (control instanceof HTMLElement && control.hasAttribute('formaction')) destinations.push(control.getAttribute('formaction') || location.href);
  }
  const origins = new Set<string>();
  for (const destination of destinations) {
    try {
      const origin = httpsOrigin(new URL(destination, document.baseURI).href);
      if (!origin) return undefined;
      origins.add(origin);
    } catch { return undefined; }
  }
  return [...origins].sort();
}

export function inSameOriginFrames(): boolean {
  if (location.protocol !== 'https:' || window.origin !== location.origin || !document.documentElement) return false;
  try {
    for (let frame: Window = window; frame.parent !== frame; frame = frame.parent) {
      if (frame.parent.location.origin !== location.origin) return false;
    }
    return true;
  } catch { return false; }
}

export function planFor(trigger: HTMLInputElement, use: FieldUse, reminderRegion?: HTMLElement): FieldPlan | undefined {
  if (!editable(trigger)) return undefined;
  const form = trigger.form;
  const scope = form ?? reminderRegion ?? trigger.closest('[role="form"]');
  if (!scope && use === 'login') {
    const group = submittedGroup(trigger, submissionOwner(trigger));
    if (group) return planFields(trigger, use, group.fields, false);
  }
  const root = trigger.getRootNode();
  const fields = (form ? Array.from(form.elements) : Array.from((scope ?? (root instanceof ShadowRoot ? root : document)).querySelectorAll('input')))
    .filter((field): field is HTMLInputElement => field instanceof HTMLInputElement && editable(field)
      && (!reminderRegion || reminderScope(field) === reminderRegion));
  return planFields(trigger, use, fields, !!reminderRegion);
}

function planFields(trigger: HTMLInputElement, use: FieldUse, fields: HTMLInputElement[], strict: boolean, confirmedLogin = false): FieldPlan | undefined {
  const form = trigger.form;
  const challenges = strict ? fields.filter(field => fieldRole(field) === 'otp') : [];
  const usernames = fields.filter((field) => fieldRole(field) === 'username');
  const explicit = usernames.filter((field) => field.autocomplete.toLowerCase().split(/\s+/).includes('username'));
  let username = usernames.includes(trigger) ? trigger : explicit.length === 1 ? explicit[0] : usernames.length === 1 ? usernames[0] : undefined;
  if (strict && usernames.length && !username) return undefined;
  const correction = confirmedLogin && fieldRole(trigger) === 'new' && !newWords.test(fieldLabel(trigger));
  const passwords = fields.filter((field) => fieldRole(field) === 'password' || (correction && field === trigger));
  const newPasswords = fields.filter((field) => fieldRole(field) === 'new' && !(correction && field === trigger));
  const destinations = destinationsFor(form);
  if (!destinations) return undefined;
  if (use === 'generate') {
    if (!newPasswords.includes(trigger) || newPasswords.length > 2) return undefined;
    return { use, username, password: trigger, confirmation: newPasswords.find((field) => field !== trigger), trigger, destinations };
  }
  const description = form && [confirmedLogin ? '' : form.id, confirmedLogin ? '' : form.getAttribute('name'), form.getAttribute('aria-label'),
    ...Array.from(form.querySelectorAll('button, input[type="submit"], legend')).map((element) => element instanceof HTMLInputElement ? element.value : element.textContent)].join(' ');
  if (newPasswords.length > 0 || passwords.length > 1 || (description && registrationWords.test(description))) return undefined;
  const password = passwords[0];
  if (password && form && !usernames.length && !challenges.length && (signInWords.test(description || '') || password.autocomplete.split(/\s+/).includes('current-password'))) {
    const preceding = fields.slice(0, fields.indexOf(password)).filter(field => ['text', 'tel'].includes(field.type)
      && fieldRole(field) === 'other' && !unrelatedText.test(fieldLabel(field)));
    if (preceding.length === 1) username = preceding[0];
  }
  if (challenges.length && (challenges.length !== 1 || !username || passwords.length !== 1 || !imageChallenge(challenges[0]!))) return undefined;
  if (trigger !== username && trigger !== password) return undefined;
  if (!password && !(explicit.includes(trigger) || description && loginWords.test(description))) return undefined;
  return { use, username, password, trigger, destinations, ...(!form && challenges.length > 0 && { waitForDismissal: true }) };
}

function registrationHeading(scope: Element) {
  return registrationWords.test(scope.querySelector('h1,h2,h3,legend,[role="heading"]')?.textContent ?? '');
}

function reminderPlan(scope: HTMLElement): FieldPlan | undefined {
  const native = scope instanceof HTMLFormElement;
  if (!native && registrationHeading(scope)) return undefined;
  const fields = native ? Array.from(scope.elements) : Array.from(scope.querySelectorAll('input[type="password"]'));
  const password = fields.find((field): field is HTMLInputElement => field instanceof HTMLInputElement
    && field.type === 'password' && reminderScope(field) === scope && editable(field) && fieldRole(field) === 'password');
  return password && planFor(password, 'login', scope);
}

export function submissionOwner(element: Element): HTMLElement {
  if ((element instanceof HTMLInputElement || element instanceof HTMLButtonElement) && element.form) return element.form;
  return element.closest<HTMLElement>(submissionBoundary) ?? document.body;
}

function submittedGroup(anchor: Element, owner: HTMLElement) {
  for (let region = anchor.parentElement; region && owner.contains(region); region = region.parentElement) {
    const fields = Array.from(region.querySelectorAll('input')).filter(field => submissionOwner(field) === owner && editable(field));
    const password = fields.find(field => field.type === 'password');
    if (password && fields.some(field => fieldRole(field) === 'username') && hasLoginButton(region, owner, true)) {
      return { region, password, fields };
    }
  }
}

function hasSeparateAccountAction(username: HTMLInputElement, password: HTMLInputElement, owner: HTMLElement) {
  let branch: HTMLElement = username;
  while (branch.parentElement && !branch.parentElement.contains(password)) branch = branch.parentElement;
  return Array.from(branch.querySelectorAll(buttons)).some(control => submissionOwner(control) === owner
    && control.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) && !isLoginButton(control, branch));
}

export type SubmitGesture = 'submit' | 'click' | 'enter';

export function scriptedSubmitForm(target: Element) {
  const button = target.closest('button, input');
  if (!(button instanceof HTMLButtonElement || button instanceof HTMLInputElement) || button.type !== 'submit') return;
  const form = button.form;
  if (form && !form.matches(':invalid') && !registrationHeading(form) && isLoginButton(target, form)) return form;
}

export function submittedLoginPlan(trigger: Element, gesture: SubmitGesture): FieldPlan | undefined {
  if (gesture === 'submit') return trigger instanceof HTMLFormElement ? reminderPlan(trigger) : undefined;
  const enter = gesture === 'enter';
  const owner = submissionOwner(trigger);
  if (owner instanceof HTMLFormElement) {
    const control = trigger.closest('button, input');
    if (enter || !(control instanceof HTMLButtonElement || control instanceof HTMLInputElement) || control.type !== 'button'
      || control.form !== owner || !isLoginButton(trigger, owner) || registrationHeading(owner)) return undefined;
    const fields = Array.from(owner.elements).filter((el): el is HTMLInputElement => el instanceof HTMLInputElement && editable(el));
    const password = fields.find(field => field.type === 'password');
    return password && planFields(password, 'login', fields, true, loginContext(owner));
  }
  if (enter ? !(trigger instanceof HTMLInputElement && trigger.type === 'password') : !isLoginButton(trigger, owner, true)) return undefined;
  const group = submittedGroup(trigger, owner);
  if (!group || registrationHeading(group.region)) return undefined;
  const section = group.region.closest(loginRegion);
  if (section && section !== group.region && registrationHeading(section)) return undefined;
  const accounts = group.fields.filter(field => fieldRole(field) === 'username');
  if (accounts.length !== 1 || hasSeparateAccountAction(accounts[0]!, group.password, owner)) return undefined;
  // A login button outside a complete panel must not submit that panel's credentials.
  if (enter ? group.password !== trigger : submittedGroup(group.password, owner)?.region !== group.region) return undefined;
  const confirmed = loginContext(group.password) && (enter ? hasLoginButton(group.region, owner) : isLoginButton(trigger, owner));
  return planFields(group.password, 'login', group.fields, true, confirmed);
}

export function findLoginPlan(automatic = false, roots?: FillRoot[]): FieldPlan | undefined {
  if (!automatic) {
    const field = activeInput();
    const focused = field && planFor(field, 'login');
    if (focused) return focused;
  }
  const fields = (roots ?? fillRoots()).flatMap(root => [...root.querySelectorAll<HTMLInputElement>(
    'input[type="password" i], input[autocomplete~="username" i], input[autocomplete~="current-password" i]')]);
  const byForm = new Map<Element, FieldPlan>();
  for (const field of fields) {
    const scope = automatic ? reminderScope(field) : null;
    let plan: FieldPlan | undefined;
    if (automatic && !scope) {
      if (fieldRole(field) !== 'password') continue;
      const owner = submissionOwner(field);
      const group = submittedGroup(field, owner);
      if (!group || group.password !== field || registrationHeading(group.region)) continue;
      plan = planFields(field, 'login', group.fields, true);
      if (!plan?.username || hasSeparateAccountAction(plan.username, field, owner)) continue;
    } else if (scope && !(scope instanceof HTMLFormElement)) {
      if (field.type === 'password' && hasLoginButton(scope)) plan = reminderPlan(scope);
    } else {
      plan = planFor(field, 'login', scope ?? undefined);
    }
    if (automatic && plan?.password && (plan.password !== field
      || !plan.username && !field.autocomplete.toLowerCase().split(/\s+/).includes('current-password'))) continue;
    if (plan) byForm.set(plan.password ?? plan.trigger, plan);
  }
  const plan = byForm.size === 1 ? byForm.values().next().value : undefined;
  if (automatic && plan && (plan.password?.value || (!plan.password && plan.username?.value)
    || plan.destinations.some(origin => origin !== location.origin))) return undefined;
  return plan;
}

export function samePlan(a: FieldPlan, b: FieldPlan): boolean {
  return a.trigger === b.trigger && a.username === b.username && a.password === b.password && a.confirmation === b.confirmation
    && a.waitForDismissal === b.waitForDismissal && a.destinations.join() === b.destinations.join();
}
