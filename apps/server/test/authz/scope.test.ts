import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, createUserAndLogin, registerSuperAdmin } from '../helpers/auth.js';
import { resetDb, testPrisma } from '../helpers/db.js';
import { addCreatorAsMember, domainScope, loadScopedDomain } from '../../src/modules/authz/scope.js';
import type { AuthUser } from '../../src/modules/auth/middleware.js';

const au = (u: { id: string; email: string; role: any; organizationId: string | null }): AuthUser => ({
  id: u.id, email: u.email, role: u.role, organizationId: u.organizationId,
});
const domainData = (name: string, organizationId: string) => ({
  name, organizationId, maxMailboxes: 1, maxAliases: 1, totalQuotaMiB: 1, defaultMailboxQuotaMiB: 1, maxMailboxQuotaMiB: 1,
});

describe('domain scope', () => {
  beforeEach(() => resetDb(testPrisma));

  async function setup() {
    const app = createTestApp();
    await registerSuperAdmin(app);
    const orgA = await testPrisma.organization.findFirstOrThrow();
    const orgB = await testPrisma.organization.create({ data: { name: 'B', slug: 'b' } });
    const sa = await testPrisma.user.findFirstOrThrow({ where: { role: 'SUPER_ADMIN' } });
    const admin = (await createUserAndLogin(app, 'ADMIN', orgA.id)).user;
    const da = (await createUserAndLogin(app, 'DOMAIN_ADMIN', orgA.id)).user;
    const viewer = (await createUserAndLogin(app, 'VIEWER', orgA.id)).user;
    const d1 = await testPrisma.domain.create({ data: domainData('a1.uz', orgA.id) });
    const d2 = await testPrisma.domain.create({ data: domainData('a2.uz', orgA.id) });
    const dB = await testPrisma.domain.create({ data: domainData('b1.uz', orgB.id) });
    await testPrisma.domainMember.createMany({
      data: [{ userId: admin.id, domainId: d1.id }, { userId: da.id, domainId: d1.id }],
    });
    return { sa, admin, da, viewer, d1, d2, dB };
  }

  it('SUPER_ADMIN (which has an org) sees all domains', async () => {
    const { sa } = await setup();
    expect(sa.organizationId).not.toBeNull();
    expect(await domainScope(testPrisma, au(sa))).toEqual({});
    expect(await testPrisma.domain.count({ where: await domainScope(testPrisma, au(sa)) })).toBe(3);
  });

  it('ADMIN and DOMAIN_ADMIN see only member domains of own org', async () => {
    const { admin, da, d1 } = await setup();
    for (const u of [admin, da]) {
      const rows = await testPrisma.domain.findMany({ where: await domainScope(testPrisma, au(u)) });
      expect(rows.map((r) => r.id)).toEqual([d1.id]);
    }
  });

  it('VIEWER sees all domains of own org only', async () => {
    const { viewer } = await setup();
    const rows = await testPrisma.domain.findMany({ where: await domainScope(testPrisma, au(viewer)) });
    expect(rows.map((r) => r.name).sort()).toEqual(['a1.uz', 'a2.uz']);
  });

  it('loadScopedDomain throws NOT_FOUND outside scope', async () => {
    const { admin, d1, d2, dB } = await setup();
    await expect(loadScopedDomain(testPrisma, au(admin), d1.id)).resolves.toMatchObject({ id: d1.id });
    await expect(loadScopedDomain(testPrisma, au(admin), d2.id)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(loadScopedDomain(testPrisma, au(admin), dB.id)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(loadScopedDomain(testPrisma, au(admin), 'nope')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('addCreatorAsMember adds ADMIN (idempotent) and ignores others', async () => {
    const { admin, viewer, d2 } = await setup();
    await addCreatorAsMember(testPrisma, au(admin), d2.id);
    await addCreatorAsMember(testPrisma, au(admin), d2.id);
    await addCreatorAsMember(testPrisma, au(viewer), d2.id);
    expect(await testPrisma.domainMember.count({ where: { domainId: d2.id } })).toBe(1);
    await expect(loadScopedDomain(testPrisma, au(admin), d2.id)).resolves.toBeTruthy();
  });
});
