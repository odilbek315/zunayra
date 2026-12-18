import type { PrismaClient } from '@prisma/client';
import type { MailcowService } from '../../mailcow/service.js';
import type { McContainer } from '../../mailcow/types.js';

export const GROUPS = ['smtp', 'imap', 'webmail', 'spam', 'antivirus', 'database', 'other'] as const;
export type ServiceGroup = (typeof GROUPS)[number];
export type GroupStatus = 'up' | 'down' | 'partial' | 'unknown';

const GROUP_MATCHERS: [string, ServiceGroup][] = [
  ['postfix', 'smtp'],
  ['dovecot', 'imap'],
  ['sogo', 'webmail'],
  ['rspamd', 'spam'],
  ['clamd', 'antivirus'],
  ['mysql', 'database'],
];

export function groupOf(name: string): ServiceGroup {
  const n = name.toLowerCase();
  return GROUP_MATCHERS.find(([k]) => n.includes(k))?.[1] ?? 'other';
}

export function mapServices(containers: McContainer[]) {
  return containers.map((c) => ({
    name: c.name,
    state: c.state,
    startedAt: c.startedAt ? c.startedAt.toISOString() : null,
    image: c.image,
    group: groupOf(c.name),
  }));
}

export function rollup(services: { state: string; group: ServiceGroup }[]): { group: ServiceGroup; status: GroupStatus }[] {
  return GROUPS.map((group) => {
    const members = services.filter((s) => s.group === group);
    if (members.length === 0) return { group, status: 'unknown' as const };
    const up = members.filter((s) => s.state === 'running').length;
    const status: GroupStatus = up === members.length ? 'up' : up === 0 ? 'down' : 'partial';
    return { group, status };
  });
}

type Raw = Record<string, unknown>;
const obj = (v: unknown): Raw => (v && typeof v === 'object' ? (v as Raw) : {});
const numOrNull = (v: unknown): number | null => {
  const n = typeof v === 'string' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
};

export function mapHost(raw: Raw) {
  const cpu = obj(raw.cpu);
  const mem = obj(raw.memory);
  return {
    cpuCores: numOrNull(cpu.cores),
    cpuUsagePercent: numOrNull(cpu.usage),
    memoryTotalBytes: numOrNull(mem.total),
    memoryUsagePercent: numOrNull(mem.usage),
    uptimeSec: numOrNull(raw.uptime),
  };
}

/** "66%" -> 66; anything unparseable -> null. */
export function parsePercent(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v !== 'string') return null;
  const m = /^\s*(\d+(?:\.\d+)?)\s*%?\s*$/.exec(v);
  return m ? Number(m[1]) : null;
}

export const SERVER_STATUS_MIN_INTERVAL_MS = 60_000;

/** Writes a ServerStatus row unless one was written within the last 60 s. */
export async function recordServerStatus(
  prisma: PrismaClient,
  now: Date,
  data: {
    mailcowReachable: boolean;
    mailcowVersion?: string | null;
    containers?: unknown;
    vmail?: unknown;
    host?: unknown;
    error?: string | null;
  },
): Promise<boolean> {
  const latest = await prisma.serverStatus.findFirst({ orderBy: { checkedAt: 'desc' }, select: { checkedAt: true } });
  if (latest && now.getTime() - latest.checkedAt.getTime() < SERVER_STATUS_MIN_INTERVAL_MS) return false;
  await prisma.serverStatus.create({
    data: {
      checkedAt: now,
      mailcowReachable: data.mailcowReachable,
      mailcowVersion: data.mailcowVersion ?? null,
      containers: (data.containers ?? undefined) as never,
      vmail: (data.vmail ?? undefined) as never,
      host: (data.host ?? undefined) as never,
      error: data.error ?? null,
    },
  });
  return true;
}

export type { MailcowService };
