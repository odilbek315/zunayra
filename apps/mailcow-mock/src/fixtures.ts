// Deterministic fixtures for status/log/queue routes. Nothing here is real data.

export const VERSION = '2026-12a';

export const containers = {
  'postfix-mailcow': { type: 'info', container: 'postfix-mailcow', state: 'running', started_at: '2026-12-01T08:00:00.000000000Z', image: 'ghcr.io/mailcow/postfix:mock' },
  'dovecot-mailcow': { type: 'info', container: 'dovecot-mailcow', state: 'running', started_at: '2026-12-01T08:00:01.000000000Z', image: 'ghcr.io/mailcow/dovecot:mock' },
  'rspamd-mailcow': { type: 'info', container: 'rspamd-mailcow', state: 'running', started_at: '2026-12-01T08:00:02.000000000Z', image: 'ghcr.io/mailcow/rspamd:mock' },
  'sogo-mailcow': { type: 'info', container: 'sogo-mailcow', state: 'running', started_at: '2026-12-01T08:00:03.000000000Z', image: 'ghcr.io/mailcow/sogo:mock' },
  'nginx-mailcow': { type: 'info', container: 'nginx-mailcow', state: 'running', started_at: '2026-12-01T08:00:04.000000000Z', image: 'ghcr.io/mailcow/nginx:mock' },
};

export const vmail = { type: 'info', disk: '/dev/mock', used: '12G', total: '100G', used_percent: '12%' };

export const host = {
  cpu: { cores: 4, usage: 7.5 },
  memory: { total: 8589934592, usage: 41.2, swap: { total: 1073741824, free: 1073741824, used: 0 } },
  uptime: 864000,
  system_time: '18/12/2026 10:00:00',
  architecture: 'x86_64',
};

const T = 1766000000;

export const logsByType: Record<string, unknown[]> = {
  postfix: [
    { time: String(T + 2), program: 'postfix/smtpd', priority: 'info', message: 'connect from mock.example[192.0.2.10]' },
    { time: String(T + 1), program: 'postfix/qmgr', priority: 'info', message: 'mock: removed' },
  ],
  dovecot: [
    { time: String(T + 2), program: 'dovecot', priority: 'info', message: 'imap-login: Login: user=<mock@example.org>' },
    { time: String(T + 1), program: 'dovecot', priority: 'info', message: 'imap(mock@example.org): Logged out' },
  ],
  'rspamd-history': [
    { unix_time: T + 2, time_real: 0.12, score: 0.5, required_score: 15, action: 'no action', thresholds: { 'reject': 15 }, ip: '192.0.2.10', user: 'unknown', sender_smtp: 'a@mock.example', sender_mime: 'a@mock.example', 'rcpt_smtp': ['mock@example.org'], 'rcpt_mime': ['mock@example.org'], subject: 'Mock message', 'message-id': '<mock-1@mock.example>', size: 1024, is_skipped: false, symbols: {} },
  ],
  netfilter: [
    { time: T + 2, priority: 'crit', message: 'Banning 192.0.2.99/32 for 60 minutes' },
    { time: T + 1, priority: 'info', message: 'Whitelist was changed, it has 0 entries' },
  ],
  api: [
    { time: T + 2, uri: '/api/v1/get/status/version', method: 'GET', remote: '127.0.0.1', data: '' },
  ],
  ratelimited: [
    { time: T + 2, rcpt: 'x@mock.example', from: 'mock@example.org', user: 'mock@example.org', rl_info: '100 / 1 h', rl_name: 'mailbox', rl_hash: 'RLmock', qid: 'MOCKQID1', ip: '192.0.2.10', message_id: '<mock-2@example.org>', header_subject: 'Mock', header_from: 'mock@example.org', message: 'mock rate limited' },
  ],
};

export const rspamdStats = {
  version: '3.mock',
  uptime: 864000,
  scanned: 1234,
  learned: 12,
  actions: { reject: 3, 'add header': 5, 'no action': 1226 },
  spam_count: 8,
  ham_count: 1226,
  statfiles: [],
  fuzzy_hashes: {},
};

export const mailq = [
  { queue_name: 'active', queue_id: 'MOCKQID1', arrival_time: T, message_size: 2048, forced_expire: false, sender: 'mock@example.org', recipients: ['x@mock.example'] },
];

export const fail2ban = {
  ban_time: 600,
  ban_time_increment: 1,
  max_ban_time: 86400,
  netban_ipv4: 32,
  netban_ipv6: 128,
  max_attempts: 10,
  retry_window: 600,
  banlist_id: 'mock-banlist',
  manage_external: 0,
  regex: {},
  whitelist: '',
  blacklist: '',
  perm_bans: [],
  active_bans: [{ queued_for_unban: 0, network: '192.0.2.99/32', ip: '192.0.2.99', banned_until: T + 3600 }],
};
