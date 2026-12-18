import type { DnsResolver } from './resolver.js';
import type { DnsStatus, ExpectedRecord } from './expected-records.js';

export type DnsCheckResult = ExpectedRecord & { status: DnsStatus; found: string[]; message: string };

export interface DnsCheckContext {
  mailHostname: string;
  serverIpv4?: string;
  /** Mailcow could not be read, so the DKIM key is unknown (not merely "not generated"). */
  dkimUnavailable?: boolean;
}

type Outcome = Pick<DnsCheckResult, 'status' | 'found' | 'message'>;

const norm = (h: string) => h.replace(/\.$/, '').toLowerCase();
const joinTxt = (rows: string[][]) => rows.map((r) => r.join(''));

class Lookup extends Error {
  constructor(readonly outcome: Outcome) {
    super(outcome.message);
  }
}

async function query<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    const code = (e as { code?: string } | null)?.code;
    if (code === 'ENOTFOUND' || code === 'ENODATA') {
      throw new Lookup({ status: 'MISSING', found: [], message: 'Record not found' });
    }
    throw new Lookup({ status: 'UNKNOWN', found: [], message: `DNS lookup failed (${code ?? 'unknown error'})` });
  }
}

const dkimP = (txt: string) => /(?:^|;)\s*p=([^;]*)/.exec(txt)?.[1]?.replace(/\s+/g, '') ?? null;

async function checkOne(rec: ExpectedRecord, r: DnsResolver, ctx: DnsCheckContext): Promise<Outcome> {
  switch (rec.kind) {
    case 'MX': {
      const found = (await query(() => r.resolveMx(rec.name))).map((m) => norm(m.exchange));
      const ok = found.includes(norm(ctx.mailHostname));
      return { status: ok ? 'CONFIGURED' : 'INVALID', found, message: ok ? 'MX points to the mail server' : 'MX does not point to the mail server' };
    }
    case 'SPF': {
      const all = joinTxt(await query(() => r.resolveTxt(rec.name)));
      const spf = all.filter((t) => t.toLowerCase().startsWith('v=spf1'));
      if (spf.length === 0) return { status: 'MISSING', found: [], message: 'No SPF record found' };
      if (spf.length > 1) return { status: 'INVALID', found: spf, message: 'Invalid: multiple SPF records' };
      const tokens = spf[0]!.toLowerCase().split(/\s+/);
      const authorises =
        tokens.includes('mx') ||
        tokens.includes(`a:${ctx.mailHostname.toLowerCase()}`) ||
        (ctx.serverIpv4 !== undefined && tokens.includes(`ip4:${ctx.serverIpv4}`));
      const strict = tokens.includes('-all') || tokens.includes('~all');
      const ok = authorises && strict;
      return {
        status: ok ? 'CONFIGURED' : 'INVALID',
        found: spf,
        message: ok ? 'SPF is configured' : 'SPF does not authorise the mail server or does not end with -all/~all',
      };
    }
    case 'DKIM': {
      if (ctx.dkimUnavailable) return { status: 'UNKNOWN', found: [], message: 'Could not read DKIM key from Mailcow' };
      if (rec.value === '(key not generated yet)') return { status: 'PENDING', found: [], message: 'DKIM key not generated yet' };
      const txts = joinTxt(await query(() => r.resolveTxt(rec.name))).filter((t) => dkimP(t) !== null);
      if (txts.length === 0) return { status: 'MISSING', found: [], message: 'No DKIM record found' };
      const expected = dkimP(rec.value);
      const ok = txts.some((t) => dkimP(t) === expected);
      return { status: ok ? 'CONFIGURED' : 'INVALID', found: txts, message: ok ? 'DKIM key matches' : 'DKIM key does not match' };
    }
    case 'DMARC': {
      const dm = joinTxt(await query(() => r.resolveTxt(rec.name))).filter((t) => t.startsWith('v=DMARC1'));
      if (dm.length === 0) return { status: 'MISSING', found: [], message: 'No DMARC record found' };
      if (dm.length > 1) return { status: 'INVALID', found: dm, message: 'Invalid: multiple DMARC records' };
      return { status: 'CONFIGURED', found: dm, message: 'DMARC is configured' };
    }
    case 'A': {
      const found = await query(() => r.resolve4(rec.name));
      if (ctx.serverIpv4) {
        const ok = found.includes(ctx.serverIpv4);
        return { status: ok ? 'CONFIGURED' : 'INVALID', found, message: ok ? 'A record points to the server' : 'A record does not point to the server IP' };
      }
      return { status: 'CONFIGURED', found, message: 'IP not verified (SERVER_IPV4 not configured)' };
    }
    case 'PTR': {
      if (!ctx.serverIpv4) return { status: 'UNKNOWN', found: [], message: 'Cannot check PTR (SERVER_IPV4 not configured)' };
      const found = await query(() => r.reverse(ctx.serverIpv4!));
      const ok = found.map(norm).includes(norm(ctx.mailHostname));
      return { status: ok ? 'CONFIGURED' : 'INVALID', found, message: ok ? 'Reverse DNS is configured' : 'Reverse DNS does not match the mail hostname' };
    }
    case 'AUTODISCOVER':
    case 'AUTOCONFIG': {
      const found = await query(() => r.resolveCname(rec.name));
      const ok = found.map(norm).includes(norm(ctx.mailHostname));
      return { status: ok ? 'CONFIGURED' : 'INVALID', found, message: ok ? 'CNAME points to the mail server' : 'CNAME does not point to the mail server' };
    }
  }
}

export async function checkDns(expected: ExpectedRecord[], resolver: DnsResolver, ctx: DnsCheckContext): Promise<DnsCheckResult[]> {
  return Promise.all(
    expected.map(async (rec) => {
      try {
        return { ...rec, ...(await checkOne(rec, resolver, ctx)) };
      } catch (e) {
        if (e instanceof Lookup) return { ...rec, ...e.outcome };
        return { ...rec, status: 'UNKNOWN' as const, found: [], message: 'DNS lookup failed' };
      }
    }),
  );
}
