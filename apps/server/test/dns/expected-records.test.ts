import { describe, expect, it } from 'vitest';
import { buildExpectedRecords } from '../../src/modules/dns/expected-records.js';

const base = { domain: 'company.uz', mailHostname: 'mail.company.uz' };

describe('buildExpectedRecords', () => {
  it('builds all eight records with the researched values', () => {
    const r = buildExpectedRecords({ ...base, serverIpv4: '203.0.113.5', dkim: { selector: 'dkim', txt: 'v=DKIM1;k=rsa;p=AAA' } });
    const by = Object.fromEntries(r.map((x) => [x.kind, x]));
    expect(r.map((x) => x.kind)).toEqual(['MX', 'SPF', 'DKIM', 'DMARC', 'A', 'PTR', 'AUTODISCOVER', 'AUTOCONFIG']);
    expect(by.MX).toMatchObject({ type: 'MX', name: 'company.uz', value: 'mail.company.uz', priority: 10 });
    expect(by.SPF).toMatchObject({ type: 'TXT', name: 'company.uz', value: 'v=spf1 mx a -all' });
    expect(by.DKIM).toMatchObject({ type: 'TXT', name: 'dkim._domainkey.company.uz', value: 'v=DKIM1;k=rsa;p=AAA' });
    expect(by.DMARC).toMatchObject({ name: '_dmarc.company.uz', value: 'v=DMARC1; p=quarantine; rua=mailto:postmaster@company.uz' });
    expect(by.A).toMatchObject({ type: 'A', name: 'mail.company.uz', value: '203.0.113.5' });
    expect(by.PTR).toMatchObject({ type: 'PTR', name: '203.0.113.5', value: 'mail.company.uz' });
    expect(by.PTR!.note).toBeTruthy();
    expect(by.AUTODISCOVER).toMatchObject({ type: 'CNAME', name: 'autodiscover.company.uz', value: 'mail.company.uz' });
    expect(by.AUTOCONFIG).toMatchObject({ type: 'CNAME', name: 'autoconfig.company.uz', value: 'mail.company.uz' });
  });

  it('uses placeholders when serverIpv4 and the dkim key are missing', () => {
    const r = buildExpectedRecords({ ...base, dkim: null });
    expect(r.find((x) => x.kind === 'DKIM')!.value).toBe('(key not generated yet)');
    expect(r.find((x) => x.kind === 'A')!.value).toBe('<server public IPv4>');
  });
});
