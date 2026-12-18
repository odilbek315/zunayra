import { pino } from 'pino';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MailcowClient } from '../../src/mailcow/client.js';
import { MailcowService } from '../../src/mailcow/service.js';
import { SUPER_ADMIN, createTestApp, createUserAndLogin, loginAs, registerSuperAdmin } from '../helpers/auth.js';
import { resetDb, testPrisma } from '../helpers/db.js';
import { startMock, type StartedMock } from '../helpers/mock-mailcow.js';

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
const PW = 'Sup3rSecretPw99';

function makeService(patchGet?: (path: string, body: unknown) => unknown) {
  const fetchImpl = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const res = await fetch(input, init);
    const url = String(input);
    if (!patchGet || init?.method === 'POST') return res;
    const path = url.slice(url.indexOf('/api/v1/') + '/api/v1/'.length);
    return new Response(JSON.stringify(patchGet(decodeURIComponent(path), await res.json())), { status: 200 });
  }) as typeof fetch;
  const client = new MailcowClient({
    baseUrl: mock.url,
    apiKey: mock.apiKey,
    timeoutMs: 400,
    retries: 0,
    retryBaseMs: 1,
    logger: pino({ level: 'silent' }),
    fetchImpl,
  });
  return new MailcowService(client);
}

async function setup(patchGet?: (path: string, body: unknown) => unknown) {
  const svc = makeService(patchGet);
  const app = createTestApp({ mailcow: svc });
  await registerSuperAdmin(app);
  const { accessToken } = await loginAs(app, SUPER_ADMIN.email, SUPER_ADMIN.password);
  return { app, sa: accessToken, svc };
}

const failNext = async (mode: 'timeout' | 'http500') => {
  const r = await fetch(`${mock.url}/__mock/fail-next`, {
    method: 'POST',
    headers: { 'X-API-Key': mock.apiKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({ mode }),
  });
  if (!r.ok) throw new Error(`fail-next ${r.status}`);
};

async function mkDomain(app: Parameters<typeof request>[0], sa: string, body: Record<string, unknown> = {}) {
  const r = await request(app).post('/api/domains').set(auth(sa)).send({ name: 'company.uz', ...body });
  expect(r.status).toBe(201);
  return r.body.domain as { id: string; name: string };
}

async function mkBox(app: Parameters<typeof request>[0], sa: string, domainId: string, localPart = 'info', extra: Record<string, unknown> = {}) {
  return request(app).post('/api/mailboxes').set(auth(sa)).send({ domainId, localPart, displayName: 'Info Box', password: PW, ...extra });
}

describe('POST /api/mailboxes', () => {
  it('creates in Mailcow and locally; password never leaks', async () => {
    const { app, sa, svc } = await setup();
    const d = await mkDomain(app, sa);
    const r = await mkBox(app, sa, d.id, ' Info ');
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ address: 'info@company.uz', quotaMiB: 1024, usedBytes: '0', status: 'ACTIVE', syncStatus: 'SYNCED', domain: { name: 'company.uz' } });
    expect((await svc.getMailbox('info@company.uz'))?.quotaBytes).toBe(1024 * 1024 * 1024);

    const audits = JSON.stringify(await testPrisma.auditLog.findMany());
    const rows = JSON.stringify(await testPrisma.mailbox.findMany(), (_k, v) => (typeof v === 'bigint' ? v.toString() : v));
    for (const blob of [JSON.stringify(r.body), audits, rows]) expect(blob).not.toContain(PW);
    const audit = await testPrisma.auditLog.findFirstOrThrow({ where: { action: 'mailbox.create' } });
    expect(audit).toMatchObject({ result: 'SUCCESS', entityId: r.body.id });
  });

  it('validation errors do not echo the password', async () => {
    const { app, sa } = await setup();
    const d = await mkDomain(app, sa);
    const r = await mkBox(app, sa, d.id, 'info', { password: 'NoDigitsHereAtAll' });
    expect(r.status).toBe(400);
    expect(JSON.stringify(r.body)).not.toContain('NoDigitsHereAtAll');
    expect((await mkBox(app, sa, d.id, 'a..b')).status).toBe(400);
  });

  it('limit reached -> 409 and no second Mailcow mailbox', async () => {
    const { app, sa } = await setup();
    const d = await mkDomain(app, sa, { maxMailboxes: 1 });
    expect((await mkBox(app, sa, d.id, 'one')).status).toBe(201);
    const r = await mkBox(app, sa, d.id, 'two');
    expect(r.status).toBe(409);
    expect(r.body.error.message).toBe('Mailbox limit reached');
    expect(mock.state.mailboxes.size).toBe(1);
  });

  it('storage limit -> 409; quota above domain max -> 400', async () => {
    const { app, sa } = await setup();
    const d = await mkDomain(app, sa, { totalQuotaMiB: 2048, defaultMailboxQuotaMiB: 1024, maxMailboxQuotaMiB: 1536 });
    expect((await mkBox(app, sa, d.id, 'a', { quotaMiB: 1500 })).status).toBe(201);
    const r = await mkBox(app, sa, d.id, 'b', { quotaMiB: 1000 });
    expect(r.status).toBe(409);
    expect(r.body.error.message).toBe('Domain storage limit exceeded');
    expect((await mkBox(app, sa, d.id, 'c', { quotaMiB: 1600 })).status).toBe(400);
  });

  it('duplicate address -> 409', async () => {
    const { app, sa } = await setup();
    const d = await mkDomain(app, sa);
    await mkBox(app, sa, d.id);
    expect((await mkBox(app, sa, d.id, 'INFO')).status).toBe(409);
  });

  it('VIEWER -> 403; DOMAIN_ADMIN without membership -> 404', async () => {
    const { app, sa } = await setup();
    const d = await mkDomain(app, sa);
    const viewer = await createUserAndLogin(app, 'VIEWER');
    expect((await mkBox(app, viewer.token, d.id)).status).toBe(403);
    const da = await createUserAndLogin(app, 'DOMAIN_ADMIN');
    expect((await mkBox(app, da.token, d.id)).status).toBe(404);
    await testPrisma.domainMember.create({ data: { userId: da.user.id, domainId: d.id } });
    expect((await mkBox(app, da.token, d.id)).status).toBe(201);
  });

  it('Mailcow timeout -> 503, no local row, FAILURE audit', async () => {
    const { app, sa } = await setup();
    const d = await mkDomain(app, sa);
    await failNext('timeout');
    const r = await mkBox(app, sa, d.id);
    expect(r.status).toBe(503);
    expect(await testPrisma.mailbox.count()).toBe(0);
    expect(await testPrisma.auditLog.count({ where: { action: 'mailbox.create', result: 'FAILURE' } })).toBe(1);
  });

  it('local insert failure after Mailcow success -> 500 + FAILURE audit', async () => {
    const { app, sa, svc } = await setup();
    const d = await mkDomain(app, sa);
    const mailbox = new Proxy(testPrisma.mailbox, {
      get(t, p) {
        if (p === 'create') return async () => { throw new Error('simulated'); };
        const v = Reflect.get(t, p, t);
        return typeof v === 'function' ? v.bind(t) : v;
      },
    });
    const prisma = new Proxy(testPrisma, {
      get(t, p) {
        if (p === 'mailbox') return mailbox;
        const v = Reflect.get(t, p, t);
        return typeof v === 'function' ? v.bind(t) : v;
      },
    });
    const app2 = createTestApp({ mailcow: svc, prisma: prisma as typeof testPrisma });
    const r = await mkBox(app2, sa, d.id);
    expect(r.status).toBe(500);
    expect(r.body.error.message).toBe('Created in Mailcow but not saved locally; run sync');
    expect(mock.state.mailboxes.has('info@company.uz')).toBe(true);
    const a = await testPrisma.auditLog.findFirstOrThrow({ where: { action: 'mailbox.create', result: 'FAILURE' } });
    expect(a.organizationId).not.toBeNull();
    expect(JSON.stringify(a.details)).not.toContain(PW);
  });
});

describe('GET /api/mailboxes', () => {
  it('lists with case-insensitive search, status and domain filters; scoped', async () => {
    const { app, sa } = await setup();
    const d = await mkDomain(app, sa);
    const d2 = await mkDomain(app, sa, { name: 'other.uz' });
    await mkBox(app, sa, d.id, 'info');
    await mkBox(app, sa, d2.id, 'sales');
    const r = await request(app).get('/api/mailboxes').query({ search: ' INFO@company ' }).set(auth(sa));
    expect(r.status).toBe(200);
    expect(r.body.items.map((i: { address: string }) => i.address)).toEqual(['info@company.uz']);
    expect((await request(app).get('/api/mailboxes').query({ search: 'info box' }).set(auth(sa))).body.total).toBe(2);
    expect((await request(app).get('/api/mailboxes').query({ domainId: d2.id }).set(auth(sa))).body.total).toBe(1);
    expect((await request(app).get('/api/mailboxes').query({ status: 'DISABLED' }).set(auth(sa))).body.total).toBe(0);
    const da = await createUserAndLogin(app, 'DOMAIN_ADMIN');
    expect((await request(app).get('/api/mailboxes').set(auth(da.token))).body.total).toBe(0);
  });
});

describe('GET /api/mailboxes/:id', () => {
  it('refreshes usage from Mailcow and returns lastLogin + webmailUrl', async () => {
    const { app, sa } = await setup((path, body) => {
      if (path === 'get/mailbox/info@company.uz') return { ...(body as object), quota_used: 5_000_000_000, messages: 7 };
      return body;
    });
    const d = await mkDomain(app, sa);
    const id = (await mkBox(app, sa, d.id)).body.id as string;
    const r = await request(app).get(`/api/mailboxes/${id}`).set(auth(sa));
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ usedBytes: '5000000000', messageCount: 7, mailcowStatus: 'ok', webmailUrl: 'https://mail.company.uz/SOGo' });
    expect(r.body.lastLogin).toBeTruthy();
    expect((await testPrisma.mailbox.findUniqueOrThrow({ where: { id } })).usedBytes).toBe(5_000_000_000n);
  });

  it('Mailcow down -> local data with mailcowStatus unavailable', async () => {
    const { app, sa } = await setup();
    const d = await mkDomain(app, sa);
    const id = (await mkBox(app, sa, d.id)).body.id as string;
    await failNext('timeout');
    const r = await request(app).get(`/api/mailboxes/${id}`).set(auth(sa));
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ mailcowStatus: 'unavailable', address: 'info@company.uz' });
  });

  it('out-of-scope or unknown -> 404', async () => {
    const { app, sa } = await setup();
    const d = await mkDomain(app, sa);
    const id = (await mkBox(app, sa, d.id)).body.id as string;
    const da = await createUserAndLogin(app, 'DOMAIN_ADMIN');
    expect((await request(app).get(`/api/mailboxes/${id}`).set(auth(da.token))).status).toBe(404);
    expect((await request(app).get('/api/mailboxes/nope').set(auth(sa))).status).toBe(404);
  });
});

describe('PUT /api/mailboxes/:id', () => {
  it('updates name, quota and status in Mailcow and locally', async () => {
    const { app, sa } = await setup();
    const d = await mkDomain(app, sa);
    const id = (await mkBox(app, sa, d.id)).body.id as string;
    const r = await request(app).put(`/api/mailboxes/${id}`).set(auth(sa)).send({ displayName: 'New', quotaMiB: 2048, status: 'DISABLED' });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ displayName: 'New', quotaMiB: 2048, status: 'DISABLED' });
    expect(mock.state.mailboxes.get('info@company.uz')).toMatchObject({ name: 'New', quota: 2048, active: 0 });
  });

  it('quota below usedBytes -> 409 with details', async () => {
    const { app, sa } = await setup((path, body) =>
      path === 'get/mailbox/info@company.uz' ? { ...(body as object), quota_used: 3 * 1024 * 1024 } : body,
    );
    const d = await mkDomain(app, sa);
    const id = (await mkBox(app, sa, d.id)).body.id as string;
    const r = await request(app).put(`/api/mailboxes/${id}`).set(auth(sa)).send({ quotaMiB: 2 });
    expect(r.status).toBe(409);
    expect(r.body.error.details).toEqual({ usedBytes: String(3 * 1024 * 1024), requestedQuotaMiB: 2 });
    expect(mock.state.mailboxes.get('info@company.uz')?.quota).toBe(1024);
  });

  it('quota raise beyond domain total -> 409 (self excluded from the sum)', async () => {
    const { app, sa } = await setup();
    const d = await mkDomain(app, sa, { totalQuotaMiB: 2048, defaultMailboxQuotaMiB: 1024, maxMailboxQuotaMiB: 2048 });
    const a = (await mkBox(app, sa, d.id, 'a')).body.id as string;
    await mkBox(app, sa, d.id, 'b');
    expect((await request(app).put(`/api/mailboxes/${a}`).set(auth(sa)).send({ quotaMiB: 1024 })).status).toBe(200);
    expect((await request(app).put(`/api/mailboxes/${a}`).set(auth(sa)).send({ quotaMiB: 1500 })).status).toBe(409);
  });

  it('empty body -> 400', async () => {
    const { app, sa } = await setup();
    const d = await mkDomain(app, sa);
    const id = (await mkBox(app, sa, d.id)).body.id as string;
    expect((await request(app).put(`/api/mailboxes/${id}`).set(auth(sa)).send({})).status).toBe(400);
  });
});

describe('status actions and reset-password', () => {
  it('disable / block-login / enable map to active 0 / 2 / 1', async () => {
    const { app, sa } = await setup();
    const d = await mkDomain(app, sa);
    const id = (await mkBox(app, sa, d.id)).body.id as string;
    const act = async (p: string) => request(app).post(`/api/mailboxes/${id}/${p}`).set(auth(sa));
    let r = await act('disable');
    expect(r.status).toBe(200);
    expect(r.body.status).toBe('DISABLED');
    expect(mock.state.mailboxes.get('info@company.uz')?.active).toBe(0);
    r = await act('block-login');
    expect(r.body.status).toBe('LOGIN_DISABLED');
    expect(mock.state.mailboxes.get('info@company.uz')?.active).toBe(2);
    r = await act('enable');
    expect(r.body.status).toBe('ACTIVE');
    expect(mock.state.mailboxes.get('info@company.uz')?.active).toBe(1);
    expect(await testPrisma.auditLog.count({ where: { action: 'mailbox.block_login', result: 'SUCCESS' } })).toBe(1);
  });

  it('reset-password -> 204, audited without the password; weak -> 400', async () => {
    const { app, sa } = await setup();
    const d = await mkDomain(app, sa);
    const id = (await mkBox(app, sa, d.id)).body.id as string;
    const NEW = 'BrandNewPw12345';
    const r = await request(app).post(`/api/mailboxes/${id}/reset-password`).set(auth(sa)).send({ password: NEW });
    expect(r.status).toBe(204);
    expect(JSON.stringify(await testPrisma.auditLog.findMany())).not.toContain(NEW);
    expect(await testPrisma.auditLog.count({ where: { action: 'mailbox.reset_password', result: 'SUCCESS' } })).toBe(1);
    const bad = await request(app).post(`/api/mailboxes/${id}/reset-password`).set(auth(sa)).send({ password: 'short' });
    expect(bad.status).toBe(400);
    expect(JSON.stringify(bad.body)).not.toContain('short');
  });
});

describe('DELETE /api/mailboxes/:id', () => {
  it('wrong confirm -> 400 and nothing deleted', async () => {
    const { app, sa } = await setup();
    const d = await mkDomain(app, sa);
    const id = (await mkBox(app, sa, d.id)).body.id as string;
    const r = await request(app).delete(`/api/mailboxes/${id}`).set(auth(sa)).send({ confirm: 'wrong@company.uz' });
    expect(r.status).toBe(400);
    expect(mock.state.mailboxes.size).toBe(1);
    expect(await testPrisma.mailbox.count()).toBe(1);
  });

  it('deletes in Mailcow and locally; fixes local aliases (empty goto -> ORPHANED)', async () => {
    const { app, sa } = await setup();
    const d = await mkDomain(app, sa);
    const id = (await mkBox(app, sa, d.id)).body.id as string;
    await mkBox(app, sa, d.id, 'other');
    await testPrisma.mailAlias.createMany({
      data: [
        { address: 'sole@company.uz', domainId: d.id, goto: ['info@company.uz'] },
        { address: 'both@company.uz', domainId: d.id, goto: ['info@company.uz', 'other@company.uz'] },
      ],
    });
    const r = await request(app).delete(`/api/mailboxes/${id}`).set(auth(sa)).send({ confirm: 'info@company.uz' });
    expect(r.status).toBe(200);
    expect(r.body.message).toMatch(/all stored mail deleted/);
    expect(mock.state.mailboxes.has('info@company.uz')).toBe(false);
    expect(await testPrisma.mailbox.count()).toBe(1);
    const sole = await testPrisma.mailAlias.findUniqueOrThrow({ where: { address: 'sole@company.uz' } });
    expect(sole).toMatchObject({ goto: [], syncStatus: 'ORPHANED' });
    const both = await testPrisma.mailAlias.findUniqueOrThrow({ where: { address: 'both@company.uz' } });
    expect(both.goto).toEqual(['other@company.uz']);
    expect(await testPrisma.auditLog.count({ where: { action: 'mailbox.delete', result: 'SUCCESS' } })).toBe(1);
  });
});
