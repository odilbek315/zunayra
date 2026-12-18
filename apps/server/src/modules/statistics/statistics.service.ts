import type { Prisma, PrismaClient } from '@prisma/client';
import type { MailcowService } from '../../mailcow/service.js';
import type { McLogType } from '../../mailcow/types.js';

export interface RspamdHistoryEntry {
  unix_time?: number;
  action?: string;
  sender_smtp?: string;
  rcpt_smtp?: string[];
  [k: string]: unknown;
}

export interface TrafficTotals {
  sent: number;
  received: number;
  spam: number;
  rejected: number;
}
export interface TrafficStats {
  totals: TrafficTotals;
  series: ({ hour: string } & TrafficTotals)[];
}

const HOUR_MS = 3_600_000;
const domainOf = (addr: unknown): string | null => {
  if (typeof addr !== 'string') return null;
  const i = addr.lastIndexOf('@');
  return i < 0 ? null : addr.slice(i + 1).replace(/[>\s]+$/, '').toLowerCase();
};

/**
 * Hourly buckets covering the full last `hours` hours: the oldest bucket is the
 * (partial) hour containing now-hours, the last is the current hour, so there are
 * hours+1 buckets. Entries touching none of `domains` are skipped before counting.
 *
 * Direction: outgoing = the authenticated submitter (`user`) is in scope; only when
 * `user` is empty/"unknown" and the action is not `reject` is `sender_smtp` used
 * (a rejected message's envelope sender is unauthenticated and spoofable).
 * Rejected messages count in `rejected` (and in `received` if a recipient is in scope).
 */
export function computeTrafficStats(
  entries: RspamdHistoryEntry[],
  domains: string[],
  now: Date,
  hours = 24,
): TrafficStats {
  const set = new Set(domains.map((d) => d.toLowerCase()));
  const windowStart = now.getTime() - hours * HOUR_MS;
  const firstStart = Math.floor(windowStart / HOUR_MS) * HOUR_MS;
  const lastStart = Math.floor(now.getTime() / HOUR_MS) * HOUR_MS;
  const count = (lastStart - firstStart) / HOUR_MS + 1;
  const series = Array.from({ length: count }, (_, i) => ({
    hour: new Date(firstStart + i * HOUR_MS).toISOString(),
    sent: 0,
    received: 0,
    spam: 0,
    rejected: 0,
  }));
  const totals: TrafficTotals = { sent: 0, received: 0, spam: 0, rejected: 0 };

  for (const e of entries) {
    if (typeof e.unix_time !== 'number') continue;
    const ms = e.unix_time * 1000;
    if (ms < windowStart || ms > now.getTime()) continue;
    const user = typeof e.user === 'string' ? e.user.trim() : '';
    const authed = user !== '' && user !== 'unknown';
    const outgoing = authed
      ? set.has(domainOf(user) ?? '\0')
      : e.action !== 'reject' && set.has(domainOf(e.sender_smtp) ?? '\0');
    const incoming = (Array.isArray(e.rcpt_smtp) ? e.rcpt_smtp : []).some((r) => set.has(domainOf(r) ?? '\0'));
    if (!outgoing && !incoming) continue;
    const bucket = series[Math.floor((ms - firstStart) / HOUR_MS)];
    if (!bucket) continue;
    const bump = (k: keyof TrafficTotals) => {
      bucket[k]++;
      totals[k]++;
    };
    if (outgoing) bump('sent');
    if (incoming) bump('received');
    if (e.action === 'reject') bump('rejected');
    else if (e.action === 'add header' || e.action === 'rewrite subject') bump('spam');
  }
  return { totals, series };
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Postfix lines at/after windowStartSec with status=bounced|deferred that mention an `@domain` of the scope. */
export function countFailedDeliveries(
  lines: { time?: unknown; message?: unknown }[],
  domains: string[],
  windowStartSec = 0,
): number {
  if (domains.length === 0) return 0;
  const re = new RegExp(`@(?:${domains.map(escapeRe).join('|')})(?![\\w-]|\\.[\\w-])`, 'i');
  let n = 0;
  for (const l of lines) {
    if (Number(l.time) < windowStartSec) continue;
    const m = typeof l.message === 'string' ? l.message : '';
    if (/status=(bounced|deferred)\b/.test(m) && re.test(m)) n++;
  }
  return n;
}

export const LOG_PAGE = 1000;
export const LOG_CAP = 20_000;

/**
 * Pages newest-first through `from-to` ranges until the oldest entry predates the window,
 * the log is exhausted, or LOG_CAP entries were read (then `complete` is false).
 */
export async function fetchLogWindow<T extends Record<string, unknown>>(
  mailcow: MailcowService,
  type: McLogType,
  windowStartSec: number,
  timeOf: (e: T) => number,
): Promise<{ entries: T[]; complete: boolean }> {
  const entries: T[] = [];
  while (entries.length < LOG_CAP) {
    const page = (await mailcow.getLogsRange(type, entries.length + 1, entries.length + LOG_PAGE)) as T[];
    entries.push(...page);
    if (page.length < LOG_PAGE) return { entries, complete: true };
    const oldest = Math.min(...page.map(timeOf).filter(Number.isFinite));
    if (Number.isFinite(oldest) && oldest < windowStartSec) return { entries, complete: true };
  }
  return { entries, complete: false };
}

export async function scopedDomainNames(prisma: PrismaClient, scope: Prisma.DomainWhereInput): Promise<string[]> {
  return (await prisma.domain.findMany({ where: scope, select: { name: true } })).map((d) => d.name);
}

export async function fetchTraffic(
  mailcow: MailcowService,
  domains: string[],
  now: Date,
  hours: number,
): Promise<TrafficStats & { complete: boolean }> {
  const start = now.getTime() / 1000 - hours * 3600;
  const { entries, complete } = await fetchLogWindow<RspamdHistoryEntry>(
    mailcow,
    'rspamd-history',
    start,
    (e) => Number(e.unix_time),
  );
  return { ...computeTrafficStats(entries, domains, now, hours), complete };
}

export async function fetchFailedDeliveries(
  mailcow: MailcowService,
  domains: string[],
  now: Date,
  hours: number,
): Promise<{ count: number; complete: boolean }> {
  const start = now.getTime() / 1000 - hours * 3600;
  const { entries, complete } = await fetchLogWindow<{ time?: unknown; message?: unknown }>(
    mailcow,
    'postfix',
    start,
    (e) => Number(e.time),
  );
  return { count: countFailedDeliveries(entries, domains, start), complete };
}
