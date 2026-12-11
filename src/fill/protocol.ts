export const pageChannel = 'keypocket:page-v1';
export const chooserChannel = 'keypocket:chooser-v1';
export const chooserTokenMessage = 'keypocket:chooser-token';
export const chooserSizeMessage = 'keypocket:chooser-height';
export const disabledSitesKey = 'keypocket-disabled-field-sites';
export const fillUsageKey = 'keypocket-fill-usage';
export const fillStepKey = 'keypocket-fill-steps';
export const generatedKey = 'keypocket-generated';
export const submittedKey = 'keypocket-submitted-logins';
export const savePopupPort = 'keypocket:save-popup';
export const passwordCardClosed = 'keypocket:password-card-closed';
export const reminderBlocksPrefix = 'keypocket-reminder-blocks:';
export type ChooserMode = 'focus' | 'button' | 'off';
export type FillPreferences = { enabled: boolean; automatic: boolean; chooser: ChooserMode };

export interface PageTarget {
  token: string;
  use: 'login' | 'generate';
  username: boolean;
  password: boolean;
  destinations: string[];
}

export interface Choices {
  state: 'locked' | 'open';
  use: PageTarget['use'];
  origin: string;
  items: { id: string; title: string; username: string }[];
}

export interface GeneratedDraft {
  origin: string;
  username: string;
  password: string;
}

export interface SubmissionDraft extends GeneratedDraft {
  expiresAt: number;
  matches: { id: string; title: string; revision: string }[];
  entryId?: string;
  note: string;
}

export function hostPattern(origin: string): string {
  const url = new URL(origin);
  return `https://${url.hostname}/*`;
}

export const passwordLength = { min: 8, max: 64, default: 24 } as const;

export function generatePassword(length: number = passwordLength.default, symbols = true): string {
  if (!Number.isInteger(length) || length < passwordLength.min || length > passwordLength.max || typeof symbols !== 'boolean') {
    throw new Error(`密码长度应为 ${passwordLength.min}–${passwordLength.max} 位整数。`);
  }
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789' + (symbols ? '-_.!@+?' : '');
  const limit = 256 - 256 % alphabet.length;
  let password = '';
  do {
    password = '';
    while (password.length < length) {
      for (const byte of crypto.getRandomValues(new Uint8Array(length))) {
        if (byte < limit) password += alphabet[byte % alphabet.length];
        if (password.length === length) break;
      }
    }
  } while (!/[A-Z]/.test(password) || !/[a-z]/.test(password) || !/[0-9]/.test(password)
    || symbols && !/[^a-z0-9]/i.test(password));
  return password;
}
