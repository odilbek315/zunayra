import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createMockMailcow } from '../src/app.js';

const KEY = 'test-key-0123456789';
const RO = 'ro-key-0123456789';
const api = (path: string) => `/api/v1/${path}`;

let app: ReturnType<typeof createMockMailcow>['app'];
const get = (p: string) => request(app).get(api(p)).set('X-API-Key', KEY);
const post = (p: string, body: unknown) => request(app).post(api(p)).set('X-API-Key', KEY).send(body as object);

beforeEach(() => {
  ({ app } = createMockMailcow({ apiKey: KEY, readOnlyKey: RO, allowReset: true }));
});

const mkDomain = (domain = 'example.org', extra: object = {}) => post('add/domain', { domain, quota: 10240, ...extra });
const mkBox = (local = 'bob', domain = 'example.org', extra: object = {}) =>
  post('add/mailbox', { local_part: local, domain, password: 'longenough1', password2: 'longenough1', quota: 100, ...extra });

describe('auth', () => {
  it('401 without or with wrong key', async () => {
    const r = await request(app).get(api('get/domain/all'));
    expect(r.status).toBe(401);
    expect(r.body).toEqual({ type: 'error', msg: 'authentication failed' });
    expect((await request(app).get(api('get/domain/all')).set('X-API-Key', 'nope')).status).toBe(401);
  });
  it('403 for read-only key on POST, but GET works', async () => {
    const r = await request(app).post(api('add/domain')).set('X-API-Key', RO).send({ domain: 'a.org' });
    expect(r.status).toBe(403);
    expect(r.body).toEqual({ type: 'error', msg: 'API read/write access denied' });
    expect((await request(app).get(api('get/domain/all')).set('X-API-Key', RO)).status).toBe(200);
  });
  it('unsupported routes 404', async () => {
    expect((await get('get/nothing/all')).status).toBe(404);
    expect((await post('add/rl-domain', {})).status).toBe(404);
  });
});

describe('domains', () => {
  it('add then list returns bytes', async () => {
    const r = await mkDomain();
    expect(r.status).toBe(200);
    expect(r.body[0]).toMatchObject({ type: 'success', msg: ['domain_added', 'example.org'] });
    const list = await get('get/domain/all');
    expect(list.body).toHaveLength(1);
    expect(list.body[0]).toMatchObject({ domain_name: 'example.org', max_quota_for_domain: 10737418240, active: 1 });
  });
  it('duplicate and invalid', async () => {
    await mkDomain();
    expect((await mkDomain()).body[0]).toMatchObject({ type: 'danger', msg: ['domain_exists', 'example.org'] });
    expect((await mkDomain('not a domain')).body[0]).toMatchObject({ type: 'danger', msg: ['domain_invalid'] });
  });
  it('delete non-empty domain is danger domain_not_empty (HTTP 200)', async () => {
    await mkDomain();
    await mkBox();
    const r = await post('delete/domain', ['example.org']);
    expect(r.status).toBe(200);
    expect(r.body[0]).toMatchObject({ type: 'danger', msg: ['domain_not_empty', 'example.org'] });
  });
  it('edit keeps quota when 0, delete keeps dkim', async () => {
    await mkDomain();
    await post('edit/domain', { items: ['example.org'], attr: { quota: 0, description: 'x', active: 0 } });
    expect((await get('get/domain/example.org')).body).toMatchObject({ max_quota_for_domain: 10737418240, description: 'x', active: 0 });
    await post('delete/domain', ['example.org']);
    expect((await get('get/domain/all')).body).toEqual({});
    expect((await get('get/dkim/example.org')).body.dkim_selector).toBe('dkim');
  });
});

describe('mailboxes', () => {
  it('MiB in, bytes out, no password in response', async () => {
    await mkDomain();
    expect((await mkBox()).body[0]).toMatchObject({ type: 'success', msg: ['mailbox_added', 'bob@example.org'] });
    const r = await get('get/mailbox/bob@example.org');
    expect(r.body).toMatchObject({ username: 'bob@example.org', quota: 100 * 1048576, active: 1, quota_used: 0 });
    expect(JSON.stringify((await get('get/mailbox/all')).body)).not.toContain('longenough1');
    expect(JSON.stringify(r.body)).not.toMatch(/passw(or)?d"\s*:\s*"/);
  });
  it('errors', async () => {
    expect((await mkBox()).body[0]).toMatchObject({ msg: ['domain_not_found', 'example.org'] });
    await mkDomain('example.org', { mailboxes: 1 });
    expect((await mkBox('a', 'example.org', { password: 'short', password2: 'short' })).body[0].msg).toEqual(['password_complexity']);
    await mkBox('a');
    expect((await mkBox('a')).body[0].msg).toEqual(['object_exists', 'a@example.org']);
    expect((await mkBox('b')).body[0].msg[0]).toBe('max_mailbox_exceeded');
  });
  it('edit active 2 and quota, delete', async () => {
    await mkDomain();
    await mkBox();
    await post('edit/mailbox', { items: ['bob@example.org'], attr: { active: 2, quota: 50, name: 'Bob' } });
    expect((await get('get/mailbox/bob@example.org')).body).toMatchObject({ active: 2, quota: 50 * 1048576, name: 'Bob' });
    await post('delete/mailbox', ['bob@example.org']);
    expect((await get('get/mailbox/all')).body).toEqual({});
  });
  it('unknown domain in all/{domains} returns everything (gotcha)', async () => {
    await mkDomain();
    await mkDomain('other.org');
    await mkBox('bob', 'example.org');
    await mkBox('eve', 'other.org');
    expect((await get('get/mailbox/all/other.org')).body).toHaveLength(1);
    expect((await get('get/mailbox/all/other.org,unknown.org')).body).toHaveLength(2);
  });
});

describe('aliases', () => {
  it('empty all is {}', async () => {
    expect((await get('get/alias/all')).body).toEqual({});
  });
  it('add without active defaults to 0; goto splitting; edit replaces goto', async () => {
    await mkDomain();
    const r = await post('add/alias', { address: 'sales@example.org', goto: 'a@x.org, b@x.org;c@x.org\nd@x.org' });
    expect(r.body[0].msg).toEqual(['alias_added', 'sales@example.org']);
    const al = (await get('get/alias/sales@example.org')).body;
    expect(al).toMatchObject({ id: 1, active: 0, goto: 'a@x.org,b@x.org,c@x.org,d@x.org' });
    await post('edit/alias', { items: [1], attr: { goto: 'z@x.org', active: 1 } });
    expect((await get('get/alias/1')).body).toMatchObject({ goto: 'z@x.org', active: 1 });
    expect((await get('get/alias/all/example.org')).body).toHaveLength(1);
    await post('delete/alias', [1]);
    expect((await get('get/alias/all')).body).toEqual({});
  });
  it('conflicts', async () => {
    await mkDomain();
    await mkBox();
    expect((await post('add/alias', { address: 'bob@example.org', goto: 'a@x.org' })).body[0].msg[0]).toBe('is_alias_or_mailbox');
    expect((await post('add/alias', { address: 'q@example.org' })).body[0].type).toBe('danger');
  });
});

describe('dkim', () => {
  it('generated on domain add, add/delete routes', async () => {
    expect((await get('get/dkim/none.org')).body).toEqual({});
    await mkDomain('example.org', { key_size: 0 });
    expect((await get('get/dkim/example.org')).body).toEqual({});
    await post('add/dkim', { domains: 'example.org', dkim_selector: 'dkim', key_size: 2048 });
    const k = (await get('get/dkim/example.org')).body;
    expect(k.dkim_txt).toMatch(/^v=DKIM1;k=rsa;t=s;s=email;p=MOCK[0-9a-f]+$/);
    expect(k).toMatchObject({ dkim_selector: 'dkim', length: '2048' });
    await post('delete/dkim', ['example.org']);
    expect((await get('get/dkim/example.org')).body).toEqual({});
  });
});

describe('status and logs', () => {
  it('fixtures', async () => {
    expect((await get('get/status/version')).body).toEqual({ version: '2026-12a' });
    expect((await get('get/status/containers')).body['postfix-mailcow'].state).toBe('running');
    expect((await get('get/status/vmail')).body.used_percent).toBe('12%');
    expect((await get('get/status/host')).body.cpu.cores).toBe(4);
    expect(Array.isArray((await get('get/logs/postfix')).body)).toBe(true);
    expect((await get('get/logs/postfix/1')).body).toHaveLength(1);
    expect((await get('get/logs/netfilter/1-2')).body).toHaveLength(2);
    expect((await get('get/logs/rspamd-stats')).body.scanned).toBe(1234);
    expect((await get('get/logs/bogus')).status).toBe(404);
    expect((await get('get/mailq/all')).body[0].queue_id).toBe('MOCKQID1');
    expect((await get('get/fail2ban')).body.active_bans).toHaveLength(1);
  });
});

describe('test hooks', () => {
  it('fail-next danger / http500', async () => {
    await request(app).post('/__mock/fail-next').set('X-API-Key', KEY).send({ mode: 'danger' }).expect(200);
    const r = await mkDomain();
    expect(r.status).toBe(200);
    expect(r.body[0].type).toBe('danger');
    expect((await get('get/domain/all')).body).toEqual({});
    await request(app).post('/__mock/fail-next').set('X-API-Key', KEY).send({ mode: 'http500' }).expect(200);
    expect((await get('get/domain/all')).status).toBe(500);
    expect((await get('get/domain/all')).status).toBe(200);
  });
  it('reset clears state; hooks 404 without allowReset or key', async () => {
    await mkDomain();
    await request(app).post('/__mock/reset').set('X-API-Key', KEY).expect(200);
    expect((await get('get/domain/all')).body).toEqual({});
    await request(app).post('/__mock/reset').expect(404);
    const off = createMockMailcow({ apiKey: KEY }).app;
    await request(off).post('/__mock/reset').set('X-API-Key', KEY).expect(404);
  });
  it('invalid JSON is 400', async () => {
    const r = await request(app).post(api('add/domain')).set('X-API-Key', KEY).set('Content-Type', 'application/json').send('{bad');
    expect(r.status).toBe(400);
  });
});
