import type { Domain, Prisma, PrismaClient } from '@prisma/client';
import { notFound } from '../../lib/errors.js';
import type { AuthUser } from '../auth/middleware.js';

/**
 * Which domains a user may see. Always decided by role, never by
 * organizationId === null (the bootstrap SUPER_ADMIN has its own org).
 */
export async function domainScope(_prisma: PrismaClient, user: AuthUser): Promise<Prisma.DomainWhereInput> {
  switch (user.role) {
    case 'SUPER_ADMIN':
      return {};
    case 'ADMIN':
    case 'DOMAIN_ADMIN':
      if (!user.organizationId) return { id: { in: [] } };
      return { organizationId: user.organizationId, members: { some: { userId: user.id } } };
    case 'VIEWER':
      if (!user.organizationId) return { id: { in: [] } };
      return { organizationId: user.organizationId };
    default:
      return { id: { in: [] } };
  }
}

/** Cross-tenant / out-of-scope access is indistinguishable from "does not exist". */
export async function loadScopedDomain(prisma: PrismaClient, user: AuthUser, domainId: string): Promise<Domain> {
  const scope = await domainScope(prisma, user);
  const domain = await prisma.domain.findFirst({ where: { AND: [{ id: domainId }, scope] } });
  if (!domain) throw notFound('Domain not found');
  return domain;
}

/** Call when a non-SUPER_ADMIN creates a domain so they keep access to it. */
export async function addCreatorAsMember(
  prisma: PrismaClient | Prisma.TransactionClient,
  user: AuthUser,
  domainId: string,
): Promise<void> {
  if (user.role !== 'ADMIN') return;
  await prisma.domainMember.upsert({
    where: { userId_domainId: { userId: user.id, domainId } },
    create: { userId: user.id, domainId },
    update: {},
  });
}
