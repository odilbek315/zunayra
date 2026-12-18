import { pino } from 'pino';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MailcowClient } from '../../src/mailcow/client.js';
import { MailcowError } from '../../src/mailcow/errors.js';
import { startMock, type StartedMock } from '../helpers/mock-mailcow.js';

const logger = pino({ level: 'silent' });
let mock: StartedMock;

beforeAll(async () => {
  mock = await startMock({ seed: true });
});
afterAll(async () => {
  await mock.close();
});
beforeEach(() => {
  mock.state.failNext = null;
});

const make = (over: Partial<ConstructorParameters<typeof MailcowClient>[0]> = {}) =>
  new MailcowClient({
    baseUrl: mock.url,
    apiKey: mock.apiKey,
    timeoutMs: 2000,
    retries: 2,
    retryBaseMs: 5,
    logger,
    ...over,
  });

describe('MailcowClient', () => {
  it('reads a version', async () => {
    const v = await make().get<{ version: string }>('get/status/version');
    expect(v.version).toBeTruthy();
  });

  it('maps a hung request to TIMEOUT within the time budget', async () => {
    mock.state.failNext = 'timeout';
    const started = Date.now();
    const err = await make({ timeoutMs: 200, retries: 0 })
      .get('get/status/version')
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(MailcowError);
    expect((err as MailcowError).mailcowCode).toBe('TIMEOUT');
    expect((err as MailcowError).code).toBe('MAILCOW_UNAVAILABLE');
    expect((err as MailcowError).status).toBe(503);
    expect(Date.now() - started).toBeLessThan(1500);
  });

  it('retries GET on 500 and then succeeds (3 calls with retries 2)', async () => {
    let calls = 0;
    const fetchImpl: typeof fetch = async (input, init) => {
      calls++;
      if (calls <= 2) return new Response('{"type":"error"}', { status: 500 });
      return fetch(input, init);
    };
    const v = await make({ fetchImpl }).get<{ version: string }>('get/status/version');
    expect(v.version).toBeTruthy();
    expect(calls).toBe(3);
  });

  it('does not retry on 4xx', async () => {
    let calls = 0;
    const fetchImpl: typeof fetch = async () => {
      calls++;
      return new Response('{"type":"error","msg":"route not found"}', { status: 404 });
    };
    await expect(make({ fetchImpl }).get('get/nope')).rejects.toMatchObject({ mailcowCode: 'BAD_RESPONSE' });
    expect(calls).toBe(1);
  });

  it('gives up after retries are exhausted', async () => {
    let calls = 0;
    const fetchImpl: typeof fetch = async () => {
      calls++;
      return new Response('x', { status: 502 });
    };
    await expect(make({ fetchImpl }).get('get/status/version')).rejects.toMatchObject({ status: 503 });
    expect(calls).toBe(3);
  });

  it('never retries a write on 500', async () => {
    let calls = 0;
    const fetchImpl: typeof fetch = async () => {
      calls++;
      return new Response('{"type":"error"}', { status: 500 });
    };
    await expect(make({ fetchImpl }).write('add', 'domain', { domain: 'a.uz' })).rejects.toBeInstanceOf(MailcowError);
    expect(calls).toBe(1);
  });

  it('maps a danger message to REJECTED with the message key', async () => {
    const c = make();
    await c.write('add', 'domain', { domain: 'full.uz' });
    await c.write('add', 'mailbox', { local_part: 'u', domain: 'full.uz', name: 'U', password: 'Passw0rd!x', password2: 'Passw0rd!x', quota: 10 });
    const err = (await c.write('delete', 'domain', ['full.uz']).catch((e: unknown) => e)) as MailcowError;
    expect(err).toBeInstanceOf(MailcowError);
    expect(err.mailcowCode).toBe('REJECTED');
    expect(err.mailcowMessage).toBe('domain_not_empty');
    expect(err.code).toBe('MAILCOW_REJECTED');
    expect(err.status).toBe(422);
  });

  it('maps conflict-type keys to CONFLICT 409', async () => {
    const c = make();
    await c.write('add', 'domain', { domain: 'dup.uz' });
    const err = (await c.write('add', 'domain', { domain: 'dup.uz' }).catch((e: unknown) => e)) as MailcowError;
    expect(err.mailcowMessage).toBe('domain_exists');
    expect(err.code).toBe('CONFLICT');
    expect(err.status).toBe(409);
  });

  it('maps a bad key to AUTH (503) and logs an error', async () => {
    const lines: string[] = [];
    const log = pino({ level: 'debug' }, { write: (s: string) => void lines.push(s) });
    const err = (await make({ apiKey: 'wrong-key-wrong-key-wrong', logger: log })
      .get('get/status/version')
      .catch((e: unknown) => e)) as MailcowError;
    expect(err.mailcowCode).toBe('AUTH');
    expect(err.status).toBe(503);
    expect(err.message).not.toContain('wrong-key');
    expect(lines.some((l) => l.includes('MAILCOW_API_KEY') && l.includes('"level":50'))).toBe(true);
    expect(lines.join('')).not.toContain('wrong-key-wrong-key-wrong');
  });

  it('maps a refused connection to UNREACHABLE without leaking credentials', async () => {
    const c = make({ baseUrl: 'http://user:secretpw@127.0.0.1:1', retries: 0 });
    const err = (await c.get('get/status/version').catch((e: unknown) => e)) as MailcowError;
    expect(err.mailcowCode).toBe('UNREACHABLE');
    expect(err.message).not.toContain('secretpw');
    expect(err.message).not.toContain(mock.apiKey);
  });

  it('getList normalizes {} and null to [] and objects to values', async () => {
    const c = make({
      fetchImpl: (async (input: Parameters<typeof fetch>[0]) => {
        const u = String(input);
        const body = u.endsWith('/empty') ? '{}' : u.endsWith('/null') ? 'null' : '{"a":{"x":1},"b":{"x":2}}';
        return new Response(body, { status: 200 });
      }) as typeof fetch,
    });
    expect(await c.getList('get/empty')).toEqual([]);
    expect(await c.getList('get/null')).toEqual([]);
    expect(await c.getList('get/obj')).toEqual([{ x: 1 }, { x: 2 }]);
  });

  it('tracks status unknown -> connected -> degraded -> down -> connected', async () => {
    let fail = false;
    const fetchImpl: typeof fetch = async (input, init) =>
      fail ? new Response('boom', { status: 500 }) : fetch(input, init);
    const c = make({ fetchImpl, retries: 0 });
    expect(c.status()).toMatchObject({ state: 'unknown', lastSuccessAt: null, lastError: null, consecutiveFailures: 0 });
    await c.get('get/status/version');
    expect(c.status().state).toBe('connected');
    expect(c.status().lastSuccessAt).toBeInstanceOf(Date);
    fail = true;
    await c.get('get/status/version').catch(() => {});
    expect(c.status()).toMatchObject({ state: 'degraded', consecutiveFailures: 1 });
    expect(c.status().lastError).toBeTruthy();
    await c.get('get/status/version').catch(() => {});
    await c.get('get/status/version').catch(() => {});
    expect(c.status()).toMatchObject({ state: 'down', consecutiveFailures: 3 });
    fail = false;
    await c.get('get/status/version');
    expect(c.status()).toMatchObject({ state: 'connected', consecutiveFailures: 0 });
  });

  it('a rejected write still counts as a healthy connection', async () => {
    const c = make();
    await c.write('delete', 'domain', ['nonexistent.uz']).catch(() => {});
    expect(c.status().state).toBe('connected');
  });
});
