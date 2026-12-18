import type { MailcowService } from '../../src/mailcow/service.js';
import { MailcowError } from '../../src/mailcow/errors.js';

type Raw = Record<string, unknown>;

export interface FakeOpts {
  state?: 'connected' | 'degraded' | 'down' | 'unknown';
  down?: boolean;
  containers?: { name: string; state: string }[];
  logs?: Partial<Record<string, Raw[]>>;
  mailq?: Raw[];
  fail2ban?: Raw;
  vmailPercent?: number;
}

export function fakeMailcow(o: FakeOpts = {}): MailcowService {
  const guard = <T>(v: T): Promise<T> => (o.down ? Promise.reject(new MailcowError('UNREACHABLE')) : Promise.resolve(v));
  const containers = (o.containers ?? [
    { name: 'postfix-mailcow', state: 'running' },
    { name: 'dovecot-mailcow', state: 'running' },
    { name: 'sogo-mailcow', state: 'running' },
    { name: 'rspamd-mailcow', state: 'running' },
    { name: 'clamd-mailcow', state: 'running' },
    { name: 'mysql-mailcow', state: 'running' },
    { name: 'nginx-mailcow', state: 'running' },
  ]).map((c) => ({ ...c, startedAt: new Date('2026-12-01T08:00:00Z'), image: 'img' }));
  return {
    status: () => ({ state: o.state ?? (o.down ? 'down' : 'connected'), lastSuccessAt: null, lastError: null, consecutiveFailures: 0 }),
    getContainers: () => guard(containers),
    getVmail: () => guard({ disk: '/dev/x', used: '66G', total: '100G', usedPercent: o.vmailPercent ?? 66 }),
    getVersion: () => guard('2026-12a'),
    getHost: () => guard({ cpu: { cores: 4, usage: 7.5 }, memory: { total: 8589934592, usage: 41.2 }, uptime: 864000 }),
    getLogs: (type: string) => guard(o.logs?.[type] ?? []),
    getLogsRange: (type: string, from: number, to: number) => guard((o.logs?.[type] ?? []).slice(from - 1, to)),
    getMailQueue: () => guard(o.mailq ?? []),
    getFail2ban: () => guard(o.fail2ban ?? {}),
  } as unknown as MailcowService;
}
