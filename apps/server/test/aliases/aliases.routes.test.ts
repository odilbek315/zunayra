import { pino } from 'pino';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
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

async function mkDomain(app: Parameters<typeof request>[0], sa: string, body: Record<string, unknown> = {}) {
  const r = await request(app).post('/api/domains').set(auth(sa)).send({ name: 'company.uz', ...body });
  expect(r.status).toBe(201);
  return r.body.domain as { id: string; name: string };
}

const mkAlias = (app: Parameters<typeof request>[0], t: string, domainId: string, address: string, goto: string[], extra: Record<string, unknown> = {}) =>
  request(app).post('/api/aliases').set(auth(t)).send({ domainId, address, goto, ...extra });

describe('aliases', () => {
  it('creates with 2 recipients, normalizes, stores mailcowId, active:1', async () => {
    const { app, sa, svc } = await setup();
    const d = await mkDomain(app, sa);
    const r = await mkAlias(app, sa, d.id, ' Sales@Company.UZ ', ['A@company.uz ', 'b@company.uz', 'a@company.uz']);
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ address: 'sales@company.uz', goto: ['a@company.uz', 'b@company.uz'], isActive: true });
    const mc = await svc.getAlias('sales@company.uz');
    expect(mc?.goto).toEqual(['a@company.uz', 'b@company.uz']);
    expect(mc?.active).toBe(true);
    const mockRow = mock.state.aliases.find((a) => a.address === 'sales@company.uz');
    expect(mockRow?.active).toBe(1);
    const row = await testPrisma.mailAlias.findFirstOrThrow();
    expect(row.mailcowId).toBe(mc?.id);
    expect(await testPrisma.auditLog.count({ where: { action: 'alias.create', result: 'SUCCESS' } })).toBe(1);
  });

  it('external recipients are allowed', async () => {
    const { app, sa } = await setup();
    const d = await mkDomain(app, sa);
    expect((await mkAlias(app, sa, d.id, 'x@company.uz', ['someone@gmail.com'])).status).toBe(201);
  });

  it('address in another domain -> 400; invalid email / empty goto -> 400', async () => {
    const { app, sa } = await setup();
    const d = await mkDomain(app, sa);
    expect((await mkAlias(app, sa, d.id, 'x@other.uz', ['a@company.uz'])).status).toBe(400);
    expect((await mkAlias(app, sa, d.id, 'nope', ['a@company.uz'])).status).toBe(400);
    expect((await mkAlias(app, sa, d.id, 'x@company.uz', [])).status).toBe(400);
  });

  it('duplicate of a mailbox or alias -> 409; maxAliases enforced', async () => {
    const { app, sa } = await setup();
    const d = await mkDomain(app, sa, { maxAliases: 1 });
    const box = await request(app).post('/api/mailboxes').set(auth(sa)).send({ domainId: d.id, localPart: 'info', displayName: 'I', password: 'Sup3rSecretPw99' });
    expect(box.status).toBe(201);
    expect((await mkAlias(app, sa, d.id, 'info@company.uz', ['a@company.uz'])).status).toBe(409);
    expect((await mkAlias(app, sa, d.id, 'sales@company.uz', ['a@company.uz'])).status).toBe(201);
    expect((await mkAlias(app, sa, d.id, 'sales@company.uz', ['a@company.uz'])).status).toBe(409);
    const r = await mkAlias(app, sa, d.id, 'other@company.uz', ['a@company.uz']);
    expect(r.status).toBe(409);
    expect(r.body.error.message).toBe('Alias limit reached');
  });

  it('Mailcow down -> 503, no local row, FAILURE audit', async () => {
    const { app, sa } = await setup();
    const d = await mkDomain(app, sa);
    await fetch(`${mock.url}/__mock/fail-next`, {
      method: 'POST',
      headers: { 'X-API-Key': mock.apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'http500' }),
    });
    const r = await mkAlias(app, sa, d.id, 'x@company.uz', ['a@company.uz']);
    expect(r.status).toBe(503);
    expect(await testPrisma.mailAlias.count()).toBe(0);
    expect(await testPrisma.auditLog.count({ where: { action: 'alias.create', result: 'FAILURE' } })).toBe(1);
  });

  it('re-read failure after Mailcow created it is recovered', async () => {
    let calls = 0;
    const { app, sa } = await setup((path, body) => {
      if (path === 'get/alias/x@company.uz' && calls++ === 0) return {};
      return body;
    });
    const d = await mkDomain(app, sa);
    const r = await mkAlias(app, sa, d.id, 'x@company.uz', ['a@company.uz']);
    expect(r.status).toBe(201);
    expect(await testPrisma.mailAlias.count()).toBe(1);
  });

  it('local write failure -> 500 run sync', async () => {
    const { app, sa } = await setup();
    const d = await mkDomain(app, sa);
    const spy = vi.spyOn(testPrisma.mailAlias, 'create').mockRejectedValueOnce(new Error('db down'));
    const r = await mkAlias(app, sa, d.id, 'x@company.uz', ['a@company.uz']);
    spy.mockRestore();
    expect(r.status).toBe(500);
    expect(r.body.error.message).toBe('Created in Mailcow but not saved locally; run sync');
  });

  it('VIEWER -> 403; unscoped DOMAIN_ADMIN -> 404', async () => {
    const { app, sa } = await setup();
    const d = await mkDomain(app, sa);
    const viewer = await createUserAndLogin(app, 'VIEWER');
    expect((await mkAlias(app, viewer.token, d.id, 'x@company.uz', ['a@company.uz'])).status).toBe(403);
    const da = await createUserAndLogin(app, 'DOMAIN_ADMIN');
    expect((await mkAlias(app, da.token, d.id, 'x@company.uz', ['a@company.uz'])).status).toBe(404);
  });

  it('list filters, get, cross-tenant 404', async () => {
    const { app, sa } = await setup();
    const d = await mkDomain(app, sa);
    const id = (await mkAlias(app, sa, d.id, 'sales@company.uz', ['a@company.uz'])).body.id as string;
    await mkAlias(app, sa, d.id, 'hr@company.uz', ['b@company.uz']);
    const l = await request(app).get('/api/aliases').query({ domainId: d.id, search: 'SAL' }).set(auth(sa));
    expect(l.body).toMatchObject({ total: 1, page: 1 });
    expect(l.body.items[0].managedByGroup).toBeUndefined();
    const g = await request(app).get(`/api/aliases/${id}`).set(auth(sa));
    expect(g.body).toMatchObject({ address: 'sales@company.uz', managedByGroup: false });
    const da = await createUserAndLogin(app, 'DOMAIN_ADMIN');
    expect((await request(app).get(`/api/aliases/${id}`).set(auth(da.token))).status).toBe(404);
    expect((await request(app).get('/api/aliases/nope').set(auth(sa))).status).toBe(404);
  });

  it('PUT updates goto/active in Mailcow and locally', async () => {
    const { app, sa, svc } = await setup();
    const d = await mkDomain(app, sa);
    const id = (await mkAlias(app, sa, d.id, 'sales@company.uz', ['a@company.uz'])).body.id as string;
    const r = await request(app).put(`/api/aliases/${id}`).set(auth(sa)).send({ goto: ['b@company.uz', 'c@company.uz'], isActive: false });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ goto: ['b@company.uz', 'c@company.uz'], isActive: false });
    const mc = await svc.getAlias('sales@company.uz');
    expect(mc).toMatchObject({ goto: ['b@company.uz', 'c@company.uz'], active: false });
    expect((await request(app).put(`/api/aliases/${id}`).set(auth(sa)).send({})).status).toBe(400);
  });

  it('group-managed alias is read-only (409) and flagged on GET', async () => {
    const { app, sa } = await setup((path, body) => {
      if (path.startsWith('get/alias/') && body && typeof body === 'object' && !Array.isArray(body)) return { ...body, group_id: 7 };
      return body;
    });
    const d = await mkDomain(app, sa);
    const id = (await mkAlias(app, sa, d.id, 'grp@company.uz', ['a@company.uz'])).body.id as string;
    expect((await request(app).get(`/api/aliases/${id}`).set(auth(sa))).body.managedByGroup).toBe(true);
    const put = await request(app).put(`/api/aliases/${id}`).set(auth(sa)).send({ isActive: false });
    expect(put.status).toBe(409);
    expect(put.body.error.message).toBe('Managed by a Mailcow mailbox group');
    const del = await request(app).delete(`/api/aliases/${id}`).set(auth(sa)).send({ confirm: 'grp@company.uz' });
    expect(del.status).toBe(409);
    expect(mock.state.aliases.some((a) => a.address === 'grp@company.uz')).toBe(true);
  });

  it('DELETE needs confirm; removes both sides', async () => {
    const { app, sa, svc } = await setup();
    const d = await mkDomain(app, sa);
    const id = (await mkAlias(app, sa, d.id, 'sales@company.uz', ['a@company.uz'])).body.id as string;
    expect((await request(app).delete(`/api/aliases/${id}`).set(auth(sa)).send({})).status).toBe(400);
    expect((await request(app).delete(`/api/aliases/${id}`).set(auth(sa)).send({ confirm: 'sales@company.uz' })).status).toBe(200);
    expect(await svc.getAlias('sales@company.uz')).toBeNull();
    expect(await testPrisma.mailAlias.count()).toBe(0);
  });
});
