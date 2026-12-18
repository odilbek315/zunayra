import { pino } from 'pino';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MailcowClient } from '../src/mailcow/client.js';
import { MailcowService } from '../src/mailcow/service.js';
import { SUPER_ADMIN, createTestApp, createUserAndLogin, testConfig } from './helpers/auth.js';
import { resetDb, testPrisma } from './helpers/db.js';
import { startMock, type StartedMock } from './helpers/mock-mailcow.js';
import { fakeResolver } from './dns/fake-resolver.js';

let mock: StartedMock;
beforeAll(async () => {
  mock = await startMock();
});
afterAll(async () => {
  await mock.close();
});
beforeEach(async () => {
  mock.state.clear();
  await resetDb(testPrisma);
});

const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

function setup() {
  const client = new MailcowClient({
    baseUrl: mock.url,
    apiKey: mock.apiKey,
    timeoutMs: 2000,
    retries: 0,
    retryBaseMs: 1,
    logger: pino({ level: 'silent' }),
  });
  const mailcow = new MailcowService(client);
  const dns = fakeResolver({
    resolveMx: [{ exchange: 'mail.company.uz', priority: 10 }],
    resolveTxt: [['v=spf1 mx -all']],
    resolveCname: ['mail.company.uz'],
  });
  return createTestApp({ mailcow, dns });
}

describe('end-to-end smoke flow', () => {
  it('register -> login -> domain -> mailbox -> alias -> dns-check -> overview -> audit', async () => {
    const app = setup();
    expect((await request(app).post('/api/auth/register').send(SUPER_ADMIN)).status).toBe(201);
    const login = await request(app).post('/api/auth/login').send({ email: SUPER_ADMIN.email, password: SUPER_ADMIN.password });
    expect(login.status).toBe(200);
    const sa = login.body.accessToken as string;

    const dom = await request(app).post('/api/domains').set(auth(sa)).send({ name: 'company.uz' });
    expect(dom.status).toBe(201);
    const domainId = dom.body.domain.id as string;

    const mb = await request(app)
      .post('/api/mailboxes')
      .set(auth(sa))
      .send({ domainId, localPart: 'ali', displayName: 'Ali', password: 'MailboxPass12345' });
    expect(mb.status).toBe(201);

    const al = await request(app)
      .post('/api/aliases')
      .set(auth(sa))
      .send({ domainId, address: 'info@company.uz', goto: ['ali@company.uz'] });
    expect(al.status).toBe(201);

    const dnsRes = await request(app).get(`/api/domains/${domainId}/dns-check`).set(auth(sa));
    expect(dnsRes.status).toBe(200);
    expect(dnsRes.body.results.length).toBeGreaterThan(0);

    const ov = await request(app).get('/api/statistics/overview').set(auth(sa));
    expect(ov.status).toBe(200);

    const logs = await request(app).get('/api/audit-logs').set(auth(sa));
    expect(logs.status).toBe(200);
    expect(logs.body.items.length).toBeGreaterThanOrEqual(5);
  });
});

describe('settings and webmail endpoints', () => {
  it('GET /api/settings is SUPER_ADMIN only and leaks no secrets', async () => {
    const app = setup();
    await request(app).post('/api/auth/register').send(SUPER_ADMIN);
    const login = await request(app).post('/api/auth/login').send({ email: SUPER_ADMIN.email, password: SUPER_ADMIN.password });
    const sa = login.body.accessToken as string;
    const r = await request(app).get('/api/settings').set(auth(sa));
    expect(r.status).toBe(200);
    expect(r.body.mailHostname).toBe('mail.company.uz');
    expect(r.body.webmailUrl).toBe(testConfig.webmailUrl);
    expect(r.body.mailcow.baseUrl).toBe(testConfig.mailcow.baseUrl);
    expect(r.body.mailcow.connection.state).toBeDefined();
    expect(r.body.corsOrigins).toEqual(['http://localhost:5173']);
    const text = JSON.stringify(r.body);
    expect(text).not.toContain(testConfig.mailcow.apiKey);
    expect(text).not.toContain(testConfig.jwtAccessSecret);
    expect(text).not.toContain(testConfig.jwtRefreshSecret);

    const admin = await createUserAndLogin(app, 'ADMIN');
    expect((await request(app).get('/api/settings').set(auth(admin.token))).status).toBe(403);
    expect((await request(app).get('/api/settings')).status).toBe(401);
  });

  it('GET /api/webmail works for any authenticated user', async () => {
    const app = setup();
    await request(app).post('/api/auth/register').send(SUPER_ADMIN);
    const u = await createUserAndLogin(app, 'VIEWER');
    const r = await request(app).get('/api/webmail').set(auth(u.token));
    expect(r.status).toBe(200);
    expect(r.body).toEqual({
      url: testConfig.webmailUrl,
      sso: false,
      note: 'Sign in with your mailbox address and password',
    });
    expect((await request(app).get('/api/webmail')).status).toBe(401);
  });
});
