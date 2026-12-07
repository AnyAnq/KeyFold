import type { LoginTag } from '../vault/model';

export const methodChannel = 'keypocket:site-method';
export const methodAttemptsKey = 'keypocket-site-method-attempts';
export const methodRefreshKey = 'keypocket-site-method-refresh';

export interface MethodCard {
  origin: string;
  prompt: boolean;
  candidate: string | null;
  tag: LoginTag | null;
  upgrade: boolean;
}
export interface MethodPageState { watch: boolean; token?: string; expiresAt?: number }
