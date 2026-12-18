import type { Domain, MailboxStatus, Prisma, PrismaClient } from '@prisma/client';
import { AppError, notFound } from '../../lib/errors.js';
import { MIB } from '../../mailcow/mappers.js';
import type { MailcowService } from '../../mailcow/service.js';
import type { McActive, McAlias, McDomain, McMailbox } from '../../mailcow/types.js';

export interface SyncDeps {
  prisma: PrismaClient;
  mailcow: MailcowService;
  now?: () => Date;
}

export interface SyncReport {
  domains: { updated: number; orphaned: number };
  mailboxes: { created: number; updated: number; orphaned: number };
  aliases: { created: number; updated: number; orphaned: number };
  errors: string[];
}

export const emptyReport = (): SyncReport => ({
  domains: { updated: 0, orphaned: 0 },
  mailboxes: { created: 0, updated: 0, orphaned: 0 },
  aliases: { created: 0, updated: 0, orphaned: 0 },
  errors: [],
});

function merge(into: SyncReport, r: SyncReport): void {
  into.domains.updated += r.domains.updated;
  into.domains.orphaned += r.domains.orphaned;
  for (const k of ['mailboxes', 'aliases'] as const) {
    into[k].created += r[k].created;
    into[k].updated += r[k].updated;
    into[k].orphaned += r[k].orphaned;
  }
  into.errors.push(...r.errors);
}

const toMiB = (bytes: number) => Math.round(bytes / MIB);

const STATUS_BY_ACTIVE: Record<McActive, MailboxStatus> = { 0: 'DISABLED', 1: 'ACTIVE', 2: 'LOGIN_DISABLED' };

const sameTime = (a: Date | null, b: Date | null) => (a?.getTime() ?? null) === (b?.getTime() ?? null);

/**
 * Mailcow is the source of truth for mail fields. Local rows missing in Mailcow become
 * ORPHANED (never deleted, never pushed back); Mailcow objects missing locally are created.
 */
export async function syncDomain(deps: SyncDeps, domainId: string): Promise<SyncReport> {
  const domain = await deps.prisma.domain.findUnique({ where: { id: domainId } });
  if (!domain) throw notFound('Domain not found');
  let mc: McDomain | null;
  try {
    mc = await deps.mailcow.getDomain(domain.name);
  } catch (e) {
    await markFailed(deps, domain.id, e);
    throw e;
  }
  return syncOne(deps, domain, mc);
}

/** Syncs every local domain; Mailcow domains unknown locally are reported, not imported (they need an org). */
export async function syncAllDomains(deps: SyncDeps): Promise<SyncReport> {
  const remote = await deps.mailcow.listDomains();
  const byName = new Map(remote.map((d) => [d.name.toLowerCase(), d]));
  const locals = await deps.prisma.domain.findMany({ orderBy: { name: 'asc' } });
  const report = emptyReport();
  for (const d of locals) {
    try {
      merge(report, await syncOne(deps, d, byName.get(d.name) ?? null));
    } catch (e) {
      await markFailed(deps, d.id, e);
      report.errors.push(`${d.name}: ${errorText(e)}`);
    }
  }
  const known = new Set(locals.map((d) => d.name));
  for (const name of [...byName.keys()].sort()) {
    if (!known.has(name)) report.errors.push(`unassigned domain ${name}`);
  }
  return report;
}

function errorText(e: unknown): string {
  // AppError/MailcowError messages are public-safe; anything else is not exposed.
  return e instanceof AppError ? e.message : 'sync failed';
}

async function markFailed(deps: SyncDeps, domainId: string, e: unknown): Promise<void> {
  try {
    await deps.prisma.domain.update({
      where: { id: domainId },
      data: { syncStatus: 'FAILED', lastSyncError: errorText(e) },
    });
  } catch {
    // best effort: the original error is what matters
  }
}

async function syncOne(deps: SyncDeps, domain: Domain, mc: McDomain | null): Promise<SyncReport> {
  const { prisma } = deps;
  const now = (deps.now ?? (() => new Date()))();
  const report = emptyReport();

  if (!mc) {
    if (domain.syncStatus !== 'ORPHANED') {
      await prisma.domain.update({ where: { id: domain.id }, data: { syncStatus: 'ORPHANED', lastSyncedAt: now } });
      report.domains.orphaned++;
    }
    // Mailcow removed the domain, so nothing under it exists there any more.
    report.mailboxes.orphaned += (
      await prisma.mailbox.updateMany({ where: { domainId: domain.id, syncStatus: { not: 'ORPHANED' } }, data: { syncStatus: 'ORPHANED', lastSyncedAt: now } })
    ).count;
    report.aliases.orphaned += (
      await prisma.mailAlias.updateMany({ where: { domainId: domain.id, syncStatus: { not: 'ORPHANED' } }, data: { syncStatus: 'ORPHANED', lastSyncedAt: now } })
    ).count;
    return report;
  }

  const [boxes, aliases] = await Promise.all([deps.mailcow.listMailboxes(domain.name), deps.mailcow.listAliases(domain.name)]);

  const fields = {
    isActive: mc.active,
    maxMailboxes: mc.maxMailboxes,
    maxAliases: mc.maxAliases,
    totalQuotaMiB: toMiB(mc.maxQuotaBytes),
    defaultMailboxQuotaMiB: toMiB(mc.defaultMailboxQuotaBytes),
    maxMailboxQuotaMiB: toMiB(mc.maxMailboxQuotaBytes),
  };
  const changed =
    domain.syncStatus !== 'SYNCED' ||
    domain.lastSyncError !== null ||
    (Object.keys(fields) as (keyof typeof fields)[]).some((k) => domain[k] !== fields[k]);
  await prisma.domain.update({
    where: { id: domain.id },
    data: { ...fields, syncStatus: 'SYNCED', lastSyncError: null, lastSyncedAt: now },
  });
  if (changed) report.domains.updated++;

  await syncMailboxes(prisma, domain.id, boxes, now, report);
  await syncAliases(prisma, domain.id, aliases, now, report);
  return report;
}

async function syncMailboxes(prisma: PrismaClient, domainId: string, boxes: McMailbox[], now: Date, report: SyncReport) {
  const locals = await prisma.mailbox.findMany({ where: { domainId } });
  const byAddress = new Map(locals.map((m) => [m.address, m]));
  const seen = new Set<string>();

  for (const b of boxes) {
    const address = b.address.toLowerCase();
    seen.add(address);
    const data = {
      localPart: b.localPart.toLowerCase(),
      domainId,
      displayName: b.name,
      quotaMiB: toMiB(b.quotaBytes),
      usedBytes: BigInt(Math.round(b.usedBytes)),
      messageCount: b.messages,
      status: STATUS_BY_ACTIVE[b.active],
      mailcowCreatedAt: b.createdAt,
      syncStatus: 'SYNCED' as const,
      lastSyncError: null,
      lastSyncedAt: now,
    };
    const local = byAddress.get(address);
    if (!local) {
      // upsert by the unique address: never duplicate a row that raced in.
      await prisma.mailbox.upsert({ where: { address }, create: { address, ...data }, update: data });
      report.mailboxes.created++;
      continue;
    }
    const changed =
      local.localPart !== data.localPart ||
      local.displayName !== data.displayName ||
      local.quotaMiB !== data.quotaMiB ||
      local.usedBytes !== data.usedBytes ||
      local.messageCount !== data.messageCount ||
      local.status !== data.status ||
      !sameTime(local.mailcowCreatedAt, data.mailcowCreatedAt) ||
      local.syncStatus !== 'SYNCED' ||
      local.lastSyncError !== null;
    await prisma.mailbox.update({ where: { id: local.id }, data });
    if (changed) report.mailboxes.updated++;
  }

  for (const m of locals) {
    if (seen.has(m.address) || m.syncStatus === 'ORPHANED') continue;
    await prisma.mailbox.update({ where: { id: m.id }, data: { syncStatus: 'ORPHANED', lastSyncedAt: now } });
    report.mailboxes.orphaned++;
  }
}

async function syncAliases(prisma: PrismaClient, domainId: string, aliases: McAlias[], now: Date, report: SyncReport) {
  const locals = await prisma.mailAlias.findMany({ where: { domainId } });
  const byAddress = new Map(locals.map((a) => [a.address, a]));
  const seen = new Set<string>();

  // Group-backed aliases (groupId set) are synced like any other; they are read-only elsewhere.
  for (const a of aliases) {
    const address = a.address.toLowerCase();
    seen.add(address);
    const data: Prisma.MailAliasUncheckedUpdateInput & { goto: string[] } = {
      domainId,
      goto: a.goto,
      isActive: a.active,
      mailcowId: a.id,
      syncStatus: 'SYNCED',
      lastSyncError: null,
      lastSyncedAt: now,
    };
    const local = byAddress.get(address);
    if (!local) {
      await prisma.mailAlias.upsert({
        where: { address },
        create: { address, domainId, goto: a.goto, isActive: a.active, mailcowId: a.id, syncStatus: 'SYNCED', lastSyncedAt: now },
        update: data,
      });
      report.aliases.created++;
      continue;
    }
    const changed =
      local.goto.join(',') !== a.goto.join(',') ||
      local.isActive !== a.active ||
      local.mailcowId !== a.id ||
      local.syncStatus !== 'SYNCED' ||
      local.lastSyncError !== null;
    await prisma.mailAlias.update({ where: { id: local.id }, data });
    if (changed) report.aliases.updated++;
  }

  for (const a of locals) {
    if (seen.has(a.address) || a.syncStatus === 'ORPHANED') continue;
    await prisma.mailAlias.update({ where: { id: a.id }, data: { syncStatus: 'ORPHANED', lastSyncedAt: now } });
    report.aliases.orphaned++;
  }
}
