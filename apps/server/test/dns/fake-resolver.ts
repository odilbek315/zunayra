import type { DnsResolver } from '../../src/modules/dns/resolver.js';

export const dnsErr = (code: string) => Object.assign(new Error(code), { code });

type Fn<K extends keyof DnsResolver> = DnsResolver[K];
export function fakeResolver(o: Partial<{ [K in keyof DnsResolver]: Fn<K> | Awaited<ReturnType<Fn<K>>> | Error }> = {}): DnsResolver {
  const pick = (k: keyof DnsResolver) => async () => {
    const v = o[k] as unknown;
    if (v === undefined) throw dnsErr('ENOTFOUND');
    if (v instanceof Error) throw v;
    return v;
  };
  return {
    resolveMx: pick('resolveMx') as unknown as DnsResolver['resolveMx'],
    resolveTxt: pick('resolveTxt') as unknown as DnsResolver['resolveTxt'],
    resolve4: pick('resolve4') as unknown as DnsResolver['resolve4'],
    resolveCname: pick('resolveCname') as unknown as DnsResolver['resolveCname'],
    reverse: pick('reverse') as unknown as DnsResolver['reverse'],
  };
}
