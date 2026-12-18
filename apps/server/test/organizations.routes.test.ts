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
    expect((await request(app).get('/api/organizations').set(auth(sa))).body).toHaveLength(2);
    expect((await request(app).get(`/api/organizations/${c.body.id}`).set(auth(sa))).body.name).toBe('Acme Corp!');
    const u = await request(app).put(`/api/organizations/${c.body.id}`).set(auth(sa)).send({ isActive: false });
    expect(u.body.isActive).toBe(false);
    expect((await request(app).get('/api/organizations/missing').set(auth(sa))).status).toBe(404);
    const dup = await request(app).post('/api/organizations').set(auth(sa)).send({ name: 'Acme Corp!' });
    expect(dup.status).toBe(409);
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
});
