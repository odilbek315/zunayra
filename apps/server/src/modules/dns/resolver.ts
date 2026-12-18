import { Resolver } from 'node:dns/promises';

export interface DnsResolver {
  resolveMx(name: string): Promise<{ exchange: string; priority: number }[]>;
  resolveTxt(name: string): Promise<string[][]>;
  resolve4(name: string): Promise<string[]>;
  resolveCname(name: string): Promise<string[]>;
  reverse(ip: string): Promise<string[]>;
}

const QUERY_TIMEOUT_MS = 5000;

export function createResolver(servers?: string[]): DnsResolver {
  const r = new Resolver({ timeout: QUERY_TIMEOUT_MS, tries: 1 });
  if (servers && servers.length > 0) r.setServers(servers);
  return {
    resolveMx: (n) => r.resolveMx(n),
    resolveTxt: (n) => r.resolveTxt(n),
    resolve4: (n) => r.resolve4(n),
    resolveCname: (n) => r.resolveCname(n),
    reverse: (ip) => r.reverse(ip),
  };
}
