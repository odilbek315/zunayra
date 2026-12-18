import type { Domain, Prisma, PrismaClient } from '@prisma/client';
import { AppError, conflict, forbidden, notFound } from '../../lib/errors.js';
import { pageArgs, toPage, type Page } from '../../lib/pagination.js';
import { MailcowError } from '../../mailcow/errors.js';
import type { MailcowService } from '../../mailcow/service.js';
import type { AuthUser } from '../auth/middleware.js';
import { domainScope } from '../authz/scope.js';
import {
  QUOTA_MESSAGE,
  quotasConsistent,
  type CreateDomainInput,
  type ListDomainsQuery,
  type UpdateDomainInput,
} from './domains.schemas.js';

export interface DomainDeps {
  prisma: PrismaClient;
  mailcow?: MailcowService;
  now?: () => Date;
}

export type DomainListItem = Domain & { mailboxCount: number; aliasCount: number };

export const CREATE_LOCAL_FAILED = 'Created in Mailcow but not saved locally; run sync';
export const UPDATE_LOCAL_FAILED = 'Updated in Mailcow but not saved locally; run sync';
export const DELETE_LOCAL_FAILED = 'Deleted in Mailcow but not removed locally; run sync';

/** Thrown when Mailcow accepted a write but the local DB write failed afterwards. */
export class LocalWriteError extends AppError {
  constructor(
    message: string,
    readonly localCause: unknown,
  ) {
    super('INTERNAL', message);
    this.name = 'LocalWriteError';
  }
}

export function requireMailcow(deps: DomainDeps): MailcowService {
  if (!deps.mailcow) throw new AppError('MAILCOW_UNAVAILABLE', 'Mail server is temporarily unavailable');
  return deps.mailcow;
}

const now = (deps: DomainDeps) => (deps.now ?? (() => new Date()))();

export async function listDomains(deps: DomainDeps, user: AuthUser, q: ListDomainsQuery): Promise<Page<DomainListItem>> {
  const filters: Prisma.DomainWhereInput[] = [await domainScope(deps.prisma, user)];
  if (q.search) filters.push({ name: { contains: q.search.toLowerCase(), mode: 'insensitive' } });
  if (q.isActive !== undefined) filters.push({ isActive: q.isActive });
  if (q.organizationId && user.role === 'SUPER_ADMIN') filters.push({ organizationId: q.organizationId });
  const where: Prisma.DomainWhereInput = { AND: filters };
  const [rows, total] = await Promise.all([
    deps.prisma.domain.findMany({
      where,
      orderBy: { name: 'asc' },
      include: { _count: { select: { mailboxes: true, aliases: true } } },
      ...pageArgs(q),
    }),
    deps.prisma.domain.count({ where }),
  ]);
  const items = rows.map(({ _count, ...d }) => ({ ...d, mailboxCount: _count.mailboxes, aliasCount: _count.aliases }));
  return toPage(items, total, q);
}

/** SUPER_ADMIN may pick any existing org (default: own); everyone else is forced to their own org. */
export async function resolveOrganizationId(prisma: PrismaClient, user: AuthUser, requested?: string): Promise<string> {
  if (user.role === 'SUPER_ADMIN' && requested) {
    const org = await prisma.organization.findUnique({ where: { id: requested } });
    if (!org) throw notFound('Organization not found');
    return org.id;
  }
  if (!user.organizationId) {
    if (user.role === 'SUPER_ADMIN') throw new AppError('VALIDATION_ERROR', 'organizationId is required');
    throw forbidden('You do not belong to an organization');
  }
  return user.organizationId;
}

/**
 * validate (schema) -> local uniqueness -> Mailcow add -> local row (SYNCED).
 * A Mailcow REJECTED that still left the domain behind (e.g. domain_added + a DKIM
 * danger) counts as created, and the rejected message keys come back as warnings.
 */
export async function createDomain(
  deps: DomainDeps,
  user: AuthUser,
  input: CreateDomainInput,
  organizationId: string,
): Promise<{ domain: Domain; warnings: string[] }> {
  const { prisma } = deps;
  if (await prisma.domain.findUnique({ where: { name: input.name } })) throw conflict('Domain already exists');
  const mailcow = requireMailcow(deps);

  const warnings: string[] = [];
  try {
    await mailcow.addDomain({
      name: input.name,
      description: input.description,
      active: true,
      maxMailboxes: input.maxMailboxes,
      maxAliases: input.maxAliases,
      totalQuotaMiB: input.totalQuotaMiB,
      defaultMailboxQuotaMiB: input.defaultMailboxQuotaMiB,
      maxMailboxQuotaMiB: input.maxMailboxQuotaMiB,
    });
  } catch (e) {
    // "already exists" is a real conflict: never adopt a domain we did not create.
    if (!(e instanceof MailcowError) || e.mailcowCode !== 'REJECTED' || e.code === 'CONFLICT') throw e;
    let exists = false;
    try {
      exists = (await mailcow.getDomain(input.name)) !== null;
    } catch {
      throw e;
    }
    if (!exists) throw e;
    warnings.push(e.mailcowMessage ?? 'mailcow_rejected');
  }

  try {
    const domain = await prisma.domain.create({
      data: {
        name: input.name,
        organizationId,
        description: input.description ?? null,
        isActive: true,
        maxMailboxes: input.maxMailboxes,
        maxAliases: input.maxAliases,
        totalQuotaMiB: input.totalQuotaMiB,
        defaultMailboxQuotaMiB: input.defaultMailboxQuotaMiB,
        maxMailboxQuotaMiB: input.maxMailboxQuotaMiB,
        syncStatus: 'SYNCED',
        lastSyncedAt: now(deps),
        // An ADMIN only sees domains they are a member of (same as addCreatorAsMember), in one atomic write.
        ...(user.role === 'ADMIN' ? { members: { create: { userId: user.id } } } : {}),
      },
    });
    return { domain, warnings };
  } catch (err) {
    throw new LocalWriteError(CREATE_LOCAL_FAILED, err);
  }
}

export interface DomainDetail extends DomainListItem {
  mailcowStatus: 'ok' | 'missing' | 'unavailable';
  mailcow: { active: boolean; usedBytes: string; mailboxCount: number; aliasCount: number } | null;
}

/** Local row + live Mailcow numbers. Mailcow trouble degrades to local data, never a 503. */
export async function getDomainDetail(deps: DomainDeps, domain: Domain): Promise<DomainDetail> {
  const [mailboxCount, aliasCount] = await Promise.all([
    deps.prisma.mailbox.count({ where: { domainId: domain.id } }),
    deps.prisma.mailAlias.count({ where: { domainId: domain.id } }),
  ]);
  const base = { ...domain, mailboxCount, aliasCount };
  if (!deps.mailcow) return { ...base, mailcowStatus: 'unavailable', mailcow: null };
  try {
    const mc = await deps.mailcow.getDomain(domain.name);
    if (!mc) return { ...base, mailcowStatus: 'missing', mailcow: null };
    return {
      ...base,
      mailcowStatus: 'ok',
      mailcow: { active: mc.active, usedBytes: BigInt(Math.max(0, Math.round(mc.usedBytes))).toString(), mailboxCount: mc.mailboxCount, aliasCount: mc.aliasCount },
    };
  } catch (e) {
    if (e instanceof MailcowError) return { ...base, mailcowStatus: 'unavailable', mailcow: null };
    throw e;
  }
}

/** Mailcow first, then the local row. A local failure after Mailcow success leaves the row FAILED. */
export async function updateDomain(deps: DomainDeps, domain: Domain, input: UpdateDomainInput): Promise<Domain> {
  const merged = {
    defaultMailboxQuotaMiB: input.defaultMailboxQuotaMiB ?? domain.defaultMailboxQuotaMiB,
    maxMailboxQuotaMiB: input.maxMailboxQuotaMiB ?? domain.maxMailboxQuotaMiB,
    totalQuotaMiB: input.totalQuotaMiB ?? domain.totalQuotaMiB,
  };
  if (!quotasConsistent(merged)) throw new AppError('VALIDATION_ERROR', QUOTA_MESSAGE);
  const mailcow = requireMailcow(deps);

  const { isActive, ...rest } = input;
  await mailcow.editDomain(domain.name, { ...rest, ...(isActive !== undefined ? { active: isActive } : {}) });

  try {
    return await deps.prisma.domain.update({
      where: { id: domain.id },
      data: { ...input, syncStatus: 'SYNCED', lastSyncError: null, lastSyncedAt: now(deps) },
    });
  } catch (err) {
    await deps.prisma.domain
      .update({ where: { id: domain.id }, data: { syncStatus: 'FAILED', lastSyncError: UPDATE_LOCAL_FAILED } })
      .catch(() => undefined);
    throw new LocalWriteError(UPDATE_LOCAL_FAILED, err);
  }
}

export async function deleteDomain(deps: DomainDeps, domain: Domain, confirm: string | undefined): Promise<void> {
  if (confirm !== domain.name) {
    throw new AppError('CONFIRMATION_REQUIRED', 'Type the domain name to confirm deletion');
  }
  const mailboxCount = await deps.prisma.mailbox.count({ where: { domainId: domain.id } });
  if (mailboxCount > 0) {
    throw new AppError(
      'CONFLICT',
      'Domain still has mailboxes: delete or move mailboxes first; this would destroy their mail',
      { mailboxCount },
    );
  }
  const mailcow = requireMailcow(deps);
  try {
    await mailcow.deleteDomain(domain.name);
  } catch (e) {
    // Already gone in Mailcow: finish the local cleanup.
    if (!(e instanceof MailcowError && e.mailcowMessage === 'domain_not_found')) throw e;
  }
  try {
    await deps.prisma.$transaction([
      deps.prisma.distributionList.deleteMany({ where: { domainId: domain.id } }),
      deps.prisma.mailAlias.deleteMany({ where: { domainId: domain.id } }),
      deps.prisma.domain.delete({ where: { id: domain.id } }),
    ]);
  } catch (err) {
    // The row stays; a sync will mark it ORPHANED.
    throw new LocalWriteError(DELETE_LOCAL_FAILED, err);
  }
}
