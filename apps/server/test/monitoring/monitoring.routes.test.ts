import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import type { TlsProbe } from '../../src/modules/monitoring/tls.js';
import { createTestApp, createUserAndLogin, loginAs, registerSuperAdmin, SUPER_ADMIN, testConfig } from '../helpers/auth.js';
import { resetDb, testPrisma } from '../helpers/db.js';
import { fakeMailcow } from '../helpers/fake-mailcow.js';

beforeEach(async () => {
  await resetDb(testPrisma);
});
const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
const NOW = new Date('2026-12-18T10:00:00Z');

async function setup(opts: Parameters<typeof fakeMailcow>[0] = {}, now: () => Date = () => NOW, tlsProbe?: TlsProbe) {
  const app = createTestApp({ mailcow: fakeMailcow(opts), now, ...(tlsProbe ? { tlsProbe } : {}) });
  await registerSuperAdmin(app);
  const sa = (await loginAs(app, SUPER_ADMIN.email, SUPER_ADMIN.password)).accessToken;
  return { app, sa };
}
const groupsOf = (body: { groups: { group: string; status: string }[] }) =>
  Object.fromEntries(body.groups.map((x) => [x.group, x.status]));

describe('auth', () => {
  it('requires a token', async () => {
    const { app } = await setup();
    expect((await request(app).get('/api/monitoring/health')).status).toBe(401);
  });
  it('VIEWER may read monitoring', async () => {
    const { app } = await setup();
    const v = await createUserAndLogin(app, 'VIEWER');
    expect((await request(app).get('/api/monitoring/health').set(auth(v.token))).status).toBe(200);
  });
});

describe('GET /api/monitoring/health', () => {
  it('reports api, database, mailcow version', async () => {
    const { app, sa } = await setup();
    const r = await request(app).get('/api/monitoring/health').set(auth(sa));
    expect(r.body).toEqual({
      api: 'ok',
      database: 'ok',
      mailcow: { state: 'connected', lastSuccessAt: null, lastError: null, consecutiveFailures: 0, version: '2026-12a' },
    });
  });
  it('database down does not throw', async () => {
    const { sa } = await setup();
    const broken = new Proxy(testPrisma, {
      get: (t, p, r) => (p === '$queryRaw' ? () => Promise.reject(new Error('db')) : Reflect.get(t, p, r)),
    });
    const app2 = createApp({ config: testConfig, prisma: broken, mailcow: fakeMailcow() });
    const r = await request(app2).get('/api/monitoring/health').set(auth(sa));
    expect(r.status).toBe(200);
    expect(r.body.database).toBe('down');
  });
});

describe('GET /api/monitoring/services', () => {
  it('maps groups and rolls up', async () => {
    const { app, sa } = await setup();
    const r = await request(app).get('/api/monitoring/services').set(auth(sa));
    expect(r.status).toBe(200);
    expect(r.body.services.find((s: { name: string }) => s.name === 'postfix-mailcow')).toMatchObject({ group: 'smtp', state: 'running' });
    expect(r.body.services.find((s: { name: string }) => s.name === 'nginx-mailcow').group).toBe('other');
    expect(groupsOf(r.body)).toMatchObject({ smtp: 'up', imap: 'up', webmail: 'up', spam: 'up', antivirus: 'up', database: 'up' });
  });
  it('exited postfix -> smtp down; mixed -> partial; absent -> unknown', async () => {
    const { app, sa } = await setup({
      containers: [
        { name: 'postfix-mailcow', state: 'exited' },
        { name: 'dovecot-mailcow', state: 'running' },
        { name: 'dovecot-2', state: 'exited' },
      ],
    });
    const g = groupsOf((await request(app).get('/api/monitoring/services').set(auth(sa))).body);
    expect(g.smtp).toBe('down');
    expect(g.imap).toBe('partial');
    expect(g.webmail).toBe('unknown');
  });
  it('Mailcow down -> 200, all groups unknown, mailcow.state down', async () => {
    const { app, sa } = await setup({ down: true });
    const r = await request(app).get('/api/monitoring/services').set(auth(sa));
    expect(r.status).toBe(200);
    expect(r.body.services).toEqual([]);
    expect(r.body.groups.every((x: { status: string }) => x.status === 'unknown')).toBe(true);
    expect(r.body.mailcow.state).toBe('down');
  });
  it('writes at most one ServerStatus row per 60 s', async () => {
    let t = NOW.getTime();
    const { app, sa } = await setup({}, () => new Date(t));
    await request(app).get('/api/monitoring/services').set(auth(sa));
    t += 30_000;
    await request(app).get('/api/monitoring/services').set(auth(sa));
    expect(await testPrisma.serverStatus.count()).toBe(1);
    t += 31_000;
    await request(app).get('/api/monitoring/services').set(auth(sa));
    expect(await testPrisma.serverStatus.count()).toBe(2);
    const row = await testPrisma.serverStatus.findFirstOrThrow({ orderBy: { checkedAt: 'asc' } });
    expect(row).toMatchObject({ mailcowReachable: true, mailcowVersion: '2026-12a' });
  });
  it('records unreachable status when Mailcow is down', async () => {
    const { app, sa } = await setup({ down: true });
    await request(app).get('/api/monitoring/services').set(auth(sa));
    expect(await testPrisma.serverStatus.findFirstOrThrow()).toMatchObject({ mailcowReachable: false, error: 'MAILCOW_UNAVAILABLE' });
  });
});

describe('GET /api/monitoring/resources', () => {
  it('maps host and vmail percent', async () => {
    const { app, sa } = await setup();
    const r = await request(app).get('/api/monitoring/resources').set(auth(sa));
    expect(r.body.host).toEqual({ cpuCores: 4, cpuUsagePercent: 7.5, memoryTotalBytes: 8589934592, memoryUsagePercent: 41.2, uptimeSec: 864000 });
    expect(r.body.vmail).toEqual({ disk: '/dev/x', used: '66G', total: '100G', usedPercent: 66 });
  });
  it('Mailcow down -> 200 with nulls', async () => {
    const { app, sa } = await setup({ down: true });
    const r = await request(app).get('/api/monitoring/resources').set(auth(sa));
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ host: null, vmail: null, mailcow: { state: 'down' } });
  });
});

describe('GET /api/monitoring/tls', () => {
  it('uses the injected probe on mailHostname:443', async () => {
    const calls: [string, number][] = [];
    const probe: TlsProbe = async (h, p) => {
      calls.push([h, p]);
      return { validTo: new Date(NOW.getTime() + 5 * 86_400_000 + 1000).toISOString(), issuer: 'LE' };
    };
    const { app, sa } = await setup({}, () => NOW, probe);
    const r = await request(app).get('/api/monitoring/tls').set(auth(sa));
    expect(r.body).toMatchObject({ status: 'expiring', daysRemaining: 5, issuer: 'LE' });
    expect(calls).toEqual([['mail.company.uz', 443]]);
  });
  it('unreachable', async () => {
    const { app, sa } = await setup({}, () => NOW, async () => null);
    expect((await request(app).get('/api/monitoring/tls').set(auth(sa))).body.status).toBe('unreachable');
  });
});
