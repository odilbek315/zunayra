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

const mkDl = (app: Parameters<typeof request>[0], t: string, domainId: string, extra: Record<string, unknown> = {}) =>
  request(app).post('/api/distribution-lists').set(auth(t)).send({
    domainId,
    name: 'Sales',
    address: 'sales@company.uz',
    members: ['a@company.uz', 'b@company.uz'],
    ...extra,
  });

describe('distribution lists', () => {
  it('creates Mailcow alias + local alias + DL', async () => {
    const { app, sa, svc } = await setup();
    const d = await mkDomain(app, sa);
    const r = await mkDl(app, sa, d.id, { address: ' Sales@Company.UZ ', description: 'Sales team' });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ name: 'Sales', address: 'sales@company.uz', members: ['a@company.uz', 'b@company.uz'], description: 'Sales team' });
    expect((await svc.getAlias('sales@company.uz'))?.goto).toEqual(['a@company.uz', 'b@company.uz']);
    expect(await testPrisma.mailAlias.count()).toBe(1);
    expect(await testPrisma.distributionList.count()).toBe(1);
    expect(await testPrisma.auditLog.count({ where: { action: 'distribution_list.create', result: 'SUCCESS' } })).toBe(1);
  });

  it('name or address conflict -> 409 without calling Mailcow', async () => {
    const { app, sa } = await setup();
    const d = await mkDomain(app, sa);
    await mkDl(app, sa, d.id);
    const before = mock.state.aliases.length;
    expect((await mkDl(app, sa, d.id, { address: 'other@company.uz' })).status).toBe(409);
    expect((await mkDl(app, sa, d.id, { name: 'Other' })).status).toBe(409);
    expect(mock.state.aliases.length).toBe(before);
  });

  it('address in another domain -> 400', async () => {
    const { app, sa } = await setup();
    const d = await mkDomain(app, sa);
    expect((await mkDl(app, sa, d.id, { address: 'x@other.uz' })).status).toBe(400);
  });

  it('local failure after Mailcow -> 500 run sync, nothing half-saved', async () => {
    const { app, sa } = await setup();
    const d = await mkDomain(app, sa);
    const spy = vi.spyOn(testPrisma, '$transaction').mockRejectedValueOnce(new Error('db down'));
    const r = await mkDl(app, sa, d.id);
    spy.mockRestore();
    expect(r.status).toBe(500);
    expect(r.body.error.message).toBe('Created in Mailcow but not saved locally; run sync');
    expect(await testPrisma.mailAlias.count()).toBe(0);
  });

  it('members add/remove updates the Mailcow goto; removing last member -> 400', async () => {
    const { app, sa, svc } = await setup();
    const d = await mkDomain(app, sa);
    const id = (await mkDl(app, sa, d.id)).body.id as string;
    const add = await request(app).post(`/api/distribution-lists/${id}/members`).set(auth(sa)).send({ add: [' C@company.uz', 'a@company.uz'], remove: ['b@company.uz'] });
    expect(add.status).toBe(200);
    expect(add.body.members).toEqual(['a@company.uz', 'c@company.uz']);
    expect((await svc.getAlias('sales@company.uz'))?.goto).toEqual(['a@company.uz', 'c@company.uz']);
    const bad = await request(app).post(`/api/distribution-lists/${id}/members`).set(auth(sa)).send({ remove: ['a@company.uz', 'c@company.uz'] });
    expect(bad.status).toBe(400);
    expect((await svc.getAlias('sales@company.uz'))?.goto).toEqual(['a@company.uz', 'c@company.uz']);
    expect((await request(app).post(`/api/distribution-lists/${id}/members`).set(auth(sa)).send({})).status).toBe(400);
  });

  it('PUT renames; clash -> 409; GET returns members; list works', async () => {
    const { app, sa } = await setup();
    const d = await mkDomain(app, sa);
    const id = (await mkDl(app, sa, d.id)).body.id as string;
    await mkDl(app, sa, d.id, { name: 'HR', address: 'hr@company.uz' });
    expect((await request(app).put(`/api/distribution-lists/${id}`).set(auth(sa)).send({ name: 'HR' })).status).toBe(409);
    const r = await request(app).put(`/api/distribution-lists/${id}`).set(auth(sa)).send({ name: 'Sales EU', description: 'x' });
    expect(r.body).toMatchObject({ name: 'Sales EU', description: 'x' });
    expect((await request(app).get(`/api/distribution-lists/${id}`).set(auth(sa))).body.members).toHaveLength(2);
    const l = await request(app).get('/api/distribution-lists').query({ search: 'hr' }).set(auth(sa));
    expect(l.body.total).toBe(1);
  });

  it('DL alias cannot be edited/deleted via alias routes (409)', async () => {
    const { app, sa } = await setup();
    const d = await mkDomain(app, sa);
    await mkDl(app, sa, d.id);
    const aliasId = (await testPrisma.mailAlias.findFirstOrThrow()).id;
    const put = await request(app).put(`/api/aliases/${aliasId}`).set(auth(sa)).send({ isActive: false });
    expect(put.status).toBe(409);
    expect(put.body.error.message).toBe('Edit via distribution list');
    expect((await request(app).delete(`/api/aliases/${aliasId}`).set(auth(sa)).send({ confirm: 'sales@company.uz' })).status).toBe(409);
  });

  it('cross-tenant / unscoped -> 404; VIEWER write -> 403', async () => {
    const { app, sa } = await setup();
    const d = await mkDomain(app, sa);
    const id = (await mkDl(app, sa, d.id)).body.id as string;
    const da = await createUserAndLogin(app, 'DOMAIN_ADMIN');
    expect((await request(app).get(`/api/distribution-lists/${id}`).set(auth(da.token))).status).toBe(404);
    expect((await request(app).post(`/api/distribution-lists/${id}/members`).set(auth(da.token)).send({ add: ['z@company.uz'] })).status).toBe(404);
    const viewer = await createUserAndLogin(app, 'VIEWER');
    expect((await mkDl(app, viewer.token, d.id, { name: 'Z', address: 'z@company.uz' })).status).toBe(403);
  });

  it('DELETE needs confirm name; removes Mailcow alias and local rows', async () => {
    const { app, sa, svc } = await setup();
    const d = await mkDomain(app, sa);
    const id = (await mkDl(app, sa, d.id)).body.id as string;
    expect((await request(app).delete(`/api/distribution-lists/${id}`).set(auth(sa)).send({ confirm: 'nope' })).status).toBe(400);
    expect((await request(app).delete(`/api/distribution-lists/${id}`).set(auth(sa)).send({ confirm: 'Sales' })).status).toBe(200);
    expect(await svc.getAlias('sales@company.uz')).toBeNull();
    expect(await testPrisma.distributionList.count()).toBe(0);
    expect(await testPrisma.mailAlias.count()).toBe(0);
  });
});
