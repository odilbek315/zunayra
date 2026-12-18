import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, createUserAndLogin, loginAs, registerSuperAdmin, SUPER_ADMIN } from '../helpers/auth.js';
import { resetDb, testPrisma } from '../helpers/db.js';
import { fakeMailcow } from '../helpers/fake-mailcow.js';

beforeEach(async () => {
  await resetDb(testPrisma);
});
const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
const NOW = new Date('2026-12-18T10:30:00Z');
const ts = (iso: string) => Date.parse(iso) / 1000;
const dom = (name: string, organizationId: string) =>
  testPrisma.domain.create({ data: { name, organizationId, maxMailboxes: 10, maxAliases: 10, totalQuotaMiB: 1000, defaultMailboxQuotaMiB: 100, maxMailboxQuotaMiB: 500 } });

async function setup(mcOpts: Parameters<typeof fakeMailcow>[0] = {}) {
  const logs = {
    'rspamd-history': [
      { unix_time: ts('2026-12-18T09:00:00Z'), action: 'no action', user: 'unknown', sender_smtp: 'x@ext.example', rcpt_smtp: ['a@a.uz'] },
      { unix_time: ts('2026-12-18T09:10:00Z'), action: 'reject', user: 'unknown', sender_smtp: 'x@ext.example', rcpt_smtp: ['b@b.uz'] },
      { unix_time: ts('2026-12-18T09:20:00Z'), action: 'no action', user: 'a@a.uz', sender_smtp: 'a@a.uz', rcpt_smtp: ['q@ext.example'] },
    ],
    postfix: [
      { time: String(ts('2026-12-18T09:01:00Z')), message: 'Q1: to=<a@a.uz>, status=bounced' },
      { time: String(ts('2026-12-18T09:02:00Z')), message: 'Q2: to=<b@b.uz>, status=bounced' },
      { time: String(ts('2026-12-18T09:03:00Z')), message: 'Q3: to=<b@b.uz>, status=deferred' },
      { time: String(ts('2026-12-10T09:00:00Z')), message: 'Q0: to=<a@a.uz>, status=bounced' },
    ],
  };
  const app = createTestApp({ mailcow: fakeMailcow({ logs, mailq: [{ queue_name: 'deferred' }, { queue_name: 'active' }], ...mcOpts }), now: () => NOW });
  await registerSuperAdmin(app);
  const orgA = await testPrisma.organization.findFirstOrThrow();
  const orgB = await testPrisma.organization.create({ data: { name: 'B', slug: 'b' } });
  const dA = await dom('a.uz', orgA.id);
  const dB = await dom('b.uz', orgB.id);
  const mk = (domainId: string, local: string, d: string, used: number, status: 'ACTIVE' | 'DISABLED' = 'ACTIVE') =>
    testPrisma.mailbox.create({ data: { address: `${local}@${d}`, localPart: local, domainId, displayName: local, quotaMiB: 100, usedBytes: BigInt(used), status } });
  await mk(dA.id, 'a1', 'a.uz', 1000);
  await mk(dA.id, 'a2', 'a.uz', 5000, 'DISABLED');
  await mk(dB.id, 'b1', 'b.uz', 9000);
  await testPrisma.mailAlias.create({ data: { address: 'al@a.uz', domainId: dA.id, goto: ['a1@a.uz'] } });
  await testPrisma.mailAlias.create({ data: { address: 'al@b.uz', domainId: dB.id, goto: ['b1@b.uz'] } });
  const sa = (await loginAs(app, SUPER_ADMIN.email, SUPER_ADMIN.password)).accessToken;
  const admin = await createUserAndLogin(app, 'ADMIN', orgA.id);
  await testPrisma.domainMember.create({ data: { userId: admin.user.id, domainId: dA.id } });
  return { app, sa, admin: admin.token };
}

describe('GET /api/statistics/overview', () => {
  it('SUPER_ADMIN sees everything including the queue', async () => {
    const { app, sa } = await setup();
    const r = await request(app).get('/api/statistics/overview').set(auth(sa));
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({
      domains: 2,
      mailboxes: { total: 3, active: 2, disabled: 1 },
      aliases: 2,
      storage: { quotaMiBTotal: 300, usedBytesTotal: '15000' },
      queue: { total: 2, deferred: 1 },
      traffic24h: { sent: 1, received: 2, spam: 0, rejected: 1 },
      failedDeliveries: 3,
      mailcowStatus: 'ok',
      complete: true,
    });
  });
  it('scoped ADMIN excludes other org data and has queue null', async () => {
    const { app, admin } = await setup();
    const r = await request(app).get('/api/statistics/overview').set(auth(admin));
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({
      domains: 1,
      mailboxes: { total: 2, active: 1, disabled: 1 },
      aliases: 1,
      storage: { quotaMiBTotal: 200, usedBytesTotal: '6000' },
      queue: null,
      traffic24h: { sent: 1, received: 1, spam: 0, rejected: 0 },
      failedDeliveries: 1,
    });
  });
  it('Mailcow down: DB parts present, Mailcow parts null', async () => {
    const { app, sa } = await setup({ down: true });
    const r = await request(app).get('/api/statistics/overview').set(auth(sa));
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ domains: 2, traffic24h: null, failedDeliveries: null, queue: null, mailcowStatus: 'unavailable' });
  });
});

describe('GET /api/statistics/email-traffic', () => {
  it('returns scoped series and never raw log lines', async () => {
    const { app, admin } = await setup();
    const r = await request(app).get('/api/statistics/email-traffic?hours=24').set(auth(admin));
    expect(r.status).toBe(200);
    expect(r.body.totals).toEqual({ sent: 1, received: 1, spam: 0, rejected: 0 });
    expect(r.body.series).toHaveLength(25);
    expect(JSON.stringify(r.body)).not.toContain('ext.example');
  });
  it('validates hours', async () => {
    const { app, sa } = await setup();
    expect((await request(app).get('/api/statistics/email-traffic?hours=0').set(auth(sa))).status).toBe(400);
  });
  it('Mailcow down -> 200 unavailable', async () => {
    const { app, sa } = await setup({ down: true });
    const r = await request(app).get('/api/statistics/email-traffic').set(auth(sa));
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ totals: null, series: null, mailcowStatus: 'unavailable' });
  });
  it('same shape when Mailcow is not configured', async () => {
    const app = createTestApp();
    await registerSuperAdmin(app);
    const sa = (await loginAs(app, SUPER_ADMIN.email, SUPER_ADMIN.password)).accessToken;
    const r = await request(app).get('/api/statistics/email-traffic').set(auth(sa));
    expect(r.body).toEqual({ totals: null, series: null, mailcowStatus: 'unavailable' });
  });
});

describe('GET /api/statistics/mailboxes', () => {
  it('top 10 and per-domain, scoped', async () => {
    const { app, sa, admin } = await setup();
    const all = await request(app).get('/api/statistics/mailboxes').set(auth(sa));
    expect(all.body.top[0]).toMatchObject({ address: 'b1@b.uz', usedBytes: '9000' });
    expect(all.body.perDomain).toEqual([
      { domain: 'a.uz', mailboxes: 2, usedBytes: '6000', quotaMiB: 200 },
      { domain: 'b.uz', mailboxes: 1, usedBytes: '9000', quotaMiB: 100 },
    ]);
    const mine = await request(app).get('/api/statistics/mailboxes').set(auth(admin));
    expect(mine.body.top.map((m: { address: string }) => m.address)).toEqual(['a2@a.uz', 'a1@a.uz']);
    expect(mine.body.perDomain).toHaveLength(1);
  });
});
