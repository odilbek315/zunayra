import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { SUPER_ADMIN, createTestApp, loginAs, registerSuperAdmin, testConfig } from '../helpers/auth.js';
import { resetDb, testPrisma } from '../helpers/db.js';

describe('auth routes', () => {
  beforeEach(() => resetDb(testPrisma));

  it('register works once, then is closed', async () => {
    const app = createTestApp();
    const res = await request(app)
      .post('/api/auth/register')
      .send({ ...SUPER_ADMIN, email: '  Admin@Company.UZ ' });
    expect(res.status).toBe(201);
    expect(res.body.user).toMatchObject({ email: 'admin@company.uz', role: 'SUPER_ADMIN' });
    expect(res.body.user.organizationId).toBeTruthy();
    expect(res.body.user.passwordHash).toBeUndefined();
    const again = await request(app).post('/api/auth/register').send({ ...SUPER_ADMIN, email: 'b@company.uz' });
    expect(again.status).toBe(403);
    expect(again.body.error).toMatchObject({ code: 'FORBIDDEN', message: 'Registration is closed' });
  });

  it('register enforces the password policy', async () => {
    const res = await request(createTestApp()).post('/api/auth/register').send({ ...SUPER_ADMIN, password: 'short1' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('login sets an httpOnly cookie and returns no passwordHash', async () => {
    const app = createTestApp();
    await registerSuperAdmin(app);
    const res = await request(app).post('/api/auth/login').send({ email: 'ADMIN@company.uz', password: SUPER_ADMIN.password });
    expect(res.status).toBe(200);
    expect(res.body.accessToken).toBeTruthy();
    expect(res.body.user.passwordHash).toBeUndefined();
    const cookie = (res.headers['set-cookie'] as unknown as string[]).find((c) => c.startsWith('refresh_token='))!;
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Strict/i);
    expect(cookie).toMatch(/Path=\/api\/auth/);
    expect(cookie).not.toMatch(/Secure/i); // test env
  });

  it('wrong password, unknown email and inactive user are indistinguishable', async () => {
    const app = createTestApp();
    await registerSuperAdmin(app);
    const wrong = await request(app).post('/api/auth/login').send({ email: SUPER_ADMIN.email, password: 'WrongPassword123' });
    const unknown = await request(app).post('/api/auth/login').send({ email: 'nobody@company.uz', password: 'WrongPassword123' });
    await testPrisma.user.update({ where: { email: SUPER_ADMIN.email }, data: { isActive: false } });
    const inactive = await request(app).post('/api/auth/login').send({ email: SUPER_ADMIN.email, password: SUPER_ADMIN.password });
    for (const r of [wrong, unknown, inactive]) expect(r.status).toBe(401);
    expect(wrong.body).toEqual(unknown.body);
    expect(wrong.body).toEqual(inactive.body);
    expect(wrong.body.error.message).toBe('Invalid email or password');
  });

  it('rate limits login: 11th attempt gets 429', async () => {
    const app = createTestApp();
    await registerSuperAdmin(app);
    for (let i = 0; i < 10; i++) {
      const r = await request(app).post('/api/auth/login').send({ email: SUPER_ADMIN.email, password: 'WrongPassword123' });
      expect(r.status).toBe(401);
    }
    const res = await request(app).post('/api/auth/login').send({ email: SUPER_ADMIN.email, password: 'WrongPassword123' });
    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe('RATE_LIMITED');
    // other email is a separate key
    const other = await request(app).post('/api/auth/login').send({ email: 'x@company.uz', password: 'WrongPassword123' });
    expect(other.status).toBe(401);
  });

  it('X-Forwarded-For is ignored by default: no limiter bypass, no forged audit IP', async () => {
    const app = createTestApp();
    await registerSuperAdmin(app);
    for (let i = 0; i < 10; i++) {
      const r = await request(app)
        .post('/api/auth/login')
        .set('X-Forwarded-For', `198.51.100.${i + 1}`)
        .send({ email: SUPER_ADMIN.email, password: 'WrongPassword123' });
      expect(r.status).toBe(401);
    }
    const res = await request(app)
      .post('/api/auth/login')
      .set('X-Forwarded-For', '198.51.100.99')
      .send({ email: SUPER_ADMIN.email, password: 'WrongPassword123' });
    expect(res.status).toBe(429);
    const rows = await testPrisma.auditLog.findMany({ where: { action: 'auth.login' } });
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.some((r) => r.ip?.startsWith('198.51.100.'))).toBe(false);
  });

  it('TRUST_PROXY=1 uses the forwarded client IP', async () => {
    const app = createTestApp({ config: { ...testConfig, trustProxy: 1 } });
    await registerSuperAdmin(app);
    await request(app)
      .post('/api/auth/login')
      .set('X-Forwarded-For', '203.0.113.5')
      .send({ email: SUPER_ADMIN.email, password: 'WrongPassword123' });
    const row = await testPrisma.auditLog.findFirstOrThrow({ where: { action: 'auth.login' } });
    expect(row.ip).toBe('203.0.113.5');
  });

  it('successful logins do not count towards the login limiter', async () => {
    const app = createTestApp();
    await registerSuperAdmin(app);
    for (let i = 0; i < 12; i++) await loginAs(app, SUPER_ADMIN.email, SUPER_ADMIN.password);
    for (let i = 0; i < 9; i++) {
      const r = await request(app).post('/api/auth/login').send({ email: SUPER_ADMIN.email, password: 'WrongPassword123' });
      expect(r.status).toBe(401);
    }
    await loginAs(app, SUPER_ADMIN.email, SUPER_ADMIN.password);
  });

  it('per-account limiter: 20 failures from any IPs lock the account for 15 min', async () => {
    const app = createTestApp({ config: { ...testConfig, trustProxy: 1 } });
    await registerSuperAdmin(app);
    for (let i = 0; i < 20; i++) {
      const r = await request(app)
        .post('/api/auth/login')
        .set('X-Forwarded-For', `198.51.100.${i + 1}`)
        .send({ email: `  ${i % 2 ? SUPER_ADMIN.email.toUpperCase() : SUPER_ADMIN.email}`, password: 'WrongPassword123' });
      expect(r.status).toBe(401);
    }
    const res = await request(app)
      .post('/api/auth/login')
      .set('X-Forwarded-For', '203.0.113.200')
      .send({ email: SUPER_ADMIN.email, password: SUPER_ADMIN.password });
    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe('RATE_LIMITED');
  });

  it('writes audit rows for login success and failure without secrets', async () => {
    const app = createTestApp();
    await registerSuperAdmin(app);
    await request(app).post('/api/auth/login').send({ email: SUPER_ADMIN.email, password: 'WrongPassword123' });
    await loginAs(app, SUPER_ADMIN.email, SUPER_ADMIN.password);
    const rows = await testPrisma.auditLog.findMany({ where: { action: 'auth.login' }, orderBy: { createdAt: 'asc' } });
    expect(rows.map((r) => r.result)).toEqual(['FAILURE', 'SUCCESS']);
    expect(JSON.stringify(rows)).not.toContain(SUPER_ADMIN.password);
  });

  it('/me includes the organization', async () => {
    const app = createTestApp();
    await registerSuperAdmin(app);
    const { accessToken } = await loginAs(app, SUPER_ADMIN.email, SUPER_ADMIN.password);
    const me = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${accessToken}`);
    expect(me.body.organization).toMatchObject({ name: 'Company LLC' });
    expect(Object.keys(me.body.organization).sort()).toEqual(['id', 'name']);
    await testPrisma.user.update({ where: { email: SUPER_ADMIN.email }, data: { organizationId: null } });
    const me2 = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${accessToken}`);
    expect(me2.body.organization).toBeNull();
  });

  it('/me requires a valid token and returns the user', async () => {
    const app = createTestApp();
    await registerSuperAdmin(app);
    expect((await request(app).get('/api/auth/me')).status).toBe(401);
    expect((await request(app).get('/api/auth/me').set('Authorization', 'Bearer junk')).status).toBe(401);
    const { accessToken } = await loginAs(app, SUPER_ADMIN.email, SUPER_ADMIN.password);
    const res = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${accessToken}`);
    expect(res.status).toBe(200);
    expect(res.body.user.email).toBe(SUPER_ADMIN.email);
    expect(res.body.user.passwordHash).toBeUndefined();
  });

  it('/me rejects tokens of deactivated users', async () => {
    const app = createTestApp();
    await registerSuperAdmin(app);
    const { accessToken } = await loginAs(app, SUPER_ADMIN.email, SUPER_ADMIN.password);
    await testPrisma.user.update({ where: { email: SUPER_ADMIN.email }, data: { isActive: false } });
    expect((await request(app).get('/api/auth/me').set('Authorization', `Bearer ${accessToken}`)).status).toBe(401);
  });

  it('refresh rotates the cookie; replaying the old cookie kills the family', async () => {
    const app = createTestApp();
    await registerSuperAdmin(app);
    const { cookie } = await loginAs(app, SUPER_ADMIN.email, SUPER_ADMIN.password);
    const r1 = await request(app).post('/api/auth/refresh').set('Cookie', cookie);
    expect(r1.status).toBe(200);
    expect(r1.body.accessToken).toBeTruthy();
    const newCookie = (r1.headers['set-cookie'] as unknown as string[])[0]!.split(';')[0]!;
    expect(newCookie).not.toBe(cookie);
    expect((await request(app).post('/api/auth/refresh').set('Cookie', cookie)).status).toBe(401);
    expect((await request(app).post('/api/auth/refresh').set('Cookie', newCookie)).status).toBe(401);
    expect((await request(app).post('/api/auth/refresh')).status).toBe(401);
  });

  it('logout revokes the refresh token and clears the cookie', async () => {
    const app = createTestApp();
    await registerSuperAdmin(app);
    const { cookie } = await loginAs(app, SUPER_ADMIN.email, SUPER_ADMIN.password);
    const out = await request(app).post('/api/auth/logout').set('Cookie', cookie);
    expect(out.status).toBe(204);
    expect((out.headers['set-cookie'] as unknown as string[])[0]).toMatch(/refresh_token=;/);
    expect((await request(app).post('/api/auth/refresh').set('Cookie', cookie)).status).toBe(401);
  });

  it('change-password revokes all sessions and the new password works', async () => {
    const app = createTestApp();
    await registerSuperAdmin(app);
    const a = await loginAs(app, SUPER_ADMIN.email, SUPER_ADMIN.password);
    const b = await loginAs(app, SUPER_ADMIN.email, SUPER_ADMIN.password);
    const bad = await request(app)
      .post('/api/auth/change-password')
      .set('Authorization', `Bearer ${a.accessToken}`)
      .send({ currentPassword: 'WrongPassword123', newPassword: 'BrandNewPass456' });
    expect(bad.status).toBe(400);
    const weak = await request(app)
      .post('/api/auth/change-password')
      .set('Authorization', `Bearer ${a.accessToken}`)
      .send({ currentPassword: SUPER_ADMIN.password, newPassword: 'short1' });
    expect(weak.status).toBe(400);
    const ok = await request(app)
      .post('/api/auth/change-password')
      .set('Authorization', `Bearer ${a.accessToken}`)
      .send({ currentPassword: SUPER_ADMIN.password, newPassword: 'BrandNewPass456' });
    expect(ok.status).toBe(204);
    expect((await request(app).post('/api/auth/refresh').set('Cookie', a.cookie)).status).toBe(401);
    expect((await request(app).post('/api/auth/refresh').set('Cookie', b.cookie)).status).toBe(401);
    await expect(loginAs(app, SUPER_ADMIN.email, SUPER_ADMIN.password)).rejects.toThrow();
    await expect(loginAs(app, SUPER_ADMIN.email, 'BrandNewPass456')).resolves.toBeDefined();
  });

  it('sessions: list active, revoke own, 404 for others', async () => {
    const app = createTestApp();
    await registerSuperAdmin(app);
    const a = await loginAs(app, SUPER_ADMIN.email, SUPER_ADMIN.password);
    await loginAs(app, SUPER_ADMIN.email, SUPER_ADMIN.password);
    const list = await request(app).get('/api/auth/sessions').set('Authorization', `Bearer ${a.accessToken}`);
    expect(list.status).toBe(200);
    expect(list.body.items).toHaveLength(2);
    expect(Object.keys(list.body.items[0]).sort()).toEqual(['createdAt', 'current', 'expiresAt', 'id', 'ip', 'userAgent']);
    const withCookie = await request(app).get('/api/auth/sessions').set('Authorization', `Bearer ${a.accessToken}`).set('Cookie', a.cookie);
    expect(withCookie.body.items.filter((s: { current: boolean }) => s.current)).toHaveLength(1);
    expect(list.body.items.every((s: { current: boolean }) => s.current === false)).toBe(true);

    const id = list.body.items[0].id as string;
    expect((await request(app).delete(`/api/auth/sessions/${id}`).set('Authorization', `Bearer ${a.accessToken}`)).status).toBe(204);
    expect((await request(app).delete(`/api/auth/sessions/${id}`).set('Authorization', `Bearer ${a.accessToken}`)).status).toBe(404);
    const after = await request(app).get('/api/auth/sessions').set('Authorization', `Bearer ${a.accessToken}`);
    expect(after.body.items).toHaveLength(1);

    // another user's session is a 404
    const other = await testPrisma.user.create({
      data: { email: 'o@x.uz', passwordHash: 'x', name: 'O', role: 'ADMIN' },
    });
    const foreign = await testPrisma.refreshToken.create({
      data: { userId: other.id, tokenHash: 'h', familyId: 'f', expiresAt: new Date(Date.now() + 1e6) },
    });
    expect((await request(app).delete(`/api/auth/sessions/${foreign.id}`).set('Authorization', `Bearer ${a.accessToken}`)).status).toBe(404);
  });

  it('audits refresh reuse, logout and session revoke without leaking tokens', async () => {
    const app = createTestApp();
    await registerSuperAdmin(app);
    const { cookie, accessToken } = await loginAs(app, SUPER_ADMIN.email, SUPER_ADMIN.password);
    const r1 = await request(app).post('/api/auth/refresh').set('Cookie', cookie);
    const newCookie = (r1.headers['set-cookie'] as unknown as string[])[0]!.split(';')[0]!;
    await request(app).post('/api/auth/refresh').set('Cookie', cookie); // replay
    const reuse = await testPrisma.auditLog.findMany({ where: { action: 'auth.refresh.reuse' } });
    expect(reuse).toHaveLength(1);
    expect(reuse[0]!.result).toBe('FAILURE');
    expect(reuse[0]!.entityId).toBeTruthy();
    const raw = (c: string) => c.split('=')[1]!;
    expect(JSON.stringify(reuse)).not.toContain(raw(cookie));
    expect(JSON.stringify(reuse)).not.toContain(raw(newCookie));

    await request(app).post('/api/auth/refresh'); // no cookie: no row, no crash
    const l = await loginAs(app, SUPER_ADMIN.email, SUPER_ADMIN.password);
    expect((await request(app).post('/api/auth/logout').set('Cookie', l.cookie)).status).toBe(204);
    expect(await testPrisma.auditLog.count({ where: { action: 'auth.logout', result: 'SUCCESS' } })).toBe(1);
    await request(app).post('/api/auth/refresh').set('Cookie', l.cookie);
    expect(await testPrisma.auditLog.count({ where: { action: 'auth.refresh.reuse' } })).toBe(2);

    const l2 = await loginAs(app, SUPER_ADMIN.email, SUPER_ADMIN.password);
    const list = await request(app).get('/api/auth/sessions').set('Authorization', `Bearer ${l2.accessToken}`);
    const id = list.body.items[0].id as string;
    await request(app).delete(`/api/auth/sessions/${id}`).set('Authorization', `Bearer ${l2.accessToken}`);
    await request(app).delete(`/api/auth/sessions/${id}`).set('Authorization', `Bearer ${l2.accessToken}`);
    const rows = await testPrisma.auditLog.findMany({ where: { action: 'auth.session.revoke' }, orderBy: { createdAt: 'asc' } });
    expect(rows.map((r) => r.result)).toEqual(['SUCCESS', 'FAILURE']);
    expect(accessToken).toBeTruthy();
  });
});
