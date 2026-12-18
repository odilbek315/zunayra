import { describe, expect, it } from 'vitest';
import { checkDns } from '../../src/modules/dns/dns-check.js';
import { buildExpectedRecords } from '../../src/modules/dns/expected-records.js';
import { dnsErr, fakeResolver } from './fake-resolver.js';

const host = 'mail.company.uz';
const ip = '203.0.113.5';
const dkim = { selector: 'dkim', txt: 'v=DKIM1;k=rsa;p=ABCD' };

async function one(kind: string, resolver: ReturnType<typeof fakeResolver>, o: { ip?: string; dkim?: typeof dkim | null; dkimUnavailable?: boolean } = {}) {
  const serverIpv4 = 'ip' in o ? o.ip : ip;
  const exp = buildExpectedRecords({ domain: 'company.uz', mailHostname: host, serverIpv4, dkim: o.dkim === undefined ? dkim : o.dkim });
  const res = await checkDns(exp, resolver, { mailHostname: host, serverIpv4, dkimUnavailable: o.dkimUnavailable });
  return res.find((r) => r.kind === kind)!;
}

describe('checkDns', () => {
  it('MX: correct (trailing dot, case) / incorrect / ENOTFOUND / ETIMEOUT', async () => {
    expect((await one('MX', fakeResolver({ resolveMx: [{ exchange: 'MAIL.company.uz.', priority: 10 }] }))).status).toBe('CONFIGURED');
    const bad = await one('MX', fakeResolver({ resolveMx: [{ exchange: 'other.example.com', priority: 10 }] }));
    expect(bad.status).toBe('INVALID');
    expect(bad.found).toEqual(['other.example.com']);
    expect((await one('MX', fakeResolver({ resolveMx: dnsErr('ENOTFOUND') }))).status).toBe('MISSING');
    expect((await one('MX', fakeResolver({ resolveMx: dnsErr('ENODATA') }))).status).toBe('MISSING');
    expect((await one('MX', fakeResolver({ resolveMx: dnsErr('ETIMEOUT') }))).status).toBe('UNKNOWN');
    expect((await one('MX', fakeResolver({ resolveMx: dnsErr('ESERVFAIL') }))).status).toBe('UNKNOWN');
  });

  it('SPF: none / two / valid / +all', async () => {
    const spf = (rows: string[][]) => one('SPF', fakeResolver({ resolveTxt: rows }));
    expect((await spf([['google-site-verification=x']])).status).toBe('MISSING');
    const two = await spf([['v=spf1 mx -all'], ['v=spf1 a -all']]);
    expect(two.status).toBe('INVALID');
    expect(two.message).toContain('multiple SPF records');
    expect((await spf([['v=spf1 mx -all']])).status).toBe('CONFIGURED');
    expect((await spf([['v=spf1 ip4:203.0.113.5 ~all']])).status).toBe('CONFIGURED');
    expect((await spf([['v=spf1 +all']])).status).toBe('INVALID');
    expect((await spf([['v=spf1 mx ', '-all']])).status).toBe('CONFIGURED');
  });

  it('DKIM: null -> PENDING; match ignoring whitespace in multi-string TXT; mismatch; mailcow unavailable', async () => {
    expect((await one('DKIM', fakeResolver(), { dkim: null })).status).toBe('PENDING');
    const ok = await one('DKIM', fakeResolver({ resolveTxt: [['v=DKIM1;k=rsa;', 'p=AB CD']] }));
    expect(ok.status).toBe('CONFIGURED');
    expect((await one('DKIM', fakeResolver({ resolveTxt: [['v=DKIM1;k=rsa;p=XXXX']] }))).status).toBe('INVALID');
    expect((await one('DKIM', fakeResolver({ resolveTxt: dnsErr('ENODATA') }))).status).toBe('MISSING');
    const unk = await one('DKIM', fakeResolver(), { dkim: null, dkimUnavailable: true });
    expect(unk.status).toBe('UNKNOWN');
    expect(unk.message).toBe('Could not read DKIM key from Mailcow');
  });

  it('DMARC: one / none / two', async () => {
    const d = (rows: string[][]) => one('DMARC', fakeResolver({ resolveTxt: rows }));
    expect((await d([['v=DMARC1; p=none']])).status).toBe('CONFIGURED');
    expect((await d([['something else']])).status).toBe('MISSING');
    expect((await d([['v=DMARC1; p=none'], ['v=DMARC1; p=reject']])).status).toBe('INVALID');
  });

  it('A: with and without serverIpv4', async () => {
    expect((await one('A', fakeResolver({ resolve4: [ip] }))).status).toBe('CONFIGURED');
    expect((await one('A', fakeResolver({ resolve4: ['198.51.100.1'] }))).status).toBe('INVALID');
    const r = await one('A', fakeResolver({ resolve4: ['198.51.100.1'] }), { ip: undefined });
    expect(r.status).toBe('CONFIGURED');
    expect(r.message).toBe('IP not verified (SERVER_IPV4 not configured)');
  });

  it('PTR: unknown without serverIpv4; match / mismatch', async () => {
    expect((await one('PTR', fakeResolver(), { ip: undefined })).status).toBe('UNKNOWN');
    expect((await one('PTR', fakeResolver({ reverse: ['mail.company.uz'] }))).status).toBe('CONFIGURED');
    expect((await one('PTR', fakeResolver({ reverse: ['host.isp.net'] }))).status).toBe('INVALID');
  });

  it('AUTODISCOVER / AUTOCONFIG: cname match / mismatch', async () => {
    expect((await one('AUTODISCOVER', fakeResolver({ resolveCname: ['mail.company.uz.'] }))).status).toBe('CONFIGURED');
    expect((await one('AUTOCONFIG', fakeResolver({ resolveCname: ['x.example.com'] }))).status).toBe('INVALID');
    expect((await one('AUTOCONFIG', fakeResolver({ resolveCname: dnsErr('ENODATA') }))).status).toBe('MISSING');
  });
});
