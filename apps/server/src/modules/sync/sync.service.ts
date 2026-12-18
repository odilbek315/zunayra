import type { Domain, MailboxStatus, PrismaClient } from '@prisma/client';
import { AppError, notFound } from '../../lib/errors.js';
import { MIB } from '../../mailcow/mappers.js';
import type { MailcowService } from '../../mailcow/service.js';
import type { McActive, McAlias, McDomain, McMailbox } from '../../mailcow/types.js';

export interface SyncDeps {
  prisma: PrismaClient;
  mailcow: MailcowService;
  now?: () => Date;
  /** Receives unexpected (non-AppError) per-domain failures in syncAllDomains. */
  logger?: { error: (obj: object, msg: string) => void };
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

const toMiB = (bytes: number) => Math.round(bytes / MIB);

const STATUS_BY_ACTIVE: Record<McActive, MailboxStatus> = { 0: 'DISABLED', 1: 'ACTIVE', 2: 'LOGIN_DISABLED' };

const sameTime = (a: Date | null, b: Date | null) => (a?.getTime() ?? null) === (b?.getTime() ?? null);

/**
 * Mailcow is the source of truth for mail fields. Local rows missing in Mailcow become
 * ORPHANED (never deleted, never pushed back); Mailcow objects missing locally are created.
 * The domain is marked SYNCED only after everything under it succeeded; any failure marks
 * it FAILED with a sanitized lastSyncError and is rethrown.
 */
export async function syncDomain(deps: SyncDeps, domainId: string): Promise<SyncReport> {
  const domain = await deps.prisma.domain.findUnique({ where: { id: domainId } });
  if (!domain) throw notFound('Domain not found');
  const report = emptyReport();
  try {
    await syncOne(deps, domain, await deps.mailcow.getDomain(domain.name), report);
  } catch (e) {
    await markFailed(deps, domain.id, e);
    throw e;
  }
  return report;
}

/** Syncs every local domain; Mailcow domains unknown locally are reported, not imported (they need an org). */
export async function syncAllDomains(deps: SyncDeps): Promise<SyncReport> {
  const remote = await deps.mailcow.listDomains();
  const byName = new Map(remote.map((d) => [d.name.toLowerCase(), d]));
  const locals = await deps.prisma.domain.findMany({ orderBy: { name: 'asc' } });
  const report = emptyReport();
  for (const d of locals) {
    // Counts of rows already written before a failure stay in the report.
    try {
      await syncOne(deps, d, byName.get(d.name) ?? null, report);
    } catch (e) {
      if (!(e instanceof AppError)) deps.logger?.error({ err: e, domain: d.name }, 'domain sync failed');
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
  // AppError/MailcowError messages are public-safe; anything else (DB errors) is not exposed.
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

async function syncOne(deps: SyncDeps, domain: Domain, mc: McDomain | null, report: SyncReport): Promise<void> {
  const { prisma } = deps;
  const now = (deps.now ?? (() => new Date()))();

  if (!mc) {
    // Mailcow removed the domain, so nothing under it exists there any more.
    report.mailboxes.orphaned += (
      await prisma.mailbox.updateMany({ where: { domainId: domain.id, syncStatus: { not: 'ORPHANED' } }, data: { syncStatus: 'ORPHANED', lastSyncedAt: now } })
    ).count;
    report.aliases.orphaned += (
      await prisma.mailAlias.updateMany({ where: { domainId: domain.id, syncStatus: { not: 'ORPHANED' } }, data: { syncStatus: 'ORPHANED', lastSyncedAt: now } })
    ).count;
    if (domain.syncStatus !== 'ORPHANED') {
      await prisma.domain.update({ where: { id: domain.id }, data: { syncStatus: 'ORPHANED', lastSyncedAt: now } });
      report.domains.orphaned++;
    }
    return;
  }

  const [boxes, aliases] = await Promise.all([deps.mailcow.listMailboxes(domain.name), deps.mailcow.listAliases(domain.name)]);
  await syncMailboxes(prisma, domain.id, boxes, now, report);
  await syncAliases(prisma, domain.id, aliases, now, report);

  // Last: SYNCED means everything under the domain made it.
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
      local.status !== data.status ||
      !sameTime(local.mailcowCreatedAt, data.mailcowCreatedAt) ||
      local.syncStatus !== 'SYNCED' ||
      local.lastSyncError !== null;
    // usedBytes/messageCount are still written, but usage drift alone is not a change.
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
  // mailcowId is globally unique and survives an address change in Mailcow, so the
  // lookup also covers rows holding one of these ids under another domain.
  const ids = aliases.map((a) => a.id);
  const locals = await prisma.mailAlias.findMany({ where: { OR: [{ domainId }, { mailcowId: { in: ids } }] } });
  const byAddress = new Map(locals.map((a) => [a.address, a]));
  const byId = new Map(locals.filter((a) => a.mailcowId !== null).map((a) => [a.mailcowId!, a]));
  const handled = new Set<string>();

  // Group-backed aliases (groupId set) are synced like any other; they are read-only elsewhere.
  for (const a of aliases) {
    const address = a.address.toLowerCase();
    const idRow = byId.get(a.id);
    const addrRow = byAddress.get(address);
    let local = idRow ?? addrRow;

    if (idRow && addrRow && idRow.id !== addrRow.id) {
      // Another row already owns the new address (it may back a distribution list): keep it,
      // and retire the stale holder of this id so the unique mailcowId is free.
      await prisma.mailAlias.update({ where: { id: idRow.id }, data: { mailcowId: null, syncStatus: 'ORPHANED', lastSyncedAt: now } });
      if (idRow.syncStatus !== 'ORPHANED' && !handled.has(idRow.id)) report.aliases.orphaned++;
      byId.delete(a.id);
      idRow.mailcowId = null;
      idRow.syncStatus = 'ORPHANED';
      handled.add(idRow.id);
      local = addrRow;
    }

    const data = {
      address,
      domainId,
      goto: a.goto,
      isActive: a.active,
      mailcowId: a.id,
      syncStatus: 'SYNCED' as const,
      lastSyncError: null,
      lastSyncedAt: now,
    };
    if (!local) {
      await prisma.mailAlias.upsert({ where: { address }, create: data, update: data });
      report.aliases.created++;
      continue;
    }
    const changed =
      local.address !== address ||
      local.domainId !== domainId ||
      local.goto.join(',') !== a.goto.join(',') ||
      local.isActive !== a.active ||
      local.mailcowId !== a.id ||
      local.syncStatus !== 'SYNCED' ||
      local.lastSyncError !== null;
    if (local.mailcowId !== null && local.mailcowId !== a.id) byId.delete(local.mailcowId);
    const updated = await prisma.mailAlias.update({ where: { id: local.id }, data });
    if (local.address !== address) byAddress.delete(local.address);
    byAddress.set(address, updated);
    byId.set(a.id, updated);
    handled.add(local.id);
    if (changed) report.aliases.updated++;
  }

  for (const a of locals) {
    if (a.domainId !== domainId || handled.has(a.id) || a.syncStatus === 'ORPHANED') continue;
    await prisma.mailAlias.update({ where: { id: a.id }, data: { syncStatus: 'ORPHANED', lastSyncedAt: now } });
    report.aliases.orphaned++;
  }
}
