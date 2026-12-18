import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { SUPER_ADMIN, createTestApp, createUserAndLogin, loginAs, registerSuperAdmin } from './helpers/auth.js';
import { resetDb, testPrisma } from './helpers/db.js';

const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

describe('GET /api/audit-logs', () => {
  beforeEach(() => resetDb(testPrisma));

  async function setup() {
    const app = createTestApp();
    await registerSuperAdmin(app);
    const orgA = await testPrisma.organization.findFirstOrThrow();
    const orgB = await testPrisma.organization.create({ data: { name: 'B', slug: 'b' } });
    const admin = await createUserAndLogin(app, 'ADMIN', orgA.id);
    const sa = (await loginAs(app, SUPER_ADMIN.email, SUPER_ADMIN.password)).accessToken;
    await testPrisma.auditLog.deleteMany();
    const base = { actorEmail: 'x@y.uz', entityType: 'Domain', result: 'SUCCESS' as const };
    await testPrisma.auditLog.createMany({
      data: [
        { ...base, action: 'a.one', organizationId: orgA.id, actorId: 'u1', createdAt: new Date('2026-01-01') },
        { ...base, action: 'a.two', organizationId: orgA.id, result: 'FAILURE', createdAt: new Date('2026-02-01') },
        { ...base, action: 'b.one', organizationId: orgB.id, entityType: 'User', createdAt: new Date('2026-03-01') },
        { ...base, action: 'n.one', organizationId: null, createdAt: new Date('2026-04-01') },
      ],
    });
    return { app, admin, sa };
  }

  it('ADMIN sees only own-org rows; SUPER_ADMIN sees all; newest first', async () => {
    const { app, admin, sa } = await setup();
    const a = await request(app).get('/api/audit-logs').set(auth(admin.token));
    expect(a.status).toBe(200);
    expect(a.body.items.map((r: any) => r.action)).toEqual(['a.two', 'a.one']);
    const s = await request(app).get('/api/audit-logs').set(auth(sa));
    expect(s.body.items.map((r: any) => r.action).slice(0, 4)).toEqual(['n.one', 'b.one', 'a.two', 'a.one']);
    expect(s.body.total).toBeGreaterThanOrEqual(4);
  });

  it('ADMIN cannot widen scope via filters', async () => {
    const { app, admin } = await setup();
    const r = await request(app).get('/api/audit-logs?entityType=User').set(auth(admin.token));
    expect(r.body.items).toEqual([]);
  });

  it('filters by action, result, actorId, entityType and date range', async () => {
    const { app, sa } = await setup();
    const q = async (qs: string) =>
      (await request(app).get(`/api/audit-logs?${qs}`).set(auth(sa))).body.items.map((r: any) => r.action);
    expect(await q('action=a.one')).toEqual(['a.one']);
    expect(await q('result=FAILURE')).toEqual(['a.two']);
    expect(await q('actorId=u1')).toEqual(['a.one']);
    expect(await q('entityType=User')).toEqual(['b.one']);
    expect(await q('from=2026-02-01T00:00:00Z&to=2026-03-15T00:00:00Z')).toEqual(['b.one', 'a.two']);
    // date-only bounds are whole UTC days, inclusive
    expect(await q('from=2026-02-01&to=2026-02-01')).toEqual(['a.two']);
    expect(await q('to=2026-03-01')).toEqual(['b.one', 'a.two', 'a.one']);
    expect(await q('from=2026-03-01')).toEqual(['n.one', 'b.one']);
    expect((await request(app).get('/api/audit-logs?from=nope').set(auth(sa))).status).toBe(400);
    expect((await request(app).get('/api/audit-logs?result=BAD').set(auth(sa))).status).toBe(400);
  });

  it('uses the global pagination contract', async () => {
    const { app, sa } = await setup();
    const r = await request(app).get('/api/audit-logs').set(auth(sa));
    expect(r.body).toMatchObject({ page: 1, pageSize: 20 });
    expect((await request(app).get('/api/audit-logs?pageSize=101').set(auth(sa))).status).toBe(400);
    const p = await request(app).get('/api/audit-logs?pageSize=1&page=2').set(auth(sa));
    expect(p.body.items).toHaveLength(1);
  });

  it('VIEWER, DOMAIN_ADMIN: 403; anonymous: 401', async () => {
    const { app } = await setup();
    expect((await request(app).get('/api/audit-logs')).status).toBe(401);
    for (const role of ['VIEWER', 'DOMAIN_ADMIN'] as const) {
      const u = await createUserAndLogin(app, role);
      expect((await request(app).get('/api/audit-logs').set(auth(u.token))).status).toBe(403);
    }
  });
});
