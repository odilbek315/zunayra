import { pino } from 'pino';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MailcowClient } from '../../src/mailcow/client.js';
import { MailcowError } from '../../src/mailcow/errors.js';
import { MailcowService } from '../../src/mailcow/service.js';
import { syncAllDomains, syncDomain, type SyncReport } from '../../src/modules/sync/sync.service.js';
import { resetDb, testPrisma } from '../helpers/db.js';
import { startMock, type StartedMock } from '../helpers/mock-mailcow.js';

let mock: StartedMock;
let mailcow: MailcowService;
let orgId: string;

beforeAll(async () => {
  mock = await startMock();
  mailcow = new MailcowService(
    new MailcowClient({ baseUrl: mock.url, apiKey: mock.apiKey, timeoutMs: 1000, retries: 0, retryBaseMs: 1, logger: pino({ level: 'silent' }) }),
  );
});
afterAll(async () => {
  await mock.close();
});
beforeEach(async () => {
  mock.state.clear();
  await resetDb(testPrisma);
  orgId = (await testPrisma.organization.create({ data: { name: 'Org', slug: 'org' } })).id;
});

const deps = () => ({ prisma: testPrisma, mailcow });
const zero: SyncReport = {
  domains: { updated: 0, orphaned: 0 },
  mailboxes: { created: 0, updated: 0, orphaned: 0 },
  aliases: { created: 0, updated: 0, orphaned: 0 },
  errors: [],
};

async function domain(name: string, mailcowToo = true) {
  if (mailcowToo) {
    await mailcow.addDomain({ name, totalQuotaMiB: 10240, defaultMailboxQuotaMiB: 1024, maxMailboxQuotaMiB: 5120, maxMailboxes: 50, maxAliases: 400 });
  }
  return testPrisma.domain.create({
    data: {
      name,
      organizationId: orgId,
      maxMailboxes: 50,
      maxAliases: 400,
      totalQuotaMiB: 10240,
      defaultMailboxQuotaMiB: 1024,
      maxMailboxQuotaMiB: 5120,
      syncStatus: 'SYNCED',
    },
  });
}

describe('syncDomain', () => {
  it('imports Mailcow mailboxes/aliases, orphans deleted ones, and is idempotent', async () => {
    const d = await domain('s.uz');
    await mailcow.addMailbox({ localPart: 'Ann', domain: 's.uz', name: 'Ann A', password: 'Passw0rd!xyz', quotaMiB: 300, active: 2 });
    await mailcow.addMailbox({ localPart: 'bob', domain: 's.uz', name: 'Bob', password: 'Passw0rd!xyz', quotaMiB: 100, active: 0 });
    const alias = await mailcow.addAlias({ address: 'info@s.uz', goto: ['ann@s.uz', 'bob@s.uz'], active: true });

    const first = await syncDomain(deps(), d.id);
    expect(first).toEqual({ ...zero, mailboxes: { created: 2, updated: 0, orphaned: 0 }, aliases: { created: 1, updated: 0, orphaned: 0 } });

    const ann = await testPrisma.mailbox.findUniqueOrThrow({ where: { address: 'ann@s.uz' } });
    expect(ann).toMatchObject({ localPart: 'ann', displayName: 'Ann A', quotaMiB: 300, status: 'LOGIN_DISABLED', syncStatus: 'SYNCED', domainId: d.id });
    expect(ann.lastSyncedAt).toBeInstanceOf(Date);
    expect((await testPrisma.mailbox.findUniqueOrThrow({ where: { address: 'bob@s.uz' } })).status).toBe('DISABLED');
    const a = await testPrisma.mailAlias.findUniqueOrThrow({ where: { address: 'info@s.uz' } });
    expect(a).toMatchObject({ mailcowId: alias.id, goto: ['ann@s.uz', 'bob@s.uz'], isActive: true, syncStatus: 'SYNCED' });

    expect(await syncDomain(deps(), d.id)).toEqual(zero);

    await mailcow.deleteMailbox('bob@s.uz');
    await mailcow.deleteAlias(alias.id);
    await mailcow.editMailbox('ann@s.uz', { name: 'Ann B' });
    const third = await syncDomain(deps(), d.id);
    expect(third).toEqual({ ...zero, mailboxes: { created: 0, updated: 1, orphaned: 1 }, aliases: { created: 0, updated: 0, orphaned: 1 } });
    expect((await testPrisma.mailbox.findUniqueOrThrow({ where: { address: 'bob@s.uz' } })).syncStatus).toBe('ORPHANED');
    expect((await testPrisma.mailAlias.findUniqueOrThrow({ where: { address: 'info@s.uz' } })).syncStatus).toBe('ORPHANED');
    expect((await testPrisma.mailbox.findUniqueOrThrow({ where: { address: 'ann@s.uz' } })).displayName).toBe('Ann B');
    // orphaned rows are never deleted nor pushed back to Mailcow
    expect(await testPrisma.mailbox.count()).toBe(2);
    expect(mock.state.mailboxes.has('bob@s.uz')).toBe(false);

    expect(await syncDomain(deps(), d.id)).toEqual(zero);
  });

  it('Mailcow wins on domain fields; domain missing in Mailcow -> ORPHANED', async () => {
    const d = await domain('w.uz');
    await testPrisma.domain.update({ where: { id: d.id }, data: { isActive: false, maxMailboxes: 3, syncStatus: 'FAILED', lastSyncError: 'x' } });
    await mailcow.editDomain('w.uz', { maxAliases: 12 });
    expect(await syncDomain(deps(), d.id)).toEqual({ ...zero, domains: { updated: 1, orphaned: 0 } });
    expect(await testPrisma.domain.findUniqueOrThrow({ where: { id: d.id } })).toMatchObject({
      isActive: true,
      maxMailboxes: 50,
      maxAliases: 12,
      totalQuotaMiB: 10240,
      syncStatus: 'SYNCED',
      lastSyncError: null,
    });

    const lonely = await domain('lonely.uz', false);
    expect(await syncDomain(deps(), lonely.id)).toEqual({ ...zero, domains: { updated: 0, orphaned: 1 } });
    expect((await testPrisma.domain.findUniqueOrThrow({ where: { id: lonely.id } })).syncStatus).toBe('ORPHANED');
    expect(await syncDomain(deps(), lonely.id)).toEqual(zero);
  });

  it('syncs inactive aliases and aliases that belong to a group (groupId set)', async () => {
    const d = await domain('g.uz');
    await mailcow.addAlias({ address: 'team@g.uz', goto: ['x@other.uz'], active: false });
    // The mock never sets group_id: wrap the service to report one.
    const grouped = Object.create(mailcow) as MailcowService;
    grouped.listAliases = async (name: string) => [
      ...(await mailcow.listAliases(name)),
      { id: 999, address: 'grp@g.uz', domain: 'g.uz', goto: ['y@other.uz'], active: true, groupId: 7, createdAt: null },
    ];
    const r = await syncDomain({ prisma: testPrisma, mailcow: grouped }, d.id);
    expect(r.aliases.created).toBe(2);
    expect((await testPrisma.mailAlias.findUniqueOrThrow({ where: { address: 'team@g.uz' } })).isActive).toBe(false);
    expect((await testPrisma.mailAlias.findUniqueOrThrow({ where: { address: 'grp@g.uz' } })).mailcowId).toBe(999);
  });
});

describe('syncDomain: alias identity and partial failures', () => {
  it('an alias whose address changed under the same Mailcow id is updated in place, repeatedly', async () => {
    const d = await domain('r.uz');
    const al = await mailcow.addAlias({ address: 'old@r.uz', goto: ['x@other.uz'], active: true });
    await syncDomain(deps(), d.id);
    const row = await testPrisma.mailAlias.findUniqueOrThrow({ where: { address: 'old@r.uz' } });

    // Mailcow edit/alias can change the address and keeps the id.
    mock.state.aliases.find((a) => a.id === al.id)!.address = 'new@r.uz';
    expect(await syncDomain(deps(), d.id)).toEqual({ ...zero, aliases: { created: 0, updated: 1, orphaned: 0 } });
    expect(await testPrisma.mailAlias.findMany()).toEqual([
      expect.objectContaining({ id: row.id, address: 'new@r.uz', mailcowId: al.id, syncStatus: 'SYNCED' }),
    ]);
    expect(await syncDomain(deps(), d.id)).toEqual(zero);
    expect((await testPrisma.domain.findUniqueOrThrow({ where: { id: d.id } })).syncStatus).toBe('SYNCED');
  });

  it('when another row already owns the new address, the stale id holder is orphaned and its id freed', async () => {
    const d = await domain('c.uz');
    const al = await mailcow.addAlias({ address: 'a1@c.uz', goto: ['x@other.uz'], active: true });
    await syncDomain(deps(), d.id);
    // A local row for a2 exists (e.g. created earlier, then removed from Mailcow).
    const a2 = await testPrisma.mailAlias.create({ data: { address: 'a2@c.uz', domainId: d.id, goto: ['y@other.uz'], syncStatus: 'ORPHANED' } });
    mock.state.aliases.find((a) => a.id === al.id)!.address = 'a2@c.uz';

    const r = await syncDomain(deps(), d.id);
    expect(r.errors).toEqual([]);
    expect(r.aliases).toEqual({ created: 0, updated: 1, orphaned: 1 });
    expect(await testPrisma.mailAlias.findUniqueOrThrow({ where: { id: a2.id } })).toMatchObject({ mailcowId: al.id, syncStatus: 'SYNCED' });
    expect(await testPrisma.mailAlias.findUniqueOrThrow({ where: { address: 'a1@c.uz' } })).toMatchObject({ mailcowId: null, syncStatus: 'ORPHANED' });
    expect(await syncDomain(deps(), d.id)).toEqual(zero);
  });

  it('a failure after the domain read (listAliases) marks the domain FAILED and rethrows', async () => {
    const d = await domain('f.uz');
    const broken = Object.create(mailcow) as MailcowService;
    broken.listAliases = async () => {
      throw new MailcowError('TIMEOUT');
    };
    await expect(syncDomain({ prisma: testPrisma, mailcow: broken }, d.id)).rejects.toMatchObject({ code: 'MAILCOW_UNAVAILABLE' });
    expect(await testPrisma.domain.findUniqueOrThrow({ where: { id: d.id } })).toMatchObject({
      syncStatus: 'FAILED',
      lastSyncError: 'Mail server is temporarily unavailable',
    });
  });

  it('usage-only mailbox changes are written but not counted as updates', async () => {
    const d = await domain('u.uz');
    await mailcow.addMailbox({ localPart: 'm', domain: 'u.uz', name: 'M', password: 'Passw0rd!xyz', quotaMiB: 10, active: 1 });
    await syncDomain(deps(), d.id);
    const busy = Object.create(mailcow) as MailcowService;
    busy.listMailboxes = async (name: string) =>
      (await mailcow.listMailboxes(name)).map((m) => ({ ...m, usedBytes: 12345, messages: 7 }));
    expect(await syncDomain({ prisma: testPrisma, mailcow: busy }, d.id)).toEqual(zero);
    expect(await testPrisma.mailbox.findUniqueOrThrow({ where: { address: 'm@u.uz' } })).toMatchObject({ usedBytes: 12345n, messageCount: 7 });
  });
});

describe('syncAllDomains', () => {
  it('a domain whose listAliases throws is FAILED with an errors entry; the others still sync', async () => {
    const bad = await domain('bad.uz');
    const good = await domain('good.uz');
    await testPrisma.domain.update({ where: { id: good.id }, data: { syncStatus: 'PENDING' } });
    const broken = Object.create(mailcow) as MailcowService;
    broken.listAliases = async (name: string) => {
      if (name === 'bad.uz') throw new Error('boom with internals');
      return mailcow.listAliases(name);
    };
    const r = await syncAllDomains({ prisma: testPrisma, mailcow: broken });
    expect(r.errors).toEqual(['bad.uz: sync failed']);
    expect(r.domains.updated).toBe(1);
    expect(await testPrisma.domain.findUniqueOrThrow({ where: { id: bad.id } })).toMatchObject({ syncStatus: 'FAILED', lastSyncError: 'sync failed' });
    expect((await testPrisma.domain.findUniqueOrThrow({ where: { id: good.id } })).syncStatus).toBe('SYNCED');
  });

  it('syncs every local domain and reports unassigned Mailcow domains without importing them', async () => {
    await domain('one.uz');
    await domain('two.uz');
    await mailcow.addDomain({ name: 'stray.uz' });
    await mailcow.addMailbox({ localPart: 'x', domain: 'two.uz', name: 'X', password: 'Passw0rd!xyz', quotaMiB: 10, active: 1 });
    const r = await syncAllDomains(deps());
    expect(r).toEqual({ ...zero, mailboxes: { created: 1, updated: 0, orphaned: 0 }, errors: ['unassigned domain stray.uz'] });
    expect(await testPrisma.domain.count({ where: { name: 'stray.uz' } })).toBe(0);
    expect((await syncAllDomains(deps())).mailboxes).toEqual({ created: 0, updated: 0, orphaned: 0 });
  });
});
