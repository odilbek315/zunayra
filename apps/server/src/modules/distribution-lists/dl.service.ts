import type { Domain, DistributionList, MailAlias, Prisma, PrismaClient } from '@prisma/client';
import { AppError, conflict, notFound } from '../../lib/errors.js';
import { pageArgs, toPage, type Page } from '../../lib/pagination.js';
import type { AuthUser } from '../auth/middleware.js';
import { domainScope, loadScopedDomain } from '../authz/scope.js';
import { requireMailcow, type DomainDeps } from '../domains/domains.service.js';
import {
  CREATE_LOCAL_FAILED,
  DELETE_LOCAL_FAILED,
  LocalWriteError,
  UPDATE_LOCAL_FAILED,
  addMailcowAlias,
  assertAddressAvailable,
  assertNotGroupManaged,
  deleteMailcowAlias,
  now,
  requireMailcowId,
} from '../aliases/aliases.service.js';
import type { CreateDlInput, ListDlQuery, MembersInput, UpdateDlInput } from './dl.schemas.js';

export { LocalWriteError };

export type DlFull = DistributionList & { alias: MailAlias; domain: Domain };

export interface DlView {
  id: string;
  name: string;
  description: string | null;
  address: string;
  domain: { id: string; name: string };
  members: string[];
  memberCount: number;
  isActive: boolean;
  syncStatus: MailAlias['syncStatus'];
  createdAt: Date;
}

export function toView(d: DlFull): DlView {
  return {
    id: d.id,
    name: d.name,
    description: d.description,
    address: d.alias.address,
    domain: { id: d.domain.id, name: d.domain.name },
    members: d.alias.goto,
    memberCount: d.alias.goto.length,
    isActive: d.alias.isActive,
    syncStatus: d.alias.syncStatus,
    createdAt: d.createdAt,
  };
}

const include = { alias: true, domain: true } as const;

export async function listDls(deps: DomainDeps, user: AuthUser, q: ListDlQuery): Promise<Page<DlView>> {
  const filters: Prisma.DistributionListWhereInput[] = [{ domain: await domainScope(deps.prisma, user) }];
  if (q.domainId) filters.push({ domainId: q.domainId });
  if (q.search) {
    filters.push({
      OR: [
        { name: { contains: q.search, mode: 'insensitive' } },
        { alias: { address: { contains: q.search, mode: 'insensitive' } } },
      ],
    });
  }
  const where: Prisma.DistributionListWhereInput = { AND: filters };
  const [rows, total] = await Promise.all([
    deps.prisma.distributionList.findMany({ where, orderBy: { name: 'asc' }, include, ...pageArgs(q) }),
    deps.prisma.distributionList.count({ where }),
  ]);
  return toPage(rows.map(toView), total, q);
}

export async function loadScopedDl(prisma: PrismaClient, user: AuthUser, id: string): Promise<DlFull> {
  const d = await prisma.distributionList.findUnique({ where: { id }, include: { alias: true } });
  if (!d) throw notFound('Distribution list not found');
  try {
    const domain = await loadScopedDomain(prisma, user, d.domainId);
    return { ...d, domain };
  } catch {
    throw notFound('Distribution list not found');
  }
}

async function assertNameFree(prisma: PrismaClient, domainId: string, name: string, excludeId?: string): Promise<void> {
  const clash = await prisma.distributionList.findFirst({
    where: { domainId, name, ...(excludeId ? { id: { not: excludeId } } : {}) },
  });
  if (clash) throw conflict('A distribution list with this name already exists');
}

export async function createDl(deps: DomainDeps, domain: Domain, input: CreateDlInput): Promise<DlFull> {
  const { prisma } = deps;
  await assertNameFree(prisma, domain.id, input.name);
  await assertAddressAvailable(prisma, domain, input.address);
  const mc = await addMailcowAlias(deps, { address: input.address, goto: input.members, active: true });
  try {
    return await prisma.$transaction(async (tx) => {
      const alias = await tx.mailAlias.create({
        data: {
          address: input.address,
          domainId: domain.id,
          goto: input.members,
          isActive: true,
          mailcowId: mc.id,
          syncStatus: 'SYNCED',
          lastSyncedAt: now(deps),
        },
      });
      const dl = await tx.distributionList.create({
        data: { name: input.name, description: input.description ?? null, domainId: domain.id, aliasId: alias.id },
      });
      return { ...dl, alias, domain };
    });
  } catch (err) {
    throw new LocalWriteError(CREATE_LOCAL_FAILED, err);
  }
}

export async function updateDl(deps: DomainDeps, d: DlFull, input: UpdateDlInput): Promise<DlFull> {
  if (input.name !== undefined && input.name !== d.name) await assertNameFree(deps.prisma, d.domainId, input.name, d.id);
  const updated = await deps.prisma.distributionList.update({
    where: { id: d.id },
    data: {
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.description !== undefined ? { description: input.description } : {}),
    },
    include,
  });
  return updated;
}

/** new goto = (current ∪ add) \ remove, deduplicated; must keep at least one member. */
export async function updateMembers(deps: DomainDeps, d: DlFull, input: MembersInput): Promise<DlFull> {
  const remove = new Set(input.remove ?? []);
  const goto = [...new Set([...d.alias.goto, ...(input.add ?? [])])].filter((m) => !remove.has(m));
  if (goto.length === 0) {
    throw new AppError('VALIDATION_ERROR', 'Validation failed', {
      body: [{ path: 'remove', message: 'A distribution list must keep at least one member' }],
    });
  }
  const mailcowId = requireMailcowId(d.alias);
  await assertNotGroupManaged(deps, d.alias);
  await requireMailcow(deps).editAlias(mailcowId, { goto });
  try {
    const alias = await deps.prisma.mailAlias.update({
      where: { id: d.alias.id },
      data: { goto, syncStatus: 'SYNCED', lastSyncError: null, lastSyncedAt: now(deps) },
    });
    return { ...d, alias };
  } catch (err) {
    await deps.prisma.mailAlias
      .update({ where: { id: d.alias.id }, data: { syncStatus: 'FAILED', lastSyncError: UPDATE_LOCAL_FAILED } })
      .catch(() => undefined);
    throw new LocalWriteError(UPDATE_LOCAL_FAILED, err);
  }
}

export async function deleteDl(deps: DomainDeps, d: DlFull, confirm: string | undefined): Promise<void> {
  if (confirm !== d.name) throw new AppError('CONFIRMATION_REQUIRED', 'Type the distribution list name to confirm deletion');
  requireMailcowId(d.alias);
  await assertNotGroupManaged(deps, d.alias);
  await deleteMailcowAlias(deps, d.alias);
  try {
    // The DistributionList row cascades with its alias.
    await deps.prisma.mailAlias.delete({ where: { id: d.alias.id } });
  } catch (err) {
    throw new LocalWriteError(DELETE_LOCAL_FAILED, err);
  }
}
