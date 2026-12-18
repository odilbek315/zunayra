export type DnsRecordKind = 'MX' | 'SPF' | 'DKIM' | 'DMARC' | 'A' | 'PTR' | 'AUTODISCOVER' | 'AUTOCONFIG';
export type DnsStatus = 'CONFIGURED' | 'MISSING' | 'INVALID' | 'PENDING' | 'UNKNOWN';

export interface ExpectedRecord {
  kind: DnsRecordKind;
  type: 'MX' | 'TXT' | 'A' | 'PTR' | 'CNAME';
  name: string;
  value: string;
  priority?: number;
  note?: string;
}

export interface ExpectedRecordsInput {
  domain: string;
  mailHostname: string;
  serverIpv4?: string;
  dkim: { selector: string; txt: string } | null;
}

export function buildExpectedRecords({ domain, mailHostname, serverIpv4, dkim }: ExpectedRecordsInput): ExpectedRecord[] {
  return [
    { kind: 'MX', type: 'MX', name: domain, value: mailHostname, priority: 10 },
    { kind: 'SPF', type: 'TXT', name: domain, value: 'v=spf1 mx a -all' },
    {
      kind: 'DKIM',
      type: 'TXT',
      name: dkim ? `${dkim.selector}._domainkey.${domain}` : `dkim._domainkey.${domain}`,
      value: dkim ? dkim.txt : '(key not generated yet)',
    },
    { kind: 'DMARC', type: 'TXT', name: `_dmarc.${domain}`, value: `v=DMARC1; p=quarantine; rua=mailto:postmaster@${domain}` },
    { kind: 'A', type: 'A', name: mailHostname, value: serverIpv4 ?? '<server public IPv4>' },
    {
      kind: 'PTR',
      type: 'PTR',
      name: serverIpv4 ?? '<server public IPv4>',
      value: mailHostname,
      note: 'Set at your hosting provider (reverse DNS)',
    },
    { kind: 'AUTODISCOVER', type: 'CNAME', name: `autodiscover.${domain}`, value: mailHostname },
    { kind: 'AUTOCONFIG', type: 'CNAME', name: `autoconfig.${domain}`, value: mailHostname },
  ];
}
