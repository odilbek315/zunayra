import { Prisma } from '@prisma/client';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { resetDb, testPrisma } from './helpers/db.js';

async function seed() {
  const org = await testPrisma.organization.create({ data: { name: 'Acme', slug: 'acme' } });
  const user = await testPrisma.user.create({
    data: { email: 'a@acme.uz', passwordHash: 'x', name: 'A', role: 'ADMIN', organizationId: org.id },
  });
  const domain = await testPrisma.domain.create({
    data: {
      name: 'acme.uz',
      organizationId: org.id,
      maxMailboxes: 10,
      maxAliases: 10,
      totalQuotaMiB: 1000,
      defaultMailboxQuotaMiB: 100,
      maxMailboxQuotaMiB: 500,
    },
  });
  return { org, user, domain };
}

describe('database schema', () => {
  beforeEach(() => resetDb(testPrisma));
  afterAll(() => testPrisma.$disconnect());

  it('rejects a duplicate DomainMember pair with P2002', async () => {
    const { user, domain } = await seed();
    await testPrisma.domainMember.create({ data: { userId: user.id, domainId: domain.id } });
    const err = await testPrisma.domainMember
      .create({ data: { userId: user.id, domainId: domain.id } })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Prisma.PrismaClientKnownRequestError);
    expect((err as Prisma.PrismaClientKnownRequestError).code).toBe('P2002');
  });

  it('cascades DomainMember deletion when the domain is deleted', async () => {
    const { user, domain } = await seed();
    await testPrisma.domainMember.create({ data: { userId: user.id, domainId: domain.id } });
    await testPrisma.domain.delete({ where: { id: domain.id } });
    expect(await testPrisma.domainMember.count()).toBe(0);
  });

  it('round-trips Mailbox.usedBytes as BigInt', async () => {
    const { domain } = await seed();
    const created = await testPrisma.mailbox.create({
      data: {
        address: 'info@acme.uz',
        localPart: 'info',
        domainId: domain.id,
        displayName: 'Info',
        quotaMiB: 100,
        usedBytes: 5368709120n,
      },
    });
    const found = await testPrisma.mailbox.findUniqueOrThrow({ where: { id: created.id } });
    expect(found.usedBytes).toBe(5368709120n);
  });
});
