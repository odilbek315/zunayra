import { createHash, timingSafeEqual } from 'node:crypto';
import express, { type ErrorRequestHandler, type Request, type Response } from 'express';
import * as fx from './fixtures.js';
import {
  MockState,
  type FailMode,
  type MockAlias,
  type MockDomain,
  type MockMailbox,
} from './state.js';

export { MockState } from './state.js';

export interface MockMailcowOptions {
  apiKey: string;
  readOnlyKey?: string;
  allowReset?: boolean;
  seed?: boolean;
}

type Msg = { type: 'success' | 'danger'; log: unknown[]; msg: unknown[] };
type Json = Record<string, unknown>;

const MIB = 1024 * 1024;
const DOMAIN_RE = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const LOG_TYPES = ['postfix', 'dovecot', 'rspamd-history', 'netfilter', 'api', 'ratelimited'];

const ok = (log: unknown[], ...msg: unknown[]): Msg => ({ type: 'success', log, msg });
const danger = (log: unknown[], ...msg: unknown[]): Msg => ({ type: 'danger', log, msg });
const now = () => new Date().toISOString().slice(0, 19).replace('T', ' ');
const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown, fallback: number): number => {
  if (v === undefined || v === null || v === '') return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};
const flag = (v: unknown, fallback: 0 | 1): 0 | 1 =>
  v === undefined || v === null || v === '' ? fallback : Number(v) ? 1 : 0;
const splitList = (v: unknown): string[] =>
  (Array.isArray(v) ? v.map(String) : String(v ?? '').split(/[\s,;]+/))
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
const strList = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);

function equalKeys(a: string, b: string): boolean {
  const ha = createHash('sha256').update(a).digest();
  const hb = createHash('sha256').update(b).digest();
  return timingSafeEqual(ha, hb);
}

export function seedState(state: MockState): void {
  const domain = 'demo.example';
  addDomain(state, { domain, description: 'Seeded demo domain' });
  addMailbox(state, { local_part: 'admin', domain, name: 'Demo Admin', password: 'mock-password-1', password2: 'mock-password-1', quota: 1024, active: 1 });
  addAlias(state, { address: `info@${domain}`, goto: `admin@${domain}`, active: 1 });
}

// ---------- domain ----------

function domainView(state: MockState, d: MockDomain): Json {
  const boxes = [...state.mailboxes.values()].filter((m) => m.domain === d.domain);
  const aliases = state.aliases.filter((a) => a.domain === d.domain);
  return {
    domain_name: d.domain,
    domain_h_name: d.domain,
    description: d.description,
    max_new_mailbox_quota: d.maxquota * MIB,
    def_new_mailbox_quota: d.defquota * MIB,
    quota_used_in_domain: '0',
    bytes_total: '0',
    msgs_total: '0',
    mboxes_in_domain: boxes.length,
    mboxes_left: Math.max(d.mailboxes - boxes.length, 0),
    max_num_aliases_for_domain: d.aliases,
    max_num_mboxes_for_domain: d.mailboxes,
    def_quota_for_mbox: d.defquota * MIB,
    max_quota_for_mbox: d.maxquota * MIB,
    max_quota_for_domain: d.quota * MIB,
    aliases_in_domain: aliases.length,
    aliases_left: Math.max(d.aliases - aliases.length, 0),
    backupmx: d.backupmx,
    backupmx_int: d.backupmx,
    gal: d.gal,
    gal_int: d.gal,
    active: d.active,
    active_int: d.active,
    relay_all_recipients: d.relay_all_recipients,
    relay_all_recipients_int: d.relay_all_recipients,
    relay_unknown_only: d.relay_unknown_only,
    relay_unknown_only_int: d.relay_unknown_only,
    relayhost: '0',
    rl: false,
    created: d.created,
    modified: d.modified,
    domain_admins: '-',
    ...(d.tags.length ? { tags: d.tags } : {}),
  };
}

function ensureDkim(state: MockState, domain: string, selector: string, length: number): boolean {
  if (state.dkim.has(domain)) return false;
  state.dkim.set(domain, { selector, length });
  return true;
}

function addDomain(state: MockState, b: Json): Msg[] {
  const domain = String(b.domain ?? '').trim().toLowerCase();
  if (!DOMAIN_RE.test(domain)) return [danger(['mailbox', 'add', 'domain', b], 'domain_invalid')];
  if (state.domains.has(domain)) return [danger(['mailbox', 'add', 'domain', b], 'domain_exists', domain)];
  const defquota = num(b.defquota, 3072);
  const maxquota = num(b.maxquota, 10240);
  const quota = num(b.quota, 10240);
  if (maxquota === 0 || defquota === 0) return [danger(['mailbox', 'add', 'domain', b], 'maxquota_empty')];
  state.domains.set(domain, {
    domain,
    description: String(b.description ?? domain),
    aliases: num(b.aliases, 400),
    mailboxes: num(b.mailboxes, 10),
    defquota,
    maxquota,
    quota,
    active: flag(b.active, 1),
    backupmx: flag(b.backupmx, 0),
    gal: flag(b.gal, 1),
    relay_all_recipients: flag(b.relay_all_recipients, 0),
    relay_unknown_only: flag(b.relay_unknown_only, 0),
    tags: strList(b.tags),
    created: now(),
    modified: null,
  });
  const out: Msg[] = [ok(['mailbox', 'add', 'domain', b], 'domain_added', domain)];
  const keySize = b.key_size === undefined ? 2048 : num(b.key_size, 0);
  if (keySize > 0 && ensureDkim(state, domain, String(b.dkim_selector || 'dkim'), keySize)) {
    out.push(ok(['mailbox', 'add', 'dkim', domain], 'dkim_added', domain));
  }
  return out;
}

function editDomain(state: MockState, items: string[], a: Json): Msg[] {
  return items.map((name) => {
    const d = state.domains.get(String(name).toLowerCase());
    if (!d) return danger(['mailbox', 'edit', 'domain', a], 'domain_not_found', String(name));
    if (a.description !== undefined) d.description = String(a.description);
    if (num(a.aliases, 0) > 0) d.aliases = num(a.aliases, d.aliases);
    if (num(a.mailboxes, 0) > 0) d.mailboxes = num(a.mailboxes, d.mailboxes);
    if (num(a.defquota, 0) > 0) d.defquota = num(a.defquota, d.defquota);
    if (num(a.maxquota, 0) > 0) d.maxquota = num(a.maxquota, d.maxquota);
    if (num(a.quota, 0) > 0) d.quota = num(a.quota, d.quota);
    d.active = flag(a.active, d.active);
    d.backupmx = flag(a.backupmx, d.backupmx);
    d.gal = flag(a.gal, d.gal);
    d.relay_all_recipients = flag(a.relay_all_recipients, d.relay_all_recipients);
    d.relay_unknown_only = flag(a.relay_unknown_only, d.relay_unknown_only);
    for (const t of strList(a.tags)) if (!d.tags.includes(t)) d.tags.push(t);
    d.modified = now();
    return ok(['mailbox', 'edit', 'domain', a], 'domain_modified', d.domain);
  });
}

function deleteDomain(state: MockState, items: string[]): Msg[] {
  return items.map((raw) => {
    const name = String(raw).toLowerCase();
    if (!state.domains.has(name)) return danger(['mailbox', 'delete', 'domain', raw], 'domain_not_found', name);
    const hasBox = [...state.mailboxes.values()].some((m) => m.domain === name);
    if (hasBox) return danger(['mailbox', 'delete', 'domain', raw], 'domain_not_empty', name);
    state.domains.delete(name);
    state.aliases = state.aliases.filter((a) => a.domain !== name);
    // The DKIM key is kept, as in Mailcow.
    return ok(['mailbox', 'delete', 'domain', raw], 'domain_removed', name);
  });
}

// ---------- mailbox ----------

const addr = (m: MockMailbox) => `${m.local_part}@${m.domain}`;

function mailboxView(state: MockState, m: MockMailbox): Json {
  const d = state.domains.get(m.domain);
  return {
    username: addr(m),
    domain: m.domain,
    local_part: m.local_part,
    name: m.name,
    active: m.active,
    active_int: m.active,
    quota: m.quota * MIB,
    quota_used: 0,
    messages: 0,
    percent_in_use: m.quota === 0 ? '- ' : 0,
    percent_class: 'success',
    created: m.created,
    modified: m.modified,
    last_imap_login: 0,
    last_smtp_login: 0,
    last_pop3_login: 0,
    last_sso_login: 0,
    last_sogo_login: 0,
    authsource: 'mailcow',
    attributes: { force_pw_update: '0', tls_enforce_in: '0', tls_enforce_out: '0', sogo_access: '1', imap_access: '1', pop3_access: '1', smtp_access: '1', sieve_access: '1', passwd_update: m.created, recovery_email: '' },
    custom_attributes: {},
    max_new_quota: (d?.maxquota ?? 0) * MIB,
    spam_aliases: [],
    rl: false,
    rl_scope: 'domain',
    is_relayed: 0,
    sender_acl: [],
    ...(m.tags.length ? { tags: m.tags } : {}),
  };
}

function passwordProblem(b: Json): string | null {
  const pw = String(b.password ?? '');
  if (pw.length < 8) return 'password_complexity';
  if (b.password2 !== undefined && String(b.password2) !== pw) return 'password_mismatch';
  return null;
}

function addMailbox(state: MockState, b: Json): Msg[] {
  const local = String(b.local_part ?? '').trim().toLowerCase();
  const domain = String(b.domain ?? '').trim().toLowerCase();
  const log = ['mailbox', 'add', 'mailbox', { ...b, password: '*', password2: '*' }];
  const d = state.domains.get(domain);
  if (!local || !/^[a-z0-9._+-]+$/.test(local)) return [danger(log, 'mailbox_invalid')];
  if (!d) return [danger(log, 'domain_not_found', domain)];
  const address = `${local}@${domain}`;
  if (state.mailboxes.has(address) || state.aliases.some((a) => a.address === address)) {
    return [danger(log, 'object_exists', address)];
  }
  const pwErr = passwordProblem(b);
  if (pwErr) return [danger(log, pwErr)];
  const boxes = [...state.mailboxes.values()].filter((m) => m.domain === domain);
  if (boxes.length >= d.mailboxes) return [danger(log, 'max_mailbox_exceeded', `${boxes.length}/${d.mailboxes}`)];
  const quota = num(b.quota, d.defquota);
  if (quota > d.maxquota) return [danger(log, 'mailbox_quota_exceeded', d.maxquota)];
  if (boxes.reduce((s, m) => s + m.quota, 0) + quota > d.quota) return [danger(log, 'mailbox_quota_left_exceeded', d.quota)];
  const active = num(b.active, 1);
  state.mailboxes.set(address, {
    local_part: local,
    domain,
    name: String(b.name ?? local),
    quota,
    active: (active === 0 || active === 2 ? active : 1) as 0 | 1 | 2,
    tags: strList(b.tags),
    created: now(),
    modified: null,
  });
  return [ok(log, 'mailbox_added', address)];
}

function editMailbox(state: MockState, items: string[], a: Json): Msg[] {
  return items.map((raw) => {
    const address = String(raw).toLowerCase();
    const m = state.mailboxes.get(address);
    const log = ['mailbox', 'edit', 'mailbox', { ...a, password: a.password ? '*' : undefined, password2: a.password2 ? '*' : undefined }];
    if (!m) return danger(log, 'access_denied');
    if (a.password !== undefined && a.password !== '') {
      const err = passwordProblem(a);
      if (err) return danger(log, err);
    }
    const d = state.domains.get(m.domain);
    if (a.quota !== undefined && a.quota !== '') {
      const q = num(a.quota, m.quota);
      if (d && q > d.maxquota) return danger(log, 'mailbox_quota_exceeded', d.maxquota);
      m.quota = q;
    }
    if (a.name !== undefined && a.name !== '') m.name = String(a.name);
    if (a.active !== undefined && a.active !== '') {
      const v = num(a.active, m.active);
      m.active = (v === 0 || v === 2 ? v : 1) as 0 | 1 | 2;
    }
    for (const t of strList(a.tags)) if (!m.tags.includes(t)) m.tags.push(t);
    m.modified = now();
    return ok(log, 'mailbox_modified', address);
  });
}

function deleteMailbox(state: MockState, items: string[]): Msg[] {
  return items.map((raw) => {
    const address = String(raw).toLowerCase();
    if (!state.mailboxes.delete(address)) return danger(['mailbox', 'delete', 'mailbox', raw], 'access_denied');
    // Aliases pointing only to this mailbox go with it.
    state.aliases = state.aliases.filter((al) => !(al.goto.length === 1 && al.goto[0] === address));
    return ok(['mailbox', 'delete', 'mailbox', raw], 'mailbox_removed', address);
  });
}

// ---------- alias ----------

function aliasGotoString(a: MockAlias): string {
  if (a.goto_null) return 'null@localhost';
  if (a.goto_spam) return 'spam@localhost';
  if (a.goto_ham) return 'ham@localhost';
  return a.goto.join(',');
}

function aliasView(a: MockAlias): Json {
  return {
    id: a.id,
    address: a.address,
    domain: a.domain,
    in_primary_domain: '',
    goto: aliasGotoString(a),
    is_catch_all: a.address.startsWith('@') ? 1 : 0,
    internal: a.internal,
    internal_int: a.internal,
    active: a.active,
    active_int: a.active,
    sogo_visible: a.sogo_visible,
    sogo_visible_int: a.sogo_visible,
    sender_allowed: a.sender_allowed,
    sender_allowed_int: a.sender_allowed,
    public_comment: a.public_comment,
    private_comment: a.private_comment,
    group_id: null,
    group_name: null,
    created: a.created,
    modified: a.modified,
  };
}

function addAlias(state: MockState, b: Json): Msg[] {
  const addresses = splitList(b.address);
  const log = ['mailbox', 'add', 'alias', b];
  if (addresses.length === 0) return [danger(log, 'alias_invalid')];
  const goto_null = flag(b.goto_null, 0);
  const goto_spam = flag(b.goto_spam, 0);
  const goto_ham = flag(b.goto_ham, 0);
  const goto = splitList(b.goto);
  if (goto.length === 0 && !goto_null && !goto_spam && !goto_ham) return [danger(log, 'goto_empty')];
  if (goto.some((g) => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(g))) return [danger(log, 'goto_invalid')];
  const out: Msg[] = [];
  for (const address of addresses) {
    const domain = address.split('@')[1] ?? '';
    const d = state.domains.get(domain);
    if (!/^[^@\s]*@[^@\s]+$/.test(address) || !d) {
      out.push(danger(log, address.includes('@') ? 'domain_not_found' : 'alias_invalid', domain || address));
      continue;
    }
    if (state.mailboxes.has(address) || state.aliases.some((a) => a.address === address)) {
      out.push(danger(log, 'is_alias_or_mailbox', address));
      continue;
    }
    if (state.aliases.filter((a) => a.domain === domain).length >= d.aliases) {
      out.push(danger(log, 'max_alias_exceeded', address));
      continue;
    }
    state.aliases.push({
      id: state.nextAliasId++,
      address,
      domain,
      goto,
      active: flag(b.active, 0),
      sogo_visible: flag(b.sogo_visible, 0),
      internal: flag(b.internal, 0),
      sender_allowed: flag(b.sender_allowed, 0),
      goto_null,
      goto_spam,
      goto_ham,
      public_comment: String(b.public_comment ?? ''),
      private_comment: String(b.private_comment ?? ''),
      created: now(),
      modified: null,
    });
    out.push(ok(log, 'alias_added', address));
  }
  return out;
}

function findAlias(state: MockState, key: unknown): MockAlias | undefined {
  const s = String(key).toLowerCase();
  return /^\d+$/.test(s)
    ? state.aliases.find((a) => a.id === Number(s))
    : state.aliases.find((a) => a.address === s);
}

function editAlias(state: MockState, items: unknown[], a: Json): Msg[] {
  return items.map((key) => {
    const al = findAlias(state, key);
    const log = ['mailbox', 'edit', 'alias', a];
    if (!al) return danger(log, 'access_denied');
    if (a.goto !== undefined) {
      const goto = splitList(a.goto).filter((g) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(g));
      if (goto.length === 0 && !a.goto_null && !a.goto_spam && !a.goto_ham) return danger(log, 'goto_empty');
      al.goto = goto;
    }
    // goto_* flags reset to 0 on edit when not sent.
    al.goto_null = flag(a.goto_null, 0);
    al.goto_spam = flag(a.goto_spam, 0);
    al.goto_ham = flag(a.goto_ham, 0);
    al.active = flag(a.active, al.active);
    al.sogo_visible = flag(a.sogo_visible, al.sogo_visible);
    al.internal = flag(a.internal, al.internal);
    al.sender_allowed = flag(a.sender_allowed, al.sender_allowed);
    if (a.public_comment !== undefined) al.public_comment = String(a.public_comment);
    if (a.private_comment !== undefined) al.private_comment = String(a.private_comment);
    al.modified = now();
    return ok(log, 'alias_modified', al.address);
  });
}

function deleteAlias(state: MockState, items: unknown[]): Msg[] {
  return items.map((key) => {
    const al = findAlias(state, key);
    if (!al) return danger(['mailbox', 'delete', 'alias', key], 'access_denied');
    state.aliases = state.aliases.filter((x) => x !== al);
    return ok(['mailbox', 'delete', 'alias', key], 'alias_removed', al.address);
  });
}

// ---------- dkim ----------

function dkimView(domain: string, selector: string, length: number): Json {
  const hash = createHash('sha256').update(domain).digest('hex').slice(0, 32);
  return {
    pubkey: `MOCK${hash}`,
    length: String(length),
    dkim_txt: `v=DKIM1;k=rsa;t=s;s=email;p=MOCK${hash}`,
    dkim_selector: selector,
    privkey: '',
  };
}

// ---------- helpers ----------

/** `get/.../all/{domains}`: an unknown domain makes Mailcow return everything. */
function domainFilter(state: MockState, list: string | undefined): Set<string> | null {
  if (!list) return null;
  const wanted = splitList(list);
  if (wanted.length === 0 || wanted.some((d) => !state.domains.has(d))) return null;
  return new Set(wanted);
}

const orEmpty = (rows: unknown[]) => (rows.length ? rows : {});
const logRows = (rows: unknown[], count: string | undefined) => {
  if (!count) return orEmpty(rows.slice(0, 1000));
  const range = /^(\d+)(?:-(\d+))?$/.exec(count);
  if (!range) return null;
  const from = range[2] ? Number(range[1]) : 1;
  const to = range[2] ? Number(range[2]) : Number(range[1]);
  return orEmpty(rows.slice(Math.max(from - 1, 0), to));
};

export function createMockMailcow(opts: MockMailcowOptions): { app: express.Express; state: MockState } {
  const state = new MockState();
  if (opts.seed) seedState(state);
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));

  const keyRole = (req: Request): 'rw' | 'ro' | null => {
    const key = req.header('x-api-key');
    if (!key) return null;
    if (equalKeys(key, opts.apiKey)) return 'rw';
    if (opts.readOnlyKey && equalKeys(key, opts.readOnlyKey)) return 'ro';
    return null;
  };

  // Test hooks (404 unless allowReset). Require the read-write key.
  app.post('/__mock/reset', (req, res) => {
    if (!opts.allowReset || keyRole(req) !== 'rw') return void res.status(404).json({ type: 'error', msg: 'not found' });
    state.clear();
    if (opts.seed) seedState(state);
    res.json({ type: 'success', msg: 'reset' });
  });
  app.post('/__mock/fail-next', (req, res) => {
    if (!opts.allowReset || keyRole(req) !== 'rw') return void res.status(404).json({ type: 'error', msg: 'not found' });
    const mode = isObj(req.body) ? req.body.mode : undefined;
    if (mode !== 'timeout' && mode !== 'http500' && mode !== 'danger') {
      return void res.status(400).json({ type: 'error', msg: 'mode must be timeout|http500|danger' });
    }
    state.failNext = mode as FailMode;
    res.json({ type: 'success', msg: 'armed' });
  });

  const api = express.Router();

  api.use((req, res, next) => {
    const role = keyRole(req);
    if (!role) return void res.status(401).json({ type: 'error', msg: 'authentication failed' });
    if (role === 'ro' && req.method !== 'GET') {
      return void res.status(403).json({ type: 'error', msg: 'API read/write access denied' });
    }
    const mode = state.failNext;
    if (mode) {
      state.failNext = null;
      if (mode === 'timeout') {
        const t = setTimeout(() => res.destroyed || res.end(), 30_000);
        res.on('close', () => clearTimeout(t));
        return;
      }
      if (mode === 'http500') return void res.status(500).json({ type: 'error', msg: 'mock internal error' });
      return void res.json([danger(['mock'], 'mock_failure')]);
    }
    next();
  });

  const sendRead = (res: Response, body: unknown) => res.json(body ?? {});

  api.get(/^\/get\/(.+)$/, (req, res) => {
    const parts = (req.params[0] ?? '').split('/').map((p) => decodeURIComponent(p));
    const [kind, a1, a2] = parts;
    const notFound = () => res.status(404).json({ type: 'error', msg: 'route not found' });
    switch (kind) {
      case 'domain': {
        if (!a1 || parts.length > 2) return notFound();
        if (a1 === 'all') return sendRead(res, orEmpty([...state.domains.values()].map((d) => domainView(state, d))));
        const d = state.domains.get(a1.toLowerCase());
        return sendRead(res, d ? domainView(state, d) : {});
      }
      case 'mailbox': {
        if (!a1 || parts.length > 3) return notFound();
        if (a1 === 'all') {
          const f = domainFilter(state, a2);
          const rows = [...state.mailboxes.values()].filter((m) => !f || f.has(m.domain));
          return sendRead(res, orEmpty(rows.map((m) => mailboxView(state, m))));
        }
        if (parts.length > 2) return notFound();
        const m = state.mailboxes.get(a1.toLowerCase());
        return sendRead(res, m ? mailboxView(state, m) : {});
      }
      case 'alias': {
        if (!a1 || parts.length > 3) return notFound();
        if (a1 === 'all') {
          const f = domainFilter(state, a2);
          const rows = state.aliases.filter((al) => !f || f.has(al.domain));
          return sendRead(res, orEmpty(rows.map(aliasView)));
        }
        if (parts.length > 2) return notFound();
        const al = findAlias(state, a1);
        return sendRead(res, al ? aliasView(al) : {});
      }
      case 'dkim': {
        if (!a1 || parts.length > 2) return notFound();
        const k = state.dkim.get(a1.toLowerCase());
        return sendRead(res, k ? dkimView(a1.toLowerCase(), k.selector, k.length) : {});
      }
      case 'status': {
        if (parts.length !== 2) return notFound();
        if (a1 === 'containers') return sendRead(res, fx.containers);
        if (a1 === 'vmail') return sendRead(res, fx.vmail);
        if (a1 === 'version') return sendRead(res, { version: fx.VERSION });
        if (a1 === 'host') return sendRead(res, fx.host);
        return notFound();
      }
      case 'logs': {
        if (!a1 || parts.length > 3) return notFound();
        if (a1 === 'rspamd-stats') return parts.length === 2 ? sendRead(res, fx.rspamdStats) : notFound();
        const rows = LOG_TYPES.includes(a1) ? fx.logsByType[a1] : undefined;
        if (!rows) return notFound();
        const out = logRows(rows, a2);
        return out === null ? notFound() : sendRead(res, out);
      }
      case 'mailq':
        return a1 === 'all' && parts.length === 2 ? sendRead(res, orEmpty(fx.mailq)) : notFound();
      case 'fail2ban':
        return parts.length === 1 ? sendRead(res, fx.fail2ban) : notFound();
      default:
        return notFound();
    }
  });

  api.post(/^\/(add|edit|delete)\/(domain|mailbox|alias|dkim)$/, (req, res) => {
    const [action, kind] = [req.params[0], req.params[1]];
    const body: unknown = req.body;
    const bad = (verb: string) => res.json({ type: 'error', msg: `Cannot ${verb} item` });
    if (action === 'add') {
      if (!isObj(body)) return bad('add');
      if (kind === 'domain') return res.json(addDomain(state, body));
      if (kind === 'mailbox') return res.json(addMailbox(state, body));
      if (kind === 'alias') return res.json(addAlias(state, body));
      const domains = splitList(body.domains);
      if (domains.length === 0) return bad('add');
      const length = num(body.key_size, 2048);
      return res.json(
        domains.map((d) =>
          !state.domains.has(d)
            ? danger(['mailbox', 'add', 'dkim', d], 'domain_not_found', d)
            : ensureDkim(state, d, String(body.dkim_selector || 'dkim'), length)
              ? ok(['mailbox', 'add', 'dkim', d], 'dkim_added', d)
              : danger(['mailbox', 'add', 'dkim', d], 'dkim_exists', d),
        ),
      );
    }
    if (action === 'edit') {
      if (kind === 'dkim' || !isObj(body) || !Array.isArray(body.items) || !isObj(body.attr)) return bad('edit');
      if (kind === 'domain') return res.json(editDomain(state, body.items.map(String), body.attr));
      if (kind === 'mailbox') return res.json(editMailbox(state, body.items.map(String), body.attr));
      return res.json(editAlias(state, body.items, body.attr));
    }
    if (!Array.isArray(body)) return bad('delete');
    if (kind === 'domain') return res.json(deleteDomain(state, body.map(String)));
    if (kind === 'mailbox') return res.json(deleteMailbox(state, body.map(String)));
    if (kind === 'alias') return res.json(deleteAlias(state, body));
    return res.json(
      body.map(String).map((d) =>
        state.dkim.delete(d.toLowerCase())
          ? ok(['mailbox', 'delete', 'dkim', d], 'dkim_removed', d)
          : danger(['mailbox', 'delete', 'dkim', d], 'dkim_not_found', d),
      ),
    );
  });

  api.use((_req, res) => res.status(404).json({ type: 'error', msg: 'route not found' }));
  app.use('/api/v1', api);
  app.use((_req, res) => res.status(404).json({ type: 'error', msg: 'route not found' }));

  const onError: ErrorRequestHandler = (err: { status?: number }, _req, res, _next) => {
    const status = err.status === 400 || err.status === 413 ? err.status : 400;
    res.status(status).json({ type: 'error', msg: 'invalid request' });
  };
  app.use(onError);

  return { app, state };
}
