import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { SUPER_ADMIN, createTestApp, createUserAndLogin, loginAs, registerSuperAdmin } from './helpers/auth.js';
import { resetDb, testPrisma } from './helpers/db.js';

describe('organizations routes', () => {
  beforeEach(() => resetDb(testPrisma));

  async function setup() {
    const app = createTestApp();
    await registerSuperAdmin(app);
    const { accessToken } = await loginAs(app, SUPER_ADMIN.email, SUPER_ADMIN.password);
    return { app, sa: accessToken };
  }
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

  it('requires auth and org:manage', async () => {
    const { app } = await setup();
    expect((await request(app).get('/api/organizations')).status).toBe(401);
    const admin = await createUserAndLogin(app, 'ADMIN');
    expect((await request(app).get('/api/organizations').set(auth(admin.token))).status).toBe(403);
  });

  it('create generates slug, list/get/update work', async () => {
    const { app, sa } = await setup();
    const c = await request(app).post('/api/organizations').set(auth(sa)).send({ name: 'Acme Corp!' });
    expect(c.status).toBe(201);
    expect(c.body.slug).toBe('acme-corp');
    const list = (await request(app).get('/api/organizations').set(auth(sa))).body;
    expect(list).toMatchObject({ total: 2, page: 1, pageSize: 20 });
    expect(list.items).toHaveLength(2);
    const found = (await request(app).get('/api/organizations?search=ACME').set(auth(sa))).body;
    expect(found.items.map((o: any) => o.name)).toEqual(['Acme Corp!']);
    expect((await request(app).get(`/api/organizations/${c.body.id}`).set(auth(sa))).body.name).toBe('Acme Corp!');
    const u = await request(app).put(`/api/organizations/${c.body.id}`).set(auth(sa)).send({ isActive: false });
    expect(u.body.isActive).toBe(false);
    expect((await request(app).get('/api/organizations/missing').set(auth(sa))).status).toBe(404);
    const dup = await request(app).post('/api/organizations').set(auth(sa)).send({ name: 'Acme Corp!' });
    expect(dup.status).toBe(409);
  });

  it('inactive org blocks its users (login, access token, refresh); SUPER_ADMIN exempt', async () => {
    const { app, sa } = await setup();
    const org = await testPrisma.organization.create({ data: { name: 'Blocked', slug: 'blocked' } });
    const u = await createUserAndLogin(app, 'ADMIN', org.id);
    const login = await loginAs(app, u.user.email, u.password);
    const off = await request(app).put(`/api/organizations/${org.id}`).set(auth(sa)).send({ isActive: false });
    expect(off.status).toBe(200);
    expect(await testPrisma.refreshToken.count({ where: { userId: u.user.id, revokedAt: null } })).toBe(0);
    expect((await request(app).get('/api/auth/me').set(auth(u.token))).status).toBe(401);
    expect((await request(app).post('/api/auth/refresh').set('Cookie', login.cookie)).status).toBe(401);
    const bad = await request(app).post('/api/auth/login').send({ email: u.user.email, password: u.password });
    expect(bad.status).toBe(401);
    expect(bad.body.error.message).toBe('Invalid email or password');
    // SUPER_ADMIN's own org inactive: still works
    const own = await testPrisma.organization.findFirstOrThrow({ orderBy: { createdAt: 'asc' } });
    await testPrisma.organization.update({ where: { id: own.id }, data: { isActive: false } });
    expect((await request(app).get('/api/auth/me').set(auth(sa))).status).toBe(200);
    await expect(loginAs(app, SUPER_ADMIN.email, SUPER_ADMIN.password)).resolves.toBeDefined();
  });

  it('delete needs confirm, 409 when org has domains, succeeds when empty', async () => {
    const { app, sa } = await setup();
    const o = (await request(app).post('/api/organizations').set(auth(sa)).send({ name: 'Temp' })).body;
    const wrong = await request(app).delete(`/api/organizations/${o.id}`).set(auth(sa)).send({ confirm: 'x' });
    expect(wrong.status).toBe(400);
    expect(wrong.body.error.code).toBe('CONFIRMATION_REQUIRED');
    await testPrisma.domain.create({
      data: { name: 't.uz', organizationId: o.id, maxMailboxes: 1, maxAliases: 1, totalQuotaMiB: 1, defaultMailboxQuotaMiB: 1, maxMailboxQuotaMiB: 1 },
    });
    const busy = await request(app).delete(`/api/organizations/${o.id}`).set(auth(sa)).send({ confirm: 'Temp' });
    expect(busy.status).toBe(409);
    expect(busy.body.error.code).toBe('CONFLICT');
    await testPrisma.domain.deleteMany();
    const ok = await request(app).delete(`/api/organizations/${o.id}`).set(auth(sa)).send({ confirm: 'Temp' });
    expect(ok.status).toBe(204);
    expect(await testPrisma.auditLog.count({ where: { action: 'org.delete', result: 'SUCCESS' } })).toBe(1);
  });

  it('writes FAILURE audit rows (platform-level, org null) for wrong confirm and PUT conflict', async () => {
    const { app, sa } = await setup();
    const a = (await request(app).post('/api/organizations').set(auth(sa)).send({ name: 'Alpha' })).body;
    await request(app).post('/api/organizations').set(auth(sa)).send({ name: 'Beta' });
    expect((await request(app).delete(`/api/organizations/${a.id}`).set(auth(sa)).send({ confirm: 'no' })).status).toBe(400);
    expect((await request(app).put(`/api/organizations/${a.id}`).set(auth(sa)).send({ name: 'Beta' })).status).toBe(409);
    expect((await request(app).put('/api/organizations/missing').set(auth(sa)).send({ name: 'Z' })).status).toBe(404);
    expect((await request(app).delete('/api/organizations/missing').set(auth(sa)).send({ confirm: 'Z' })).status).toBe(404);
    const rows = await testPrisma.auditLog.findMany({ where: { result: 'FAILURE' } });
    expect(rows.map((r) => `${r.action}:${(r.details as any).code}`).sort()).toEqual([
      'org.delete:CONFIRMATION_REQUIRED', 'org.delete:NOT_FOUND', 'org.update:CONFLICT', 'org.update:NOT_FOUND',
    ]);
    expect(rows.every((r) => r.organizationId === null)).toBe(true);
  });

  it('org audit rows are invisible to the ADMIN of the bootstrap org', async () => {
    const { app, sa } = await setup();
    const admin = await createUserAndLogin(app, 'ADMIN');
    await request(app).post('/api/organizations').set(auth(sa)).send({ name: 'Gamma' });
    await request(app).post('/api/organizations').set(auth(sa)).send({ name: 'Gamma' });
    const r = await request(app).get('/api/audit-logs').set(auth(admin.token));
    expect(r.body.items.filter((x: any) => x.entityType === 'Organization')).toEqual([]);
  });
});
