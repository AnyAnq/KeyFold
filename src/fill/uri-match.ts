import { RE2JS } from 're2js';
import { getDomain } from 'tldts';
import { httpsOrigin, type EntrySummary } from '../vault/model';

type Login = Extract<EntrySummary, { kind: 'login' }>;

export const uriMatchLabels = {
  host: '主机与端口', domain: '基础域名', exact: '完整网址', prefix: '网址开头', regex: '正则（本站）', never: '永不填充',
} as const;

export function matchesLoginUrl(entry: Login, page: string): boolean {
  const origin = page.length <= 4096 && httpsOrigin(page);
  if (!origin) return false;
  if (!entry.uriRules?.length) return entry.origins.includes(origin);
  const current = new URL(page);
  return entry.urls.some(address => {
    const savedOrigin = httpsOrigin(address);
    if (!savedOrigin || !entry.origins.includes(savedOrigin)) return false;
    const rule = entry.uriRules?.find(rule => rule.url === address);
    if (rule?.mode === 'never') return false;
    if (!rule) return savedOrigin === origin;
    const saved = new URL(address);
    if (rule.mode === 'domain') {
      const domain = (host: string) => getDomain(host, { allowPrivateDomains: true });
      const base = domain(saved.hostname);
      return saved.port === current.port && (base ? base === domain(current.hostname) : saved.hostname === current.hostname);
    }
    if (savedOrigin !== origin) return false;
    if (rule.mode === 'exact') return current.href === saved.href;
    if (rule.mode === 'prefix') return current.href.startsWith(saved.href);
    return !!rule.pattern && RE2JS.compile(rule.pattern).test(current.href);
  });
}
