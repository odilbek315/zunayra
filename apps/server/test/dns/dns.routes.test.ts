import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import type { MailcowService } from '../../src/mailcow/service.js';
import { createTestApp, createUserAndLogin, registerSuperAdmin, SUPER_ADMIN, loginAs } from '../helpers/auth.js';
import { resetDb, testPrisma } from '../helpers/db.js';
import { fakeResolver } from './fake-resolver.js';

beforeEach(async () => {
  await resetDb(testPrisma);
});
const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

const dkimOk = { getDkim: async () => ({ selector: 'dkim', txt: 'v=DKIM1;k=rsa;p=ABCD' }) } as unknown as MailcowService;
const dkimFail = {
  getDkim: async () => {
    throw new Error('down');
  },
} as unknown as MailcowService;

async function setup(mailcow?: MailcowService) {
  const dns = fakeResolver({
    resolveMx: [{ exchange: 'mail.company.uz', priority: 10 }],
    resolveTxt: [['v=spf1 mx -all']],
    resolveCname: ['mail.company.uz'],
  });
  const app = createTestApp({ dns, ...(mailcow ? { mailcow } : {}) });
  await registerSuperAdmin(app);
  const { accessToken } = await loginAs(app, SUPER_ADMIN.email, SUPER_ADMIN.password);
  const org = await testPrisma.organization.findFirstOrThrow();
  const domain = await testPrisma.domain.create({ data: { name: 'company.uz', organizationId: org.id, maxMailboxes: 10, maxAliases: 10, totalQuotaMiB: 1000, defaultMailboxQuotaMiB: 100, maxMailboxQuotaMiB: 500 } });
  return { app, sa: accessToken, domain, org };
}

describe('GET /api/domains/:id/dns-records', () => {
  it('returns expected records with automatic:false', async () => {
    const { app, sa, domain } = await setup(dkimOk);
    const r = await request(app).get(`/api/domains/${domain.id}/dns-records`).set(auth(sa));
    expect(r.status).toBe(200);
    expect(r.body.automatic).toBe(false);
    expect(r.body.records).toHaveLength(8);
    expect(r.body.records.find((x: { kind: string }) => x.kind === 'DKIM').value).toBe('v=DKIM1;k=rsa;p=ABCD');
  });
});

describe('GET /api/domains/:id/dns-check', () => {
  it('returns results and summary counts', async () => {
    const { app, sa, domain } = await setup(dkimOk);
    const r = await request(app).get(`/api/domains/${domain.id}/dns-check`).set(auth(sa));
    expect(r.status).toBe(200);
    expect(r.body.results).toHaveLength(8);
    expect(typeof r.body.checkedAt).toBe('string');
    expect(r.body.automatic).toBe(false);
    const byKind = Object.fromEntries(r.body.results.map((x: { kind: string; status: string }) => [x.kind, x.status]));
    expect(byKind).toMatchObject({ MX: 'CONFIGURED', SPF: 'CONFIGURED', DKIM: 'MISSING', DMARC: 'MISSING', A: 'MISSING', PTR: 'UNKNOWN', AUTODISCOVER: 'CONFIGURED', AUTOCONFIG: 'CONFIGURED' });
    expect(r.body.summary).toEqual({ CONFIGURED: 4, MISSING: 3, INVALID: 0, PENDING: 0, UNKNOWN: 1 });
  });

  it('treats DKIM as UNKNOWN when Mailcow fails or is absent', async () => {
    for (const mc of [dkimFail, undefined]) {
      const { app, sa, domain } = await setup(mc);
      const r = await request(app).get(`/api/domains/${domain.id}/dns-check`).set(auth(sa));
      expect(r.status).toBe(200);
      const dkim = r.body.results.find((x: { kind: string }) => x.kind === 'DKIM');
      expect(dkim).toMatchObject({ status: 'UNKNOWN', message: 'Could not read DKIM key from Mailcow' });
      await resetDb(testPrisma);
    }
  });

  it('404 for another organization; 401 without token', async () => {
    const { app, domain } = await setup(dkimOk);
    const orgB = await testPrisma.organization.create({ data: { name: 'B', slug: 'b' } });
    const { token } = await createUserAndLogin(app, 'ADMIN', orgB.id);
    for (const p of ['dns-check', 'dns-records']) {
      expect((await request(app).get(`/api/domains/${domain.id}/${p}`).set(auth(token))).status).toBe(404);
      expect((await request(app).get(`/api/domains/${domain.id}/${p}`)).status).toBe(401);
    }
  });
});
