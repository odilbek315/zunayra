import type { PrismaClient } from '@prisma/client';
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

interface Sent {
  path: string;
  body: unknown;
}

function makeMailcow(opts: { patch?: (path: string, body: unknown) => unknown } = {}) {
  const sent: Sent[] = [];
  const fetchImpl = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = String(input);
    const path = url.slice(url.indexOf('/api/v1/') + '/api/v1/'.length);
    if (init?.method === 'POST') sent.push({ path, body: JSON.parse(String(init.body)) });
    const res = await fetch(input, init);
    if (!opts.patch || init?.method !== 'POST') return res;
    const body = await res.json();
    return new Response(JSON.stringify(opts.patch(path, body)), { status: 200 });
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
  return { svc: new MailcowService(client), sent };
}

async function setup(o: { prisma?: PrismaClient; mailcow?: MailcowService | null; patch?: (path: string, body: unknown) => unknown } = {}) {
  const mc = makeMailcow({ patch: o.patch });
  const app = createTestApp({
    ...(o.prisma ? { prisma: o.prisma } : {}),
    mailcow: o.mailcow === null ? undefined : (o.mailcow ?? mc.svc),
  });
  await registerSuperAdmin(app);
  const { accessToken } = await loginAs(app, SUPER_ADMIN.email, SUPER_ADMIN.password);
  return { app, sa: accessToken, sent: mc.sent, svc: mc.svc };
}

const failNext = async (mode: 'timeout' | 'http500' | 'danger') => {
  const r = await fetch(`${mock.url}/__mock/fail-next`, {
    method: 'POST',
    headers: { 'X-API-Key': mock.apiKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({ mode }),
  });
  if (!r.ok) throw new Error(`fail-next ${r.status}`);
};

/** A prisma wrapper whose domain.create throws `times` times, then behaves normally. */
function failingDomainCreate(times = 1): PrismaClient {
  let left = times;
  const domain = new Proxy(testPrisma.domain, {
    get(t, p) {
      if (p === 'create' && left > 0) {
        return async () => {
          left--;
          throw new Error('simulated database failure');
        };
      }
      const v = Reflect.get(t, p, t);
      return typeof v === 'function' ? v.bind(t) : v;
    },
  });
  return new Proxy(testPrisma, {
    get(t, p) {
      if (p === 'domain') return domain;
      const v = Reflect.get(t, p, t);
      return typeof v === 'function' ? v.bind(t) : v;
    },
  }) as PrismaClient;
}

describe('POST /api/domains', () => {
  it('creates the domain in Mailcow (restart_sogo) and locally as SYNCED; normalizes the name', async () => {
    const { app, sa, sent } = await setup();
    const r = await request(app).post('/api/domains').set(auth(sa)).send({ name: ' Company.UZ ', description: 'Main' });
    expect(r.status).toBe(201);
    expect(r.body.domain).toMatchObject({
      name: 'company.uz',
      description: 'Main',
      maxMailboxes: 50,
      totalQuotaMiB: 10240,
      syncStatus: 'SYNCED',
    });
    expect(r.body.warnings).toBeUndefined();
    expect(r.body.dnsRecords).toHaveLength(8);
    expect(mock.state.domains.get('company.uz')).toMatchObject({ quota: 10240, maxquota: 5120, defquota: 1024, mailboxes: 50 });
    const add = sent.find((s) => s.path === 'add/domain');
    expect(add?.body).toMatchObject({ domain: 'company.uz', restart_sogo: 1, dkim_selector: 'dkim', key_size: 2048 });
    const row = await testPrisma.domain.findUniqueOrThrow({ where: { name: 'company.uz' } });
    expect(row.lastSyncedAt).toBeInstanceOf(Date);
    const audit = await testPrisma.auditLog.findFirstOrThrow({ where: { action: 'domain.create' } });
    expect(audit).toMatchObject({ result: 'SUCCESS', entityId: row.id, organizationId: row.organizationId });
  });

  it('duplicate (any case) -> 409 without calling Mailcow again', async () => {
    const { app, sa, sent } = await setup();
    expect((await request(app).post('/api/domains').set(auth(sa)).send({ name: 'dup.uz' })).status).toBe(201);
    const r = await request(app).post('/api/domains').set(auth(sa)).send({ name: 'DUP.uz' });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('CONFLICT');
    expect(sent.filter((s) => s.path === 'add/domain')).toHaveLength(1);
    expect(await testPrisma.auditLog.count({ where: { action: 'domain.create', result: 'FAILURE' } })).toBe(1);
  });

  it('domain existing only in Mailcow -> 409 (not adopted)', async () => {
    const { app, sa, svc } = await setup();
    await svc.addDomain({ name: 'ghost.uz' });
    const r = await request(app).post('/api/domains').set(auth(sa)).send({ name: 'ghost.uz' });
    expect(r.status).toBe(409);
    expect(await testPrisma.domain.count()).toBe(0);
  });

  it('validation errors -> 400', async () => {
    const { app, sa } = await setup();
    const r = await request(app).post('/api/domains').set(auth(sa)).send({ name: 'nodot' });
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('DOMAIN_ADMIN and VIEWER -> 403', async () => {
    const { app } = await setup();
    for (const role of ['DOMAIN_ADMIN', 'VIEWER'] as const) {
      const u = await createUserAndLogin(app, role);
      const r = await request(app).post('/api/domains').set(auth(u.token)).send({ name: 'x.uz' });
      expect(r.status).toBe(403);
    }
    expect(mock.state.domains.size).toBe(0);
  });

  it('ADMIN creates in own org (organizationId ignored) and becomes a member', async () => {
    const { app, sa } = await setup();
    const other = (await request(app).post('/api/organizations').set(auth(sa)).send({ name: 'Other' })).body;
    const admin = await createUserAndLogin(app, 'ADMIN');
    const r = await request(app).post('/api/domains').set(auth(admin.token)).send({ name: 'mine.uz', organizationId: other.id });
    expect(r.status).toBe(201);
    expect(r.body.domain.organizationId).toBe(admin.user.organizationId);
    expect(await testPrisma.domainMember.count({ where: { userId: admin.user.id, domainId: r.body.domain.id } })).toBe(1);
    const list = await request(app).get('/api/domains').set(auth(admin.token));
    expect(list.body.items.map((d: { name: string }) => d.name)).toEqual(['mine.uz']);
  });

  it('SUPER_ADMIN may target another org; unknown org -> 404', async () => {
    const { app, sa } = await setup();
    const other = (await request(app).post('/api/organizations').set(auth(sa)).send({ name: 'Other' })).body;
    const r = await request(app).post('/api/domains').set(auth(sa)).send({ name: 'o.uz', organizationId: other.id });
    expect(r.status).toBe(201);
    expect(r.body.domain.organizationId).toBe(other.id);
    const bad = await request(app).post('/api/domains').set(auth(sa)).send({ name: 'p.uz', organizationId: 'nope' });
    expect(bad.status).toBe(404);
    expect(mock.state.domains.has('p.uz')).toBe(false);
  });

  it('Mailcow timeout -> 503, no local row, audit FAILURE', async () => {
    const { app, sa } = await setup();
    await failNext('timeout');
    const started = Date.now();
    const r = await request(app).post('/api/domains').set(auth(sa)).send({ name: 'slow.uz' });
    expect(r.status).toBe(503);
    expect(r.body.error.code).toBe('MAILCOW_UNAVAILABLE');
    expect(Date.now() - started).toBeLessThan(5000);
    expect(await testPrisma.domain.count()).toBe(0);
    const a = await testPrisma.auditLog.findFirstOrThrow({ where: { action: 'domain.create' } });
    expect(a.result).toBe('FAILURE');
    expect((a.details as { code: string }).code).toBe('MAILCOW_UNAVAILABLE');
    expect(JSON.stringify(a.details)).not.toContain(mock.apiKey);
  });

  it('Mailcow danger -> 422, no local row', async () => {
    const { app, sa } = await setup();
    await failNext('danger');
    const r = await request(app).post('/api/domains').set(auth(sa)).send({ name: 'rej.uz' });
    expect(r.status).toBe(422);
    expect(r.body.error.code).toBe('MAILCOW_REJECTED');
    expect(await testPrisma.domain.count()).toBe(0);
    expect(await testPrisma.auditLog.count({ where: { action: 'domain.create', result: 'FAILURE' } })).toBe(1);
  });

  it('Mailcow partial success (domain_added + danger) -> 201 with warnings', async () => {
    const patch = (path: string, body: unknown) =>
      path === 'add/domain' ? [...(body as unknown[]), { type: 'danger', log: [], msg: ['dkim_failed', 'x'] }] : body;
    const { app, sa } = await setup({ patch });
    const r = await request(app).post('/api/domains').set(auth(sa)).send({ name: 'partial.uz' });
    expect(r.status).toBe(201);
    expect(r.body.warnings).toEqual(['dkim_failed']);
    expect(r.body.domain.syncStatus).toBe('SYNCED');
    expect(await testPrisma.domain.count({ where: { name: 'partial.uz' } })).toBe(1);
  });

  it('Mailcow absent -> 503', async () => {
    const { app, sa } = await setup({ mailcow: null });
    const r = await request(app).post('/api/domains').set(auth(sa)).send({ name: 'x.uz' });
    expect(r.status).toBe(503);
    expect(r.body.error.code).toBe('MAILCOW_UNAVAILABLE');
  });

  it('local insert fails after Mailcow success -> 500, audit FAILURE; sync-all reports unassigned domain', async () => {
    const { app, sa } = await setup({ prisma: failingDomainCreate(1) });
    const r = await request(app).post('/api/domains').set(auth(sa)).send({ name: 'lost.uz' });
    expect(r.status).toBe(500);
    expect(r.body.error).toMatchObject({ code: 'INTERNAL', message: 'Created in Mailcow but not saved locally; run sync' });
    expect(mock.state.domains.has('lost.uz')).toBe(true);
    expect(await testPrisma.domain.count()).toBe(0);
    const a = await testPrisma.auditLog.findFirstOrThrow({ where: { action: 'domain.create' } });
    expect(a.result).toBe('FAILURE');
    expect(JSON.stringify(a.details)).not.toContain('simulated');

    const s = await request(app).post('/api/domains/sync').set(auth(sa));
    expect(s.status).toBe(200);
    expect(s.body.errors).toContain('unassigned domain lost.uz');
  });
});

describe('GET /api/domains', () => {
  it('lists with counts, search, isActive and organizationId filters', async () => {
    const { app, sa } = await setup();
    const other = (await request(app).post('/api/organizations').set(auth(sa)).send({ name: 'Other' })).body;
    const a = (await request(app).post('/api/domains').set(auth(sa)).send({ name: 'alpha.uz' })).body.domain;
    await request(app).post('/api/domains').set(auth(sa)).send({ name: 'beta.uz', organizationId: other.id });
    await testPrisma.mailbox.create({
      data: { address: 'u@alpha.uz', localPart: 'u', domainId: a.id, displayName: 'U', quotaMiB: 10 },
    });
    await testPrisma.domain.update({ where: { name: 'beta.uz' }, data: { isActive: false } });

    const all = (await request(app).get('/api/domains').set(auth(sa))).body;
    expect(all).toMatchObject({ total: 2, page: 1, pageSize: 20 });
    const alpha = all.items.find((d: { name: string }) => d.name === 'alpha.uz');
    expect(alpha).toMatchObject({ mailboxCount: 1, aliasCount: 0 });
    expect((await request(app).get('/api/domains?search=BET').set(auth(sa))).body.items.map((d: any) => d.name)).toEqual(['beta.uz']);
    expect((await request(app).get('/api/domains?isActive=true').set(auth(sa))).body.items.map((d: any) => d.name)).toEqual(['alpha.uz']);
    expect(
      (await request(app).get(`/api/domains?organizationId=${other.id}`).set(auth(sa))).body.items.map((d: any) => d.name),
    ).toEqual(['beta.uz']);
  });

  it('VIEWER sees only own org; ADMIN of org B gets 404 for org A domain', async () => {
    const { app, sa } = await setup();
    const orgB = (await request(app).post('/api/organizations').set(auth(sa)).send({ name: 'Org B' })).body;
    const a = (await request(app).post('/api/domains').set(auth(sa)).send({ name: 'a.uz' })).body.domain;
    await request(app).post('/api/domains').set(auth(sa)).send({ name: 'b.uz', organizationId: orgB.id });

    const viewerA = await createUserAndLogin(app, 'VIEWER');
    expect((await request(app).get('/api/domains').set(auth(viewerA.token))).body.items.map((d: any) => d.name)).toEqual(['a.uz']);

    const adminB = await createUserAndLogin(app, 'ADMIN', orgB.id);
    expect((await request(app).get(`/api/domains/${a.id}`).set(auth(adminB.token))).status).toBe(404);
    expect((await request(app).put(`/api/domains/${a.id}`).set(auth(adminB.token)).send({ isActive: false })).status).toBe(404);
    expect((await request(app).delete(`/api/domains/${a.id}`).set(auth(adminB.token)).send({ confirm: 'a.uz' })).status).toBe(404);
    expect((await request(app).post(`/api/domains/${a.id}/sync`).set(auth(adminB.token))).status).toBe(404);
    expect((await request(app).post('/api/domains/sync').set(auth(adminB.token))).status).toBe(403);
  });
});

describe('GET /api/domains/:id', () => {
  it('returns local row + live Mailcow data', async () => {
    const { app, sa, svc } = await setup();
    const d = (await request(app).post('/api/domains').set(auth(sa)).send({ name: 'live.uz' })).body.domain;
    await svc.addMailbox({ localPart: 'x', domain: 'live.uz', name: 'X', password: 'Passw0rd!xyz', quotaMiB: 100, active: 1 });
    const r = await request(app).get(`/api/domains/${d.id}`).set(auth(sa));
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ id: d.id, name: 'live.uz', mailboxCount: 0, mailcowStatus: 'ok' });
    expect(r.body.mailcow).toMatchObject({ mailboxCount: 1, aliasCount: 0 });
    expect(typeof r.body.mailcow.usedBytes).toBe('number');
  });

  it('Mailcow down -> 200 with local data and mailcowStatus unavailable', async () => {
    const { app, sa } = await setup();
    const d = (await request(app).post('/api/domains').set(auth(sa)).send({ name: 'down.uz' })).body.domain;
    await failNext('http500');
    const r = await request(app).get(`/api/domains/${d.id}`).set(auth(sa));
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ name: 'down.uz', mailcowStatus: 'unavailable', mailcow: null });
  });
});

describe('PUT /api/domains/:id', () => {
  it('edits Mailcow then local; isActive false deactivates', async () => {
    const { app, sa, sent } = await setup();
    const d = (await request(app).post('/api/domains').set(auth(sa)).send({ name: 'ed.uz' })).body.domain;
    const r = await request(app).put(`/api/domains/${d.id}`).set(auth(sa)).send({ isActive: false, maxMailboxes: 7, description: 'New' });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ isActive: false, maxMailboxes: 7, description: 'New', syncStatus: 'SYNCED' });
    expect(sent.find((s) => s.path === 'edit/domain')?.body).toEqual({
      items: ['ed.uz'],
      attr: { description: 'New', active: 0, mailboxes: 7 },
    });
    expect(mock.state.domains.get('ed.uz')).toMatchObject({ active: 0, mailboxes: 7, description: 'New' });
    expect(await testPrisma.auditLog.count({ where: { action: 'domain.update', result: 'SUCCESS' } })).toBe(1);
  });

  it('quota consistency is checked against current values -> 400', async () => {
    const { app, sa, sent } = await setup();
    const d = (await request(app).post('/api/domains').set(auth(sa)).send({ name: 'q.uz' })).body.domain;
    const r = await request(app).put(`/api/domains/${d.id}`).set(auth(sa)).send({ totalQuotaMiB: 100 });
    expect(r.status).toBe(400);
    expect(sent.some((s) => s.path === 'edit/domain')).toBe(false);
  });

  it('DOMAIN_ADMIN cannot update -> 403; Mailcow rejection -> 422 and local unchanged', async () => {
    const { app, sa } = await setup();
    const d = (await request(app).post('/api/domains').set(auth(sa)).send({ name: 'r.uz' })).body.domain;
    const da = await createUserAndLogin(app, 'DOMAIN_ADMIN');
    expect((await request(app).put(`/api/domains/${d.id}`).set(auth(da.token)).send({ isActive: false })).status).toBe(403);
    await failNext('danger');
    const r = await request(app).put(`/api/domains/${d.id}`).set(auth(sa)).send({ isActive: false });
    expect(r.status).toBe(422);
    expect((await testPrisma.domain.findUniqueOrThrow({ where: { id: d.id } })).isActive).toBe(true);
    expect(await testPrisma.auditLog.count({ where: { action: 'domain.update', result: 'FAILURE' } })).toBe(1);
  });
});

describe('DELETE /api/domains/:id', () => {
  it('wrong confirm -> 400 CONFIRMATION_REQUIRED', async () => {
    const { app, sa } = await setup();
    const d = (await request(app).post('/api/domains').set(auth(sa)).send({ name: 'del.uz' })).body.domain;
    const r = await request(app).delete(`/api/domains/${d.id}`).set(auth(sa)).send({ confirm: 'DEL.uz' });
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe('CONFIRMATION_REQUIRED');
    expect(mock.state.domains.has('del.uz')).toBe(true);
  });

  it('with local mailboxes -> 409 with mailboxCount', async () => {
    const { app, sa } = await setup();
    const d = (await request(app).post('/api/domains').set(auth(sa)).send({ name: 'full.uz' })).body.domain;
    await testPrisma.mailbox.create({
      data: { address: 'u@full.uz', localPart: 'u', domainId: d.id, displayName: 'U', quotaMiB: 10 },
    });
    const r = await request(app).delete(`/api/domains/${d.id}`).set(auth(sa)).send({ confirm: 'full.uz' });
    expect(r.status).toBe(409);
    expect(r.body.error.details).toEqual({ mailboxCount: 1 });
    expect(r.body.error.message).toMatch(/delete or move mailboxes first/);
    expect(mock.state.domains.has('full.uz')).toBe(true);
  });

  it('deletes from Mailcow and locally (including aliases)', async () => {
    const { app, sa, svc } = await setup();
    const d = (await request(app).post('/api/domains').set(auth(sa)).send({ name: 'gone.uz' })).body.domain;
    await svc.addAlias({ address: 'a@gone.uz', goto: ['x@other.uz'], active: true });
    await request(app).post(`/api/domains/${d.id}/sync`).set(auth(sa));
    expect(await testPrisma.mailAlias.count()).toBe(1);
    const r = await request(app).delete(`/api/domains/${d.id}`).set(auth(sa)).send({ confirm: 'gone.uz' });
    expect(r.status).toBe(204);
    expect(mock.state.domains.has('gone.uz')).toBe(false);
    expect(await testPrisma.domain.count()).toBe(0);
    expect(await testPrisma.mailAlias.count()).toBe(0);
    const a = await testPrisma.auditLog.findFirstOrThrow({ where: { action: 'domain.delete' } });
    expect(a).toMatchObject({ result: 'SUCCESS', organizationId: d.organizationId });
  });
});

describe('POST /api/domains/:id/sync', () => {
  it('returns a SyncReport and requires domain:update', async () => {
    const { app, sa, svc } = await setup();
    const d = (await request(app).post('/api/domains').set(auth(sa)).send({ name: 's.uz' })).body.domain;
    await svc.addMailbox({ localPart: 'm', domain: 's.uz', name: 'M', password: 'Passw0rd!xyz', quotaMiB: 100, active: 1 });
    const r = await request(app).post(`/api/domains/${d.id}/sync`).set(auth(sa));
    expect(r.status).toBe(200);
    expect(r.body).toEqual({
      domains: { updated: 0, orphaned: 0 },
      mailboxes: { created: 1, updated: 0, orphaned: 0 },
      aliases: { created: 0, updated: 0, orphaned: 0 },
      errors: [],
    });
    const viewer = await createUserAndLogin(app, 'VIEWER');
    expect((await request(app).post(`/api/domains/${d.id}/sync`).set(auth(viewer.token))).status).toBe(403);
    expect(await testPrisma.auditLog.count({ where: { action: 'domain.sync', result: 'SUCCESS' } })).toBe(1);
  });
});
