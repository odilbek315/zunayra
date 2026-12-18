import { createServer } from 'node:net';
import { pino } from 'pino';
import { describe, expect, it } from 'vitest';
import { MailcowClient } from '../../src/mailcow/client.js';
import { MailcowError } from '../../src/mailcow/errors.js';
import { MailcowService } from '../../src/mailcow/service.js';

type Handler = (url: string) => unknown;
function setup(handler: Handler, extra: { lines?: string[]; baseUrl?: string; retries?: number } = {}) {
  const lines = extra.lines ?? [];
  const logger = pino({ level: 'debug' }, { write: (s: string) => void lines.push(s) });
  const calls: string[] = [];
  const fetchImpl = (async (input: Parameters<typeof fetch>[0]) => {
    const url = String(input);
    calls.push(url);
    const out = handler(url);
    if (out instanceof Response) return out;
    return new Response(JSON.stringify(out), { status: 200 });
  }) as typeof fetch;
  const client = new MailcowClient({
    baseUrl: extra.baseUrl ?? 'http://mc.test',
    apiKey: 'test-api-key-0123456789abcdef',
    timeoutMs: 500,
    retries: extra.retries ?? 0,
    retryBaseMs: 1,
    logger,
    fetchImpl,
  });
  return { svc: new MailcowService(client), client, calls, lines };
}

const domainRow = (name: string) => ({ domain_name: name, active_int: 1 });
const mboxRow = (address: string) => ({ username: address, local_part: address.split('@')[0], domain: address.split('@')[1] });

describe('strict guards', () => {
  it('treats [] as empty: getDomain/getMailbox/getAlias/getDkim return null', async () => {
    const { svc } = setup(() => []);
    expect(await svc.getDomain('a.uz')).toBeNull();
    expect(await svc.getMailbox('u@a.uz')).toBeNull();
    expect(await svc.getAlias('x@a.uz')).toBeNull();
    expect(await svc.getAlias(5)).toBeNull();
    expect(await svc.getDkim('a.uz')).toBeNull();
    expect(await svc.listMailboxes('a.uz')).toEqual([]);
  });

  it('getDomain rejects a name mismatch (alias domain returns its target)', async () => {
    const { svc, calls } = setup(() => domainRow('target.uz'));
    expect(await svc.getDomain('aliasdom.uz')).toBeNull();
    expect(await svc.listMailboxes('aliasdom.uz')).toEqual([]);
    expect(calls.some((c) => c.includes('get/mailbox/all'))).toBe(false);
    expect(await svc.getDomain('TARGET.uz')).toMatchObject({ name: 'target.uz' });
  });

  it('listMailboxes/listAliases filter out rows of other domains', async () => {
    const { svc } = setup((u) => {
      if (u.includes('get/domain/')) return domainRow('a.uz');
      if (u.includes('get/mailbox/all')) return [mboxRow('u@a.uz'), mboxRow('v@b.uz')];
      return [
        { id: 1, address: 'x@a.uz', domain: 'a.uz', goto: 'u@a.uz', active_int: 1 },
        { id: 2, address: 'y@b.uz', domain: 'b.uz', goto: 'v@b.uz', active_int: 1 },
      ];
    });
    expect((await svc.listMailboxes('a.uz')).map((m) => m.address)).toEqual(['u@a.uz']);
    expect((await svc.listAliases('a.uz')).map((a) => a.address)).toEqual(['x@a.uz']);
  });

  it('getMailbox/getAlias return null on identity mismatch', async () => {
    const { svc } = setup((u) =>
      u.includes('get/mailbox/') ? mboxRow('other@a.uz') : { id: 9, address: 'other@a.uz', domain: 'a.uz', goto: 'z@a.uz' },
    );
    expect(await svc.getMailbox('u@a.uz')).toBeNull();
    expect(await svc.getAlias('x@a.uz')).toBeNull();
    expect(await svc.getAlias(3)).toBeNull();
    expect(await svc.getAlias(9)).toMatchObject({ id: 9 });
  });
});

describe('error bodies on reads', () => {
  it('200 {type:"error"} -> BAD_RESPONSE (503), {type:"danger"} -> REJECTED', async () => {
    const e1 = await setup(() => ({ type: 'error', msg: 'oops' })).client.get('get/x').catch((e: unknown) => e);
    expect(e1).toMatchObject({ mailcowCode: 'BAD_RESPONSE', status: 503 });
    const e2 = await setup(() => ({ type: 'danger', msg: ['access_denied', 'x'] })).client.get('get/x').catch((e: unknown) => e);
    expect(e2).toMatchObject({ mailcowCode: 'REJECTED', mailcowMessage: 'access_denied', status: 422 });
  });

  it('single-object reads throw BAD_RESPONSE on null/array/scalar', async () => {
    for (const body of [null, [], 'x']) {
      const { svc } = setup(() => body);
      for (const fn of [() => svc.getVmail(), () => svc.getHost(), () => svc.getRspamdStats(), () => svc.getFail2ban(), () => svc.getVersion()]) {
        const err = await fn().catch((e: unknown) => e);
        expect(err).toBeInstanceOf(MailcowError);
        expect((err as MailcowError).mailcowCode).toBe('BAD_RESPONSE');
      }
    }
  });

  it('getLogs guards NaN / non-integer / <1 counts', async () => {
    const { svc, calls } = setup(() => []);
    for (const n of [Number.NaN, 2.5, 0, -3, Number.POSITIVE_INFINITY]) await svc.getLogs('postfix', n);
    expect(calls.every((c) => c.endsWith('/get/logs/postfix/1'))).toBe(true);
    await svc.getLogs('postfix', 50);
    expect(calls.at(-1)).toMatch(/postfix\/50$/);
  });
});

describe('outage logging', () => {
  it('warns once per failed call with a sanitized cause and no secrets', async () => {
    const lines: string[] = [];
    const { client } = setup(() => new Response('x', { status: 502 }), {
      lines,
      retries: 2,
      baseUrl: 'http://user:secretpw@mc.test',
    });
    await client.get('get/status/version').catch(() => {});
    const warns = lines.filter((l) => l.includes('"level":40'));
    expect(warns).toHaveLength(1);
    expect(warns[0]).toContain('http_502');
    expect(warns[0]).toContain('get/status/version');
    const all = lines.join('');
    expect(all).not.toContain('secretpw');
    expect(all).not.toContain('test-api-key');
  });

  it('logs ECONNREFUSED-style codes and timeouts', async () => {
    const lines: string[] = [];
    const logger = pino({ level: 'debug' }, { write: (s: string) => void lines.push(s) });
    const port = await new Promise<number>((resolve) => {
      const srv = createServer().listen(0, '127.0.0.1', () => {
        const p = (srv.address() as { port: number }).port;
        srv.close(() => resolve(p));
      });
    });
    const refused = new MailcowClient({
      baseUrl: `http://127.0.0.1:${port}`, apiKey: 'k'.repeat(20), timeoutMs: 500, retries: 0, logger,
    });
    await refused.get('get/status/version').catch(() => {});
    expect(lines.join('')).toContain('ECONNREFUSED');
    const timeout = new MailcowClient({
      baseUrl: 'http://mc.test', apiKey: 'k'.repeat(20), timeoutMs: 20, retries: 0, logger,
      fetchImpl: ((_u: unknown, init?: RequestInit) =>
        new Promise((_res, rej) => init?.signal?.addEventListener('abort', () => rej(init.signal!.reason)))) as typeof fetch,
    });
    await timeout.get('get/x').catch(() => {});
    expect(lines.join('')).toContain('"cause":"timeout"');
  });
});
