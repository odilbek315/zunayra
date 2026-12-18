import type { Domain, Mailbox, MailboxStatus, Prisma, PrismaClient } from '@prisma/client';
import { AppError, conflict, notFound } from '../../lib/errors.js';
import { pageArgs, toPage, type Page } from '../../lib/pagination.js';
import { MailcowError } from '../../mailcow/errors.js';
import type { McActive, McMailbox } from '../../mailcow/types.js';
import type { AuthUser } from '../auth/middleware.js';
import { domainScope, loadScopedDomain } from '../authz/scope.js';
import { LocalWriteError, requireMailcow, type DomainDeps } from '../domains/domains.service.js';
import type { CreateMailboxInput, ListMailboxesQuery, UpdateMailboxInput } from './mailboxes.schemas.js';

export { LocalWriteError };

export const CREATE_LOCAL_FAILED = 'Created in Mailcow but not saved locally; run sync';
export const UPDATE_LOCAL_FAILED = 'Updated in Mailcow but not saved locally; run sync';
export const DELETE_LOCAL_FAILED = 'Deleted in Mailcow but not removed locally; run sync';
export const DELETE_NOTE = 'Mailbox deleted; all stored mail deleted';

const MIB = 1024 * 1024;
const now = (deps: DomainDeps) => (deps.now ?? (() => new Date()))();

export type MailboxWithDomain = Mailbox & { domain: Domain };

export interface MailboxView {
  id: string;
  address: string;
  displayName: string;
  domain: { id: string; name: string };
  quotaMiB: number;
  usedBytes: string;
  messageCount: number;
  status: MailboxStatus;
  createdAt: Date;
  syncStatus: Mailbox['syncStatus'];
}

export function toView(m: MailboxWithDomain): MailboxView {
  return {
    id: m.id,
    address: m.address,
    displayName: m.displayName,
    domain: { id: m.domain.id, name: m.domain.name },
    quotaMiB: m.quotaMiB,
    usedBytes: m.usedBytes.toString(),
    messageCount: m.messageCount,
    status: m.status,
    createdAt: m.mailcowCreatedAt ?? m.createdAt,
    syncStatus: m.syncStatus,
  };
}

export const ACTIVE_BY_STATUS: Record<MailboxStatus, McActive> = { ACTIVE: 1, DISABLED: 0, LOGIN_DISABLED: 2 };
const statusOf = (a: McActive): MailboxStatus => (a === 0 ? 'DISABLED' : a === 2 ? 'LOGIN_DISABLED' : 'ACTIVE');

export async function listMailboxes(deps: DomainDeps, user: AuthUser, q: ListMailboxesQuery): Promise<Page<MailboxView>> {
  const filters: Prisma.MailboxWhereInput[] = [{ domain: await domainScope(deps.prisma, user) }];
  if (q.domainId) filters.push({ domainId: q.domainId });
  if (q.status) filters.push({ status: q.status });
  if (q.search) {
    filters.push({
      OR: [
        { address: { contains: q.search, mode: 'insensitive' } },
        { displayName: { contains: q.search, mode: 'insensitive' } },
      ],
    });
  }
  const where: Prisma.MailboxWhereInput = { AND: filters };
  const [rows, total] = await Promise.all([
    deps.prisma.mailbox.findMany({ where, orderBy: { address: 'asc' }, include: { domain: true }, ...pageArgs(q) }),
    deps.prisma.mailbox.count({ where }),
  ]);
  return toPage(rows.map(toView), total, q);
}

/** A mailbox's scope is its domain's scope; anything outside it is a 404. */
export async function loadScopedMailbox(prisma: PrismaClient, user: AuthUser, id: string): Promise<MailboxWithDomain> {
  const m = await prisma.mailbox.findUnique({ where: { id } });
  if (!m) throw notFound('Mailbox not found');
  try {
    const domain = await loadScopedDomain(prisma, user, m.domainId);
    return { ...m, domain };
  } catch {
    throw notFound('Mailbox not found');
  }
}

/** Sum of local quotas in the domain, optionally excluding one mailbox. */
async function quotaSum(prisma: PrismaClient, domainId: string, excludeId?: string): Promise<number> {
  const r = await prisma.mailbox.aggregate({
    where: { domainId, ...(excludeId ? { id: { not: excludeId } } : {}) },
    _sum: { quotaMiB: true },
  });
  return r._sum.quotaMiB ?? 0;
}

function assertQuotaWithinMax(domain: Domain, quotaMiB: number): void {
  if (quotaMiB > domain.maxMailboxQuotaMiB) {
    throw new AppError('VALIDATION_ERROR', 'Validation failed', {
      body: [{ path: 'quotaMiB', message: `Must be at most ${domain.maxMailboxQuotaMiB} MiB for this domain` }],
    });
  }
}

export async function createMailbox(deps: DomainDeps, domain: Domain, input: CreateMailboxInput): Promise<MailboxWithDomain> {
  const { prisma } = deps;
  if (!domain.isActive) throw conflict('Domain is not active');
  const quotaMiB = input.quotaMiB ?? domain.defaultMailboxQuotaMiB;
  assertQuotaWithinMax(domain, quotaMiB);
  const address = `${input.localPart}@${domain.name}`;
  if ((await prisma.mailbox.findUnique({ where: { address } })) || (await prisma.mailAlias.findUnique({ where: { address } }))) {
    throw conflict('Address already exists');
  }
  if ((await prisma.mailbox.count({ where: { domainId: domain.id } })) >= domain.maxMailboxes) throw conflict('Mailbox limit reached');
  if ((await quotaSum(prisma, domain.id)) + quotaMiB > domain.totalQuotaMiB) throw conflict('Domain storage limit exceeded');

  const mailcow = requireMailcow(deps);
  await mailcow.addMailbox({
    localPart: input.localPart,
    domain: domain.name,
    name: input.displayName,
    password: input.password,
    quotaMiB,
    active: 1,
  });

  try {
    return await prisma.mailbox.create({
      data: {
        address,
        localPart: input.localPart,
        domainId: domain.id,
        displayName: input.displayName,
        quotaMiB,
        status: 'ACTIVE',
        syncStatus: 'SYNCED',
        lastSyncedAt: now(deps),
      },
      include: { domain: true },
    });
  } catch (err) {
    throw new LocalWriteError(CREATE_LOCAL_FAILED, err);
  }
}

export interface MailboxDetail extends MailboxView {
  mailcowStatus: 'ok' | 'missing' | 'unavailable';
  lastLogin: McMailbox['lastLogin'] | null;
  webmailUrl: string;
}

/** Local row refreshed from Mailcow when reachable; Mailcow trouble degrades to local data. */
export async function getMailboxDetail(deps: DomainDeps, m: MailboxWithDomain, webmailUrl: string): Promise<MailboxDetail> {
  const degraded = (mailcowStatus: 'missing' | 'unavailable'): MailboxDetail => ({
    ...toView(m),
    mailcowStatus,
    lastLogin: null,
    webmailUrl,
  });
  if (!deps.mailcow) return degraded('unavailable');
  let mc: McMailbox | null;
  try {
    mc = await deps.mailcow.getMailbox(m.address);
  } catch (e) {
    if (e instanceof MailcowError) return degraded('unavailable');
    throw e;
  }
  if (!mc) return degraded('missing');
  const updated = await deps.prisma.mailbox.update({
    where: { id: m.id },
    data: {
      usedBytes: BigInt(Math.max(0, Math.round(mc.usedBytes))),
      messageCount: mc.messages,
      status: statusOf(mc.active),
      lastSyncedAt: now(deps),
    },
    include: { domain: true },
  });
  return { ...toView(updated), mailcowStatus: 'ok', lastLogin: mc.lastLogin, webmailUrl };
}

/** Best-effort live used bytes; falls back to the local figure. */
async function currentUsedBytes(deps: DomainDeps, m: Mailbox): Promise<bigint> {
  if (!deps.mailcow) return m.usedBytes;
  try {
    const mc = await deps.mailcow.getMailbox(m.address);
    if (mc) return BigInt(Math.max(0, Math.round(mc.usedBytes)));
  } catch {
    // fall through to the local figure
  }
  return m.usedBytes;
}

/** Mailcow first, then the local row. A local failure after Mailcow success leaves the row FAILED. */
export async function updateMailbox(deps: DomainDeps, m: MailboxWithDomain, input: UpdateMailboxInput): Promise<MailboxWithDomain> {
  const { prisma } = deps;
  if (input.quotaMiB !== undefined && input.quotaMiB !== m.quotaMiB) {
    assertQuotaWithinMax(m.domain, input.quotaMiB);
    const used = await currentUsedBytes(deps, m);
    if (BigInt(input.quotaMiB) * BigInt(MIB) < used) {
      throw new AppError('CONFLICT', 'Quota cannot be lower than the space already used', {
        usedBytes: used.toString(),
        requestedQuotaMiB: input.quotaMiB,
      });
    }
    if ((await quotaSum(prisma, m.domainId, m.id)) + input.quotaMiB > m.domain.totalQuotaMiB) {
      throw conflict('Domain storage limit exceeded');
    }
  }
  const mailcow = requireMailcow(deps);
  await mailcow.editMailbox(m.address, {
    ...(input.displayName !== undefined ? { name: input.displayName } : {}),
    ...(input.quotaMiB !== undefined ? { quotaMiB: input.quotaMiB } : {}),
    ...(input.status !== undefined ? { active: ACTIVE_BY_STATUS[input.status] } : {}),
  });
  try {
    return await prisma.mailbox.update({
      where: { id: m.id },
      data: { ...input, syncStatus: 'SYNCED', lastSyncError: null, lastSyncedAt: now(deps) },
      include: { domain: true },
    });
  } catch (err) {
    await prisma.mailbox
      .update({ where: { id: m.id }, data: { syncStatus: 'FAILED', lastSyncError: UPDATE_LOCAL_FAILED } })
      .catch(() => undefined);
    throw new LocalWriteError(UPDATE_LOCAL_FAILED, err);
  }
}

export async function resetMailboxPassword(deps: DomainDeps, m: Mailbox, password: string): Promise<void> {
  await requireMailcow(deps).editMailbox(m.address, { password });
}

export async function deleteMailbox(deps: DomainDeps, m: Mailbox, confirm: string | undefined): Promise<void> {
  if (confirm !== m.address) throw new AppError('CONFIRMATION_REQUIRED', 'Type the mailbox address to confirm deletion');
  const mailcow = requireMailcow(deps);
  try {
    await mailcow.deleteMailbox(m.address);
  } catch (e) {
    // Already gone in Mailcow: finish the local cleanup. Anything else is a real failure.
    let gone = false;
    try {
      gone = e instanceof MailcowError && (await mailcow.getMailbox(m.address)) === null;
    } catch {
      gone = false;
    }
    if (!gone) throw e;
  }
  try {
    await deps.prisma.$transaction(async (tx) => {
      // Mailcow already removes aliases that pointed only at this mailbox; fix up the local copies.
      const aliases = await tx.mailAlias.findMany({ where: { goto: { has: m.address } } });
      for (const a of aliases) {
        const goto = a.goto.filter((g) => g.toLowerCase() !== m.address);
        await tx.mailAlias.update({
          where: { id: a.id },
          data: goto.length > 0 ? { goto } : { goto, syncStatus: 'ORPHANED' },
        });
      }
      await tx.mailbox.delete({ where: { id: m.id } });
    });
  } catch (err) {
    throw new LocalWriteError(DELETE_LOCAL_FAILED, err);
  }
}
