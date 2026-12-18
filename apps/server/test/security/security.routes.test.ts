import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, createUserAndLogin, loginAs, registerSuperAdmin, SUPER_ADMIN } from '../helpers/auth.js';
import { resetDb, testPrisma } from '../helpers/db.js';
import { fakeMailcow } from '../helpers/fake-mailcow.js';

beforeEach(async () => {
  await resetDb(testPrisma);
});
const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
const T = 1766000000;

const logs = {
  dovecot: [
    { time: String(T + 5), program: 'dovecot', priority: 'info', message: 'imap-login: Disconnected (auth failed, 3 attempts): user=<a@a.uz>, rip=203.0.113.7 password=hunter2' },
    { time: String(T + 4), program: 'dovecot', priority: 'info', message: 'imap-login: Login: user=<a@a.uz>' },
  ],
  netfilter: [
    { time: T + 3, priority: 'crit', message: 'Banning 192.0.2.99/32 for 60 minutes' },
    { time: T + 2, priority: 'info', message: 'Whitelist was changed' },
  ],
  'rspamd-history': [
    { unix_time: T + 1, score: 20, action: 'reject', ip: '198.51.100.1', sender_smtp: 's@x.example', rcpt_smtp: ['a@a.uz'], subject: 'SECRET SUBJECT' },
    { unix_time: T, score: 0, action: 'no action', ip: '1.1.1.1', sender_smtp: 's@x.example', rcpt_smtp: ['a@a.uz'] },
  ],
  postfix: [
    { time: String(T + 6), program: 'postfix/smtp', message: 'Q: to=<a@a.uz>, status=deferred (timeout) sasl_password=abc' },
    { time: String(T + 7), program: 'postfix/smtp', message: 'Q: to=<a@a.uz>, status=sent' },
    { time: String(T + 9), program: 'postfix/smtpd', message: 'warning: unknown[198.51.100.5]: SASL LOGIN authentication failed: UGFzc3dvcmQ6' },
  ],
  ratelimited: [{ time: T + 8, rcpt: 'x@y.z', from: 'a@a.uz', ip: '192.0.2.10', message: 'rate limited', rl_name: 'mailbox', rl_info: '100 / 1 h' }],
};
const fail2ban = {
  ban_time: 600, ban_time_increment: 1, max_ban_time: 86400, max_attempts: 10, retry_window: 600, netban_ipv4: 32, netban_ipv6: 128,
  whitelist: '10.0.0.0/8\n192.168.0.0/16', blacklist: '', regex: { secret: 'x' },
  perm_bans: [{ network: '1.2.3.0/24', ip: '1.2.3.4' }],
  active_bans: [{ queued_for_unban: 0, network: '192.0.2.99/32', ip: '192.0.2.99', banned_until: T + 3600 }],
};

async function setup(down = false) {
  const app = createTestApp({ mailcow: fakeMailcow({ logs, fail2ban, down }) });
  await registerSuperAdmin(app);
  const sa = (await loginAs(app, SUPER_ADMIN.email, SUPER_ADMIN.password)).accessToken;
  return { app, sa };
}

describe('security permissions', () => {
  it('ADMIN gets 403 on events and fail2ban', async () => {
    const { app } = await setup();
    const a = await createUserAndLogin(app, 'ADMIN');
    expect((await request(app).get('/api/security/events').set(auth(a.token))).status).toBe(403);
    expect((await request(app).get('/api/security/fail2ban').set(auth(a.token))).status).toBe(403);
  });
});

describe('GET /api/security/events', () => {
  it.each(['auth-failures', 'bans', 'spam', 'delivery-errors', 'ratelimited'])('type %s', async (type) => {
    const { app, sa } = await setup();
    const r = await request(app).get(`/api/security/events?type=${type}`).set(auth(sa));
    expect(r.status).toBe(200);
    expect(r.body.events).toHaveLength(type === 'auth-failures' ? 2 : 1);
    expect(r.body.events[0].type).toBe(type);
  });
  it('sanitizes messages, extracts source ip, exposes only 4 fields', async () => {
    const { app, sa } = await setup();
    const r = await request(app).get('/api/security/events').set(auth(sa));
    const s = JSON.stringify(r.body);
    expect(s).not.toContain('hunter2');
    expect(s).not.toContain('=abc');
    expect(s).not.toContain('SECRET SUBJECT');
    const af = r.body.events.find((e: { source: string }) => e.source === '203.0.113.7');
    expect(af.source).toBe('203.0.113.7');
    expect(r.body.events.some((e: { source: string }) => e.source === '198.51.100.5')).toBe(true);
    expect(Object.keys(af).sort()).toEqual(['message', 'source', 'time', 'type']);
  });
  it('is sorted newest first and honours limit', async () => {
    const { app, sa } = await setup();
    const r = await request(app).get('/api/security/events?limit=2').set(auth(sa));
    expect(r.body.events).toHaveLength(2);
    expect(r.body.events[0].time >= r.body.events[1].time).toBe(true);
  });
  it('rejects bad type / limit > 500', async () => {
    const { app, sa } = await setup();
    expect((await request(app).get('/api/security/events?type=nope').set(auth(sa))).status).toBe(400);
    expect((await request(app).get('/api/security/events?limit=501').set(auth(sa))).status).toBe(400);
  });
  it('Mailcow down -> 503 MAILCOW_UNAVAILABLE', async () => {
    const { app, sa } = await setup(true);
    const r = await request(app).get('/api/security/events').set(auth(sa));
    expect(r.status).toBe(503);
    expect(r.body.error.code).toBe('MAILCOW_UNAVAILABLE');
  });
});

describe('GET /api/security/fail2ban', () => {
  it('returns bans and a settings summary without regex/lists', async () => {
    const { app, sa } = await setup();
    const r = await request(app).get('/api/security/fail2ban').set(auth(sa));
    expect(r.status).toBe(200);
    expect(r.body.activeBans).toEqual([{ ip: '192.0.2.99', network: '192.0.2.99/32', bannedUntil: new Date((T + 3600) * 1000).toISOString(), queuedForUnban: false }]);
    expect(r.body.settings).toMatchObject({ banTime: 600, maxAttempts: 10, permanentBans: 1, whitelistEntries: 2, blacklistEntries: 0 });
    expect(JSON.stringify(r.body)).not.toContain('10.0.0.0');
  });
});
