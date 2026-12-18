import { pino } from 'pino';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MailcowClient } from '../../src/mailcow/client.js';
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

describe('syncAllDomains', () => {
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
