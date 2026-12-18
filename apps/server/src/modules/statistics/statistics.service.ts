import type { Prisma, PrismaClient } from '@prisma/client';
import type { MailcowService } from '../../mailcow/service.js';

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
 * Hourly buckets for the last `hours` hours (the current hour is the last bucket).
 * Entries touching none of `domains` are skipped before any counting (tenant isolation).
 */
export function computeTrafficStats(
  entries: RspamdHistoryEntry[],
  domains: string[],
  now: Date,
  hours = 24,
): TrafficStats {
  const set = new Set(domains.map((d) => d.toLowerCase()));
  const lastStart = Math.floor(now.getTime() / HOUR_MS) * HOUR_MS;
  const firstStart = lastStart - (hours - 1) * HOUR_MS;
  const series = Array.from({ length: hours }, (_, i) => ({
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
    if (ms < firstStart || ms > now.getTime()) continue;
    const outgoing = set.has(domainOf(e.sender_smtp) ?? '\0');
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

/** Postfix lines with status=bounced|deferred that mention an `@domain` of the scope. */
export function countFailedDeliveries(lines: { message?: unknown }[], domains: string[]): number {
  if (domains.length === 0) return 0;
  const re = new RegExp(`@(?:${domains.map(escapeRe).join('|')})(?![\\w-]|\\.[\\w-])`, 'i');
  let n = 0;
  for (const l of lines) {
    const m = typeof l.message === 'string' ? l.message : '';
    if (/status=(bounced|deferred)\b/.test(m) && re.test(m)) n++;
  }
  return n;
}

export async function scopedDomainNames(prisma: PrismaClient, scope: Prisma.DomainWhereInput): Promise<string[]> {
  return (await prisma.domain.findMany({ where: scope, select: { name: true } })).map((d) => d.name);
}

export async function fetchTraffic(
  mailcow: MailcowService,
  domains: string[],
  now: Date,
  hours: number,
): Promise<TrafficStats> {
  const rows = (await mailcow.getLogs('rspamd-history', 1000)) as RspamdHistoryEntry[];
  return computeTrafficStats(rows, domains, now, hours);
}
