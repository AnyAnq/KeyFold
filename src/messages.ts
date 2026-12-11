import type { Entry, EntryInput, EntrySummary, LoginTag } from './vault/model';
import type { MethodState } from './vault/site-methods';
import type { SyncChoices } from './sync/merge';
import type { ImportPreview } from './import-passwords';
import type { ChooserMode, GeneratedDraft, SubmissionDraft } from './fill/protocol';
import type { CloudConfig } from './sync/transport';
import type { CloudPreview, CloudResult, CloudStatus } from './sync/service';

export const channel = 'keypocket:v1';
export const sessionStorageKey = 'keypocket-session';
export const vaultIdleMinutes = 15;
export const resetStorageKey = 'keypocket-access';

export type LockPolicy = { mode: 'idle'; minutes: number } | { mode: 'daily' } | { mode: 'manual' };
export const defaultLockPolicy: LockPolicy = { mode: 'idle', minutes: vaultIdleMinutes };

export type VaultStatus = { state: 'new' } | { state: 'locked'; vaultId?: string; pinOnly?: boolean; hasPin?: boolean }
  | { state: 'open'; vaultId: string; expiresAt: number | null; lockPolicy: LockPolicy; pinOnly?: boolean };

export interface RestorePreview {
  expected: string | null;
  logins: number;
  notes: number;
  existing: number;
  siteTags: number;
  trashed?: number;
  methodSwitch?: boolean;
}

export interface LibraryTag { id: string; origin: string; revision: string; tag: LoginTag; favorite?: true }
export interface MethodLibrary { vaultId: string; upgrade: boolean; tags: LibraryTag[] }
export interface TrashItem {
  id: string;
  revision: string;
  title: string;
  detail?: string;
  kind: 'login' | 'note' | 'method';
  trashedAt: number;
  hasNewTag?: boolean;
}

export interface Requests {
  status: undefined;
  'reset-vault': { vaultId: string };
  unlock: { password: string };
  'pin-enabled': undefined;
  'create-pin-vault': { pin: string };
  'configure-pin': { current?: string; pin: string | null };
  'set-master-password': { pin: string; password: string };
  'unlock-pin': { pin: string };
  'set-lock-policy': LockPolicy;
  lock: undefined;
  activity: undefined;
  'site-url': undefined;
  site: undefined;
  list: undefined;
  read: { id: string };
  save: { entry: EntryInput; id?: string; expectedRevision?: string };
  remove: { id: string; expectedRevision: string };
  'remove-many': { vaultId: string; records: Pick<EntrySummary, 'id' | 'revision'>[] };
  'set-favorite': { id: string; revision: string; favorite: boolean };
  'trash-list': undefined;
  'trash-update': { id: string; revision: string; action: 'restore' | 'purge'; replaceTag?: boolean };
  backup: { password?: string } | undefined;
  'restore-preview': { text: string; password: string };
  restore: { text: string; password: string; expected: string | null };
  'change-master-password': { current: string; next: string };
  'import-preview': { text: string };
  'import-entries': { text: string; revision: string; approvals: Record<number, string[]> };
  'export-passwords': { format: 'json' | 'csv' };
  'site-settings': undefined;
  'update-site': { origin: string; enabled: boolean };
  'fill-current': { id: string };
  'auto-fill-enabled': undefined;
  'set-auto-fill': { enabled: boolean };
  'chooser-mode': undefined;
  'set-chooser-mode': { mode: ChooserMode };
  'save-reminders': undefined;
  'set-save-reminders': { enabled: boolean };
  'method-state': { origin?: string; scope?: 'library' };
  'method-write': { origin?: string; scope?: 'library'; vaultId: string; revision: string | null; enabled?: boolean; tag?: LoginTag | null };
  'generated-draft': undefined;
  'dismiss-generated-draft': undefined;
  'blocked-reminder-sites': undefined;
  'unblock-reminder-site': { origin: string };
  'submission-draft': { entryId?: string; cardToken?: string };
  'save-submission': { username: string; password: string; note: string; entryId?: string; revision?: string; cardToken?: string };
  'block-submission': { cardToken?: string };
  'dismiss-submission': { cardToken: string };
  'webdav-connect': { config: CloudConfig };
  'webdav-list': { config?: CloudConfig };
  'webdav-upload': { password?: string };
  'webdav-download': { name: string; config?: CloudConfig };
  'webdav-restore-preview': { text: string; password?: string; config?: CloudConfig };
  'webdav-restore': { text: string; password?: string; config?: CloudConfig; expected: string | null };
  'cloud-status': undefined;
  'cloud-preview': { config: CloudConfig; password?: string };
  'cloud-confirm': { config: CloudConfig; password?: string; token: string; choices?: SyncChoices };
  'cloud-sync': { token?: string; choices?: SyncChoices };
  'cloud-disconnect': undefined;
}

export interface Responses {
  status: VaultStatus;
  'reset-vault': VaultStatus;
  unlock: VaultStatus;
  'pin-enabled': boolean;
  'create-pin-vault': VaultStatus;
  'set-master-password': VaultStatus;
  'configure-pin': VaultStatus;
  'unlock-pin': VaultStatus;
  'set-lock-policy': VaultStatus;
  lock: null;
  activity: number | null;
  'site-url': string | null;
  site: string | null;
  list: { items: EntrySummary[]; uses: Record<string, number>; methods: MethodLibrary | null };
  read: Entry;
  save: EntrySummary;
  remove: null;
  'remove-many': null;
  'set-favorite': null;
  'trash-list': TrashItem[];
  'trash-update': null;
  backup: string;
  'restore-preview': RestorePreview;
  restore: null;
  'change-master-password': null;
  'import-preview': ImportPreview;
  'import-entries': number;
  'export-passwords': string;
  'site-settings': boolean;
  'update-site': boolean;
  'fill-current': null;
  'auto-fill-enabled': boolean;
  'set-auto-fill': boolean;
  'chooser-mode': ChooserMode;
  'set-chooser-mode': ChooserMode;
  'save-reminders': boolean;
  'set-save-reminders': boolean;
  'method-state': MethodState | null;
  'method-write': MethodState;
  'generated-draft': GeneratedDraft | null;
  'dismiss-generated-draft': null;
  'blocked-reminder-sites': string[];
  'unblock-reminder-site': string[];
  'submission-draft': SubmissionDraft;
  'save-submission': null;
  'block-submission': null;
  'dismiss-submission': null;
  'webdav-connect': CloudStatus;
  'webdav-list': { endpoint: string; xml: string };
  'webdav-upload': string;
  'webdav-download': string;
  'webdav-restore-preview': RestorePreview | null;
  'webdav-restore': VaultStatus;
  'cloud-status': CloudStatus | null;
  'cloud-preview': CloudPreview;
  'cloud-confirm': CloudResult;
  'cloud-sync': CloudResult;
  'cloud-disconnect': null;
}

export type Reply<T> = { ok: true; data: T } | { ok: false; error: string };
