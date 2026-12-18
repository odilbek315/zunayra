import { pino } from 'pino';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MailcowClient } from '../../src/mailcow/client.js';
import { MailcowService } from '../../src/mailcow/service.js';
import { startMock, type StartedMock } from '../helpers/mock-mailcow.js';

let mock: StartedMock;
let lines: string[];
let svc: MailcowService;

beforeAll(async () => {
  mock = await startMock({ seed: true });
});
afterAll(async () => {
  await mock.close();
});
beforeEach(() => {
  mock.state.clear();
  lines = [];
  const logger = pino({ level: 'debug' }, { write: (s: string) => void lines.push(s) });
  svc = new MailcowService(
    new MailcowClient({ baseUrl: mock.url, apiKey: mock.apiKey, timeoutMs: 2000, retries: 0, retryBaseMs: 5, logger }),
  );
});

describe('MailcowService', () => {
  it('converts MiB to bytes: totalQuotaMiB 10240 -> maxQuotaBytes 10737418240', async () => {
    await svc.addDomain({ name: 'x.uz', description: 'X', totalQuotaMiB: 10240, defaultMailboxQuotaMiB: 1024, maxMailboxQuotaMiB: 5120 });
    const d = await svc.getDomain('x.uz');
    expect(d).toMatchObject({
      name: 'x.uz',
      description: 'X',
      active: true,
      maxQuotaBytes: 10737418240,
      defaultMailboxQuotaBytes: 1024 * 1048576,
      maxMailboxQuotaBytes: 5120 * 1048576,
    });
    expect(d?.createdAt).toBeInstanceOf(Date);
    expect((await svc.listDomains()).map((x) => x.name)).toEqual(['x.uz']);
  });

  it('getDomain returns null for an unknown domain; edit and delete work', async () => {
    expect(await svc.getDomain('nope.uz')).toBeNull();
    await svc.addDomain({ name: 'e.uz' });
    await svc.editDomain('e.uz', { description: 'changed', active: false, maxMailboxes: 3 });
    expect(await svc.getDomain('e.uz')).toMatchObject({ description: 'changed', active: false, maxMailboxes: 3 });
    await svc.deleteDomain('e.uz');
    expect(await svc.getDomain('e.uz')).toBeNull();
  });

  it('listMailboxes of an unknown domain is [] even though others have mailboxes', async () => {
    await svc.addDomain({ name: 'a.uz' });
    await svc.addMailbox({ localPart: 'u1', domain: 'a.uz', name: 'U1', password: 'Passw0rd!x', quotaMiB: 100, active: 1 });
    expect(await svc.listMailboxes('unknown.uz')).toEqual([]);
    const boxes = await svc.listMailboxes('a.uz');
    expect(boxes).toHaveLength(1);
    expect(boxes[0]).toMatchObject({
      address: 'u1@a.uz',
      localPart: 'u1',
      domain: 'a.uz',
      name: 'U1',
      quotaBytes: 100 * 1048576,
      active: 1,
      lastLogin: { imap: null, smtp: null, sogo: null },
    });
  });

  it('mailbox edit/get/delete', async () => {
    await svc.addDomain({ name: 'a.uz' });
    await svc.addMailbox({ localPart: 'u1', domain: 'a.uz', name: 'U1', password: 'Passw0rd!x', quotaMiB: 100, active: 1 });
    await svc.editMailbox('u1@a.uz', { name: 'Renamed', quotaMiB: 200, active: 2, password: 'An0therPass!x' });
    expect(await svc.getMailbox('u1@a.uz')).toMatchObject({ name: 'Renamed', quotaBytes: 200 * 1048576, active: 2 });
    await svc.deleteMailbox('u1@a.uz');
    expect(await svc.getMailbox('u1@a.uz')).toBeNull();
  });

  it('addAlias sends goto joined and explicit active; reads back the created alias', async () => {
    await svc.addDomain({ name: 'x.uz' });
    const a = await svc.addAlias({ address: 'team@x.uz', goto: ['a@x.uz', 'b@x.uz'], active: true });
    expect(a).toMatchObject({ address: 'team@x.uz', domain: 'x.uz', goto: ['a@x.uz', 'b@x.uz'], active: true, groupId: null });
    expect(typeof a.id).toBe('number');
    await svc.editAlias(a.id, { goto: ['c@x.uz'], active: false });
    expect(await svc.getAlias(a.id)).toMatchObject({ goto: ['c@x.uz'], active: false });
    expect((await svc.listAliases('x.uz')).map((x) => x.address)).toEqual(['team@x.uz']);
    expect(await svc.listAliases('unknown.uz')).toEqual([]);
    await svc.deleteAlias(a.id);
    expect(await svc.getAlias('team@x.uz')).toBeNull();
  });

  it('getDkim returns selector and txt, null when absent', async () => {
    await svc.addDomain({ name: 'x.uz' });
    const k = await svc.getDkim('x.uz');
    expect(k?.selector).toBe('dkim');
    expect(k?.txt).toMatch(/^v=DKIM1/);
    expect(await svc.getDkim('nope.uz')).toBeNull();
  });

  it('status and monitoring reads', async () => {
    mock.state.clear();
    expect(await svc.getVersion()).toBe('2026-12a');
    const cs = await svc.getContainers();
    expect(cs.length).toBeGreaterThan(0);
    expect(cs[0]).toMatchObject({ name: expect.any(String), state: 'running' });
    expect(cs[0]?.startedAt).toBeInstanceOf(Date);
    expect(await svc.getVmail()).toMatchObject({ used: '12G', total: '100G' });
    expect(await svc.getHost()).toHaveProperty('cpu');
    expect((await svc.getLogs('postfix', 10)).length).toBeGreaterThan(0);
    expect(await svc.getRspamdStats()).toHaveProperty('scanned');
    expect(Array.isArray(await svc.getMailQueue())).toBe(true);
    expect(await svc.getFail2ban()).toHaveProperty('ban_time');
  });

  it('never logs a mailbox password', async () => {
    const pw = 'Sup3rSecretPw!zzz';
    await svc.addDomain({ name: 'a.uz' });
    await svc.addMailbox({ localPart: 'u1', domain: 'a.uz', name: 'U1', password: pw, quotaMiB: 100, active: 1 });
    await svc.editMailbox('u1@a.uz', { password: pw + '2' });
    // a rejected add must not leak it either
    await svc.addMailbox({ localPart: 'u1', domain: 'a.uz', name: 'U1', password: pw, quotaMiB: 100, active: 1 }).catch(() => {});
    expect(lines.length).toBeGreaterThan(0);
    const all = lines.join('\n');
    expect(all).not.toContain('Sup3rSecretPw');
    expect(all).not.toContain(mock.apiKey);
  });
});
