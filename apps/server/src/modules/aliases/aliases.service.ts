import type { Domain, MailAlias, Prisma, PrismaClient } from '@prisma/client';
import { AppError, conflict, notFound } from '../../lib/errors.js';
import { pageArgs, toPage, type Page } from '../../lib/pagination.js';
import { MailcowError } from '../../mailcow/errors.js';
import type { McAlias } from '../../mailcow/types.js';
import type { AuthUser } from '../auth/middleware.js';
import { domainScope, loadScopedDomain } from '../authz/scope.js';
import { LocalWriteError, requireMailcow, type DomainDeps } from '../domains/domains.service.js';
import type { ListAliasesQuery, UpdateAliasInput } from './aliases.schemas.js';

export { LocalWriteError };

export const CREATE_LOCAL_FAILED = 'Created in Mailcow but not saved locally; run sync';
export const UPDATE_LOCAL_FAILED = 'Updated in Mailcow but not saved locally; run sync';
export const DELETE_LOCAL_FAILED = 'Deleted in Mailcow but not removed locally; run sync';
export const GROUP_MANAGED = 'Managed by a Mailcow mailbox group';
export const EDIT_VIA_DL = 'Edit via distribution list';

export const now = (deps: DomainDeps) => (deps.now ?? (() => new Date()))();

export type AliasWithDomain = MailAlias & { domain: Domain; distributionList?: { id: string } | null };

export interface AliasView {
  id: string;
  address: string;
  domain: { id: string; name: string };
  goto: string[];
  isActive: boolean;
  publicComment: string | null;
  syncStatus: MailAlias['syncStatus'];
  distributionListId: string | null;
  createdAt: Date;
  managedByGroup?: boolean;
}

export function toView(a: AliasWithDomain): AliasView {
  return {
    id: a.id,
    address: a.address,
    domain: { id: a.domain.id, name: a.domain.name },
    goto: a.goto,
    isActive: a.isActive,
    publicComment: a.publicComment,
    syncStatus: a.syncStatus,
    distributionListId: a.distributionList?.id ?? null,
    createdAt: a.createdAt,
  };
}

export async function listAliases(deps: DomainDeps, user: AuthUser, q: ListAliasesQuery): Promise<Page<AliasView>> {
  const filters: Prisma.MailAliasWhereInput[] = [{ domain: await domainScope(deps.prisma, user) }];
  if (q.domainId) filters.push({ domainId: q.domainId });
  if (q.search) filters.push({ address: { contains: q.search, mode: 'insensitive' } });
  const where: Prisma.MailAliasWhereInput = { AND: filters };
  const [rows, total] = await Promise.all([
    deps.prisma.mailAlias.findMany({
      where,
      orderBy: { address: 'asc' },
      include: { domain: true, distributionList: { select: { id: true } } },
      ...pageArgs(q),
    }),
    deps.prisma.mailAlias.count({ where }),
  ]);
  return toPage(rows.map(toView), total, q);
}

/** An alias's scope is its domain's scope; anything outside it is a 404. */
export async function loadScopedAlias(prisma: PrismaClient, user: AuthUser, id: string): Promise<AliasWithDomain> {
  const a = await prisma.mailAlias.findUnique({ where: { id }, include: { distributionList: { select: { id: true } } } });
  if (!a) throw notFound('Alias not found');
  try {
    const domain = await loadScopedDomain(prisma, user, a.domainId);
    return { ...a, domain };
  } catch {
    throw notFound('Alias not found');
  }
}

const liveKey = (a: MailAlias): number | string => a.mailcowId ?? a.address;

/** Live Mailcow read; Mailcow trouble degrades to null (unknown). */
async function tryLive(deps: DomainDeps, a: MailAlias): Promise<McAlias | null> {
  if (!deps.mailcow) return null;
  try {
    return await deps.mailcow.getAlias(liveKey(a));
  } catch (e) {
    if (e instanceof MailcowError) return null;
    throw e;
  }
}

export async function getAliasDetail(deps: DomainDeps, a: AliasWithDomain): Promise<AliasView> {
  const live = await tryLive(deps, a);
  return live ? { ...toView(a), managedByGroup: live.groupId != null } : toView(a);
}

/** Group-managed aliases are read-only. Mailcow errors here surface (a write is about to follow). */
export async function assertNotGroupManaged(deps: DomainDeps, a: MailAlias): Promise<void> {
  const live = await requireMailcow(deps).getAlias(liveKey(a));
  if (live && live.groupId != null) throw conflict(GROUP_MANAGED);
}

function badAddress(message: string): AppError {
  return new AppError('VALIDATION_ERROR', 'Validation failed', { body: [{ path: 'address', message }] });
}

/** All local pre-checks for a new alias address; run BEFORE calling Mailcow. */
export async function assertAddressAvailable(prisma: PrismaClient, domain: Domain, address: string): Promise<void> {
  if (!domain.isActive) throw conflict('Domain is not active');
  if (!address.endsWith(`@${domain.name}`)) throw badAddress('Address must belong to the selected domain');
  if ((await prisma.mailbox.findUnique({ where: { address } })) || (await prisma.mailAlias.findUnique({ where: { address } }))) {
    throw conflict('Address already exists');
  }
  if ((await prisma.mailAlias.count({ where: { domainId: domain.id } })) >= domain.maxAliases) throw conflict('Alias limit reached');
}

const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));

/**
 * addAlias re-reads the alias and may throw after Mailcow already created it.
 * Adopt it only if a non-rejection error occurred and the existing alias has exactly the goto we sent.
 */
export async function addMailcowAlias(
  deps: DomainDeps,
  input: { address: string; goto: string[]; active: boolean; publicComment?: string },
): Promise<McAlias> {
  const mailcow = requireMailcow(deps);
  try {
    return await mailcow.addAlias(input);
  } catch (e) {
    if (!(e instanceof MailcowError) || e.mailcowCode === 'REJECTED') throw e;
    let existing: McAlias | null = null;
    try {
      existing = await mailcow.getAlias(input.address);
    } catch {
      existing = null;
    }
    if (existing && sameSet(existing.goto.map((g) => g.toLowerCase()), input.goto)) return existing;
    throw e;
  }
}

export async function createAlias(
  deps: DomainDeps,
  domain: Domain,
  input: { address: string; goto: string[]; isActive: boolean; publicComment?: string },
): Promise<AliasWithDomain> {
  const { prisma } = deps;
  await assertAddressAvailable(prisma, domain, input.address);
  const mc = await addMailcowAlias(deps, {
    address: input.address,
    goto: input.goto,
    active: input.isActive,
    ...(input.publicComment !== undefined ? { publicComment: input.publicComment } : {}),
  });
  try {
    return await prisma.mailAlias.create({
      data: {
        address: input.address,
        domainId: domain.id,
        goto: input.goto,
        isActive: input.isActive,
        publicComment: input.publicComment ?? null,
        mailcowId: mc.id,
        syncStatus: 'SYNCED',
        lastSyncedAt: now(deps),
      },
      include: { domain: true, distributionList: { select: { id: true } } },
    });
  } catch (err) {
    throw new LocalWriteError(CREATE_LOCAL_FAILED, err);
  }
}

export function requireMailcowId(a: MailAlias): number {
  if (a.mailcowId == null) throw conflict('Alias is not synced with Mailcow; run sync');
  return a.mailcowId;
}

export async function updateAlias(deps: DomainDeps, a: AliasWithDomain, input: UpdateAliasInput): Promise<AliasWithDomain> {
  if (a.distributionList) throw conflict(EDIT_VIA_DL);
  const mailcowId = requireMailcowId(a);
  await assertNotGroupManaged(deps, a);
  await requireMailcow(deps).editAlias(mailcowId, {
    ...(input.goto !== undefined ? { goto: input.goto } : {}),
    ...(input.isActive !== undefined ? { active: input.isActive } : {}),
    ...(input.publicComment !== undefined ? { publicComment: input.publicComment } : {}),
  });
  try {
    return await deps.prisma.mailAlias.update({
      where: { id: a.id },
      data: {
        ...(input.goto !== undefined ? { goto: input.goto } : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        ...(input.publicComment !== undefined ? { publicComment: input.publicComment } : {}),
        syncStatus: 'SYNCED',
        lastSyncError: null,
        lastSyncedAt: now(deps),
      },
      include: { domain: true, distributionList: { select: { id: true } } },
    });
  } catch (err) {
    await deps.prisma.mailAlias
      .update({ where: { id: a.id }, data: { syncStatus: 'FAILED', lastSyncError: UPDATE_LOCAL_FAILED } })
      .catch(() => undefined);
    throw new LocalWriteError(UPDATE_LOCAL_FAILED, err);
  }
}

/** Delete in Mailcow; "already gone" counts as success so local cleanup can finish. */
export async function deleteMailcowAlias(deps: DomainDeps, a: MailAlias): Promise<void> {
  const mailcow = requireMailcow(deps);
  const id = requireMailcowId(a);
  try {
    await mailcow.deleteAlias(id);
  } catch (e) {
    let gone = false;
    try {
      gone = e instanceof MailcowError && (await mailcow.getAlias(id)) === null;
    } catch {
      gone = false;
    }
    if (!gone) throw e;
  }
}

export async function deleteAlias(deps: DomainDeps, a: AliasWithDomain, confirm: string | undefined): Promise<void> {
  if (a.distributionList) throw conflict(EDIT_VIA_DL);
  if (confirm !== a.address) throw new AppError('CONFIRMATION_REQUIRED', 'Type the alias address to confirm deletion');
  requireMailcowId(a);
  await assertNotGroupManaged(deps, a);
  await deleteMailcowAlias(deps, a);
  try {
    await deps.prisma.mailAlias.delete({ where: { id: a.id } });
  } catch (err) {
    throw new LocalWriteError(DELETE_LOCAL_FAILED, err);
  }
}
