import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { SUPER_ADMIN, createTestApp, createUserAndLogin, loginAs, registerSuperAdmin } from './helpers/auth.js';
import { resetDb, testPrisma } from './helpers/db.js';

const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
const domainData = (name: string, organizationId: string) => ({
  name, organizationId, maxMailboxes: 1, maxAliases: 1, totalQuotaMiB: 1, defaultMailboxQuotaMiB: 1, maxMailboxQuotaMiB: 1,
});
const PW = 'AnotherPass12345';

describe('users routes', () => {
  beforeEach(() => resetDb(testPrisma));

  async function setup() {
    const app = createTestApp();
    await registerSuperAdmin(app);
    const orgA = await testPrisma.organization.findFirstOrThrow();
    const orgB = await testPrisma.organization.create({ data: { name: 'Org B', slug: 'org-b' } });
    const sa = (await loginAs(app, SUPER_ADMIN.email, SUPER_ADMIN.password)).accessToken;
    const admin = await createUserAndLogin(app, 'ADMIN', orgA.id);
    const adminB = await createUserAndLogin(app, 'ADMIN', orgB.id);
    const userB = await createUserAndLogin(app, 'VIEWER', orgB.id);
    return { app, orgA, orgB, sa, admin, adminB, userB };
  }

  it('VIEWER and DOMAIN_ADMIN get 403', async () => {
    const { app, orgA } = await setup();
    for (const role of ['VIEWER', 'DOMAIN_ADMIN'] as const) {
      const u = await createUserAndLogin(app, role, orgA.id);
      const res = await request(app).post('/api/users').set(auth(u.token))
        .send({ email: 'x@test.uz', name: 'X', password: PW, role: 'VIEWER' });
      expect(res.status).toBe(403);
    }
    expect((await request(app).get('/api/users')).status).toBe(401);
  });

  it('ADMIN cannot create SUPER_ADMIN or ADMIN, nor in another org', async () => {
    const { app, admin, orgB } = await setup();
    for (const body of [
      { role: 'SUPER_ADMIN' }, { role: 'ADMIN' }, { role: 'VIEWER', organizationId: orgB.id },
    ]) {
      const res = await request(app).post('/api/users').set(auth(admin.token))
        .send({ email: `n${Math.random()}@test.uz`.replace('0.', ''), name: 'X', password: PW, ...body });
      expect(res.status).toBe(403);
    }
  });

  it('ADMIN creates a VIEWER in own org; no passwordHash; weak password rejected; dup email 409', async () => {
    const { app, admin, orgA } = await setup();
    const res = await request(app).post('/api/users').set(auth(admin.token))
      .send({ email: 'New@Test.uz', name: 'New', password: PW, role: 'VIEWER' });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ email: 'new@test.uz', role: 'VIEWER', organizationId: orgA.id });
    expect(res.body.passwordHash).toBeUndefined();
    expect((await loginAs(app, 'new@test.uz', PW)).accessToken).toBeTruthy();
    const weak = await request(app).post('/api/users').set(auth(admin.token))
      .send({ email: 'w@test.uz', name: 'W', password: 'short1', role: 'VIEWER' });
    expect(weak.status).toBe(400);
    const dup = await request(app).post('/api/users').set(auth(admin.token))
      .send({ email: 'new@test.uz', name: 'N', password: PW, role: 'VIEWER' });
    expect(dup.status).toBe(409);
    const audited = await testPrisma.auditLog.findFirstOrThrow({ where: { action: 'user.create', result: 'SUCCESS' } });
    expect(JSON.stringify(audited.details)).not.toContain(PW);
  });

  it('SUPER_ADMIN creates a user in another org', async () => {
    const { app, sa, orgB } = await setup();
    const res = await request(app).post('/api/users').set(auth(sa))
      .send({ email: 'b@test.uz', name: 'B', password: PW, role: 'ADMIN', organizationId: orgB.id });
    expect(res.status).toBe(201);
    expect(res.body.organizationId).toBe(orgB.id);
  });

  it('ADMIN grants only domains in own scope (403 otherwise)', async () => {
    const { app, admin, orgA } = await setup();
    const mine = await testPrisma.domain.create({ data: domainData('mine.uz', orgA.id) });
    const other = await testPrisma.domain.create({ data: domainData('other.uz', orgA.id) });
    await testPrisma.domainMember.create({ data: { userId: admin.user.id, domainId: mine.id } });
    const bad = await request(app).post('/api/users').set(auth(admin.token))
      .send({ email: 'd1@test.uz', name: 'D', password: PW, role: 'DOMAIN_ADMIN', domainIds: [other.id] });
    expect(bad.status).toBe(403);
    const ok = await request(app).post('/api/users').set(auth(admin.token))
      .send({ email: 'd2@test.uz', name: 'D', password: PW, role: 'DOMAIN_ADMIN', domainIds: [mine.id] });
    expect(ok.status).toBe(201);
    expect(ok.body.domainIds).toEqual([mine.id]);
  });

  it('list is tenant scoped; cross-tenant get/put/delete return 404', async () => {
    const { app, admin, sa, userB } = await setup();
    const list = await request(app).get('/api/users').set(auth(admin.token));
    expect(list.status).toBe(200);
    expect(list.body.items.map((u: any) => u.id)).not.toContain(userB.user.id);
    expect(list.body.items.every((u: any) => u.passwordHash === undefined)).toBe(true);
    const all = (await request(app).get('/api/users').set(auth(sa))).body;
    expect(all).toMatchObject({ total: 4, page: 1, pageSize: 20 });
    expect(all.items).toHaveLength(4);
    const paged = (await request(app).get('/api/users?pageSize=2&page=2').set(auth(sa))).body;
    expect(paged).toMatchObject({ total: 4, page: 2, pageSize: 2 });
    expect(paged.items).toHaveLength(2);
    const found = (await request(app).get(`/api/users?search=${userB.user.email.slice(0, 8).toUpperCase()}`).set(auth(sa))).body;
    expect(found.items.map((u: any) => u.id)).toContain(userB.user.id);
    expect((await request(app).get('/api/users?pageSize=101').set(auth(sa))).status).toBe(400);
    expect((await request(app).get(`/api/users/${userB.user.id}`).set(auth(admin.token))).status).toBe(404);
    expect((await request(app).put(`/api/users/${userB.user.id}`).set(auth(admin.token)).send({ name: 'Z' })).status).toBe(404);
    expect((await request(app).delete(`/api/users/${userB.user.id}`).set(auth(admin.token)).send({ confirm: userB.user.email })).status).toBe(404);
    const own = await request(app).get(`/api/users/${admin.user.id}`).set(auth(admin.token));
    expect(own.status).toBe(200);
    expect(own.body.passwordHash).toBeUndefined();
  });

  it('ADMIN cannot manage peer ADMIN or SUPER_ADMIN (403)', async () => {
    const { app, orgA, admin } = await setup();
    const peer = await createUserAndLogin(app, 'ADMIN', orgA.id);
    const sa = await testPrisma.user.findFirstOrThrow({ where: { role: 'SUPER_ADMIN' } });
    for (const id of [peer.user.id, sa.id]) {
      expect((await request(app).put(`/api/users/${id}`).set(auth(admin.token)).send({ name: 'Z' })).status).toBe(403);
    }
  });

  it('deactivating revokes refresh tokens and blocks access; role/domain updates work', async () => {
    const { app, admin, orgA } = await setup();
    const v = await createUserAndLogin(app, 'VIEWER', orgA.id);
    const d = await testPrisma.domain.create({ data: domainData('x.uz', orgA.id) });
    await testPrisma.domainMember.create({ data: { userId: admin.user.id, domainId: d.id } });
    const up = await request(app).put(`/api/users/${v.user.id}`).set(auth(admin.token))
      .send({ role: 'DOMAIN_ADMIN', domainIds: [d.id] });
    expect(up.status).toBe(200);
    expect(up.body).toMatchObject({ role: 'DOMAIN_ADMIN', domainIds: [d.id] });
    expect((await request(app).put(`/api/users/${v.user.id}`).set(auth(admin.token)).send({ role: 'ADMIN' })).status).toBe(403);
    const off = await request(app).put(`/api/users/${v.user.id}`).set(auth(admin.token)).send({ isActive: false });
    expect(off.status).toBe(200);
    expect(await testPrisma.refreshToken.count({ where: { userId: v.user.id, revokedAt: null } })).toBe(0);
    expect((await request(app).get('/api/auth/me').set(auth(v.token))).status).toBe(401);
  });

  it('cannot deactivate or delete self (409)', async () => {
    const { app, admin } = await setup();
    expect((await request(app).put(`/api/users/${admin.user.id}`).set(auth(admin.token)).send({ isActive: false })).status).toBe(409);
    expect((await request(app).delete(`/api/users/${admin.user.id}`).set(auth(admin.token)).send({ confirm: admin.user.email })).status).toBe(409);
  });

  it('delete requires matching confirm (400 CONFIRMATION_REQUIRED) and then deletes', async () => {
    const { app, admin, orgA } = await setup();
    const v = await createUserAndLogin(app, 'VIEWER', orgA.id);
    for (const body of [{ confirm: 'wrong' }, {}]) {
      const r = await request(app).delete(`/api/users/${v.user.id}`).set(auth(admin.token)).send(body);
      expect(r.status).toBe(400);
      expect(r.body.error.code).toBe('CONFIRMATION_REQUIRED');
    }
    const ok = await request(app).delete(`/api/users/${v.user.id}`).set(auth(admin.token)).send({ confirm: v.user.email });
    expect(ok.status).toBe(204);
    expect(await testPrisma.user.findUnique({ where: { id: v.user.id } })).toBeNull();
  });

  it('failure audit rows land in the target tenant, not the SUPER_ADMIN bootstrap org', async () => {
    const { app, sa, orgA, orgB, admin, userB } = await setup();
    await testPrisma.auditLog.deleteMany();
    // SUPER_ADMIN fails to delete an org-B user (wrong confirm), and updates one successfully.
    expect((await request(app).delete(`/api/users/${userB.user.id}`).set(auth(sa)).send({ confirm: 'x' })).status).toBe(400);
    expect((await request(app).put(`/api/users/${userB.user.id}`).set(auth(sa)).send({ name: 'Q' })).status).toBe(200);
    const rows = await testPrisma.auditLog.findMany();
    expect(rows.length).toBe(2);
    expect(rows.every((r) => r.organizationId === orgB.id)).toBe(true);
    const seenByAdminA = await request(app).get('/api/audit-logs').set(auth(admin.token));
    expect(seenByAdminA.body.items.filter((r: any) => r.organizationId !== orgA.id)).toEqual([]);
    expect(seenByAdminA.body.items.map((r: any) => r.entityId)).not.toContain(userB.user.id);
  });

  it('a user without an organization cannot receive domain grants', async () => {
    const { app, sa, orgA } = await setup();
    const d = await testPrisma.domain.create({ data: domainData('g.uz', orgA.id) });
    const orphan = await testPrisma.user.create({
      data: { email: 'orphan@test.uz', name: 'O', role: 'VIEWER', passwordHash: 'x', organizationId: null },
    });
    const r = await request(app).put(`/api/users/${orphan.id}`).set(auth(sa)).send({ domainIds: [d.id] });
    expect(r.status).toBe(400);
  });
});
