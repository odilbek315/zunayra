import { describe, expect, it } from 'vitest';
import { fakeMailcow } from '../helpers/fake-mailcow.js';
import { computeTrafficStats, countFailedDeliveries, fetchLogWindow, LOG_CAP, type RspamdHistoryEntry } from '../../src/modules/statistics/statistics.service.js';

const now = new Date('2026-12-18T10:30:00Z');
const at = (iso: string) => Date.parse(iso) / 1000;
const e = (o: Partial<RspamdHistoryEntry>): RspamdHistoryEntry => ({
  unix_time: at('2026-12-18T09:15:00Z'),
  action: 'no action',
  user: 'unknown',
  sender_smtp: 'x@ext.example',
  rcpt_smtp: ['a@mine.uz'],
  ...o,
});

describe('computeTrafficStats', () => {
  it('covers the full 24 h: 25 buckets, oldest is the partial hour', () => {
    const r = computeTrafficStats([], ['mine.uz'], now);
    expect(r.series).toHaveLength(25);
    expect(r.series[24]!.hour).toBe('2026-12-18T10:00:00.000Z');
    expect(r.series[0]!.hour).toBe('2026-12-17T10:00:00.000Z');
  });
  it('counts sent (authenticated user), received, spam, rejected into the right hour', () => {
    const r = computeTrafficStats(
      [
        e({}),
        e({ user: 'a@mine.uz', sender_smtp: 'a@mine.uz', rcpt_smtp: ['y@ext.example'] }),
        e({ action: 'add header' }),
        e({ action: 'rewrite subject' }),
        e({ action: 'reject' }),
      ],
      ['mine.uz'],
      now,
    );
    expect(r.totals).toEqual({ sent: 1, received: 4, spam: 2, rejected: 1 });
    expect(r.series[23]!).toMatchObject({ hour: '2026-12-18T09:00:00.000Z', sent: 1, received: 4, spam: 2, rejected: 1 });
  });
  it('falls back to sender_smtp only without user and not for reject', () => {
    const out = { sender_smtp: 'a@mine.uz', rcpt_smtp: ['y@ext.example'] };
    expect(computeTrafficStats([e({ ...out, user: '' })], ['mine.uz'], now).totals.sent).toBe(1);
    expect(computeTrafficStats([e({ ...out, user: '', action: 'reject' })], ['mine.uz'], now).totals).toEqual({ sent: 0, received: 0, spam: 0, rejected: 0 });
    // authenticated as someone out of scope: spoofed envelope sender does not count
    expect(computeTrafficStats([e({ ...out, user: 'z@other.uz' })], ['mine.uz'], now).totals.sent).toBe(0);
  });
  it('counts entries from now-24h onward, ignores older or future', () => {
    const r = computeTrafficStats(
      [e({ unix_time: at('2026-12-17T10:29:00Z') }), e({ unix_time: at('2026-12-18T11:30:00Z') }), e({ unix_time: at('2026-12-17T10:31:00Z') })],
      ['mine.uz'],
      now,
    );
    expect(r.totals.received).toBe(1);
    expect(r.series[0]!.received).toBe(1);
  });
  it('does not count another tenant domain, even for spam/reject', () => {
    const r = computeTrafficStats(
      [e({ rcpt_smtp: ['b@other.uz'], action: 'reject' }), e({ user: 'b@other.uz', sender_smtp: 'b@other.uz', rcpt_smtp: ['z@ext.example'], action: 'add header' })],
      ['mine.uz'],
      now,
    );
    expect(r.totals).toEqual({ sent: 0, received: 0, spam: 0, rejected: 0 });
  });
  it('is case-insensitive on domains', () => {
    expect(computeTrafficStats([e({ rcpt_smtp: ['A@MINE.UZ'] })], ['Mine.uz'], now).totals.received).toBe(1);
  });
});

describe('fetchLogWindow', () => {
  const rows = (n: number, t0: number) => Array.from({ length: n }, (_, i) => ({ unix_time: t0 - i }));
  const t = (e: { unix_time: number }) => e.unix_time;
  it('stops once the oldest entry predates the window', async () => {
    const mc = fakeMailcow({ logs: { 'rspamd-history': rows(5000, 10_000) } });
    let calls = 0;
    const orig = mc.getLogsRange.bind(mc);
    mc.getLogsRange = (...a) => (calls++, orig(...a));
    // window start 8500 -> page 2 (entries 1001-2000, oldest 8001) is the first with oldest < 8500
    const r = await fetchLogWindow(mc, 'rspamd-history', 8500, t);
    expect(r.complete).toBe(true);
    expect(r.entries).toHaveLength(2000);
    expect(calls).toBe(2);
  });
  it('is complete when the log is exhausted', async () => {
    const mc = fakeMailcow({ logs: { 'rspamd-history': rows(1500, 10_000) } });
    const r = await fetchLogWindow(mc, 'rspamd-history', 0, t);
    expect(r).toMatchObject({ complete: true });
    expect(r.entries).toHaveLength(1500);
  });
  it('hits the cap -> complete:false', async () => {
    const mc = fakeMailcow({ logs: { 'rspamd-history': rows(LOG_CAP + 5000, 100_000) } });
    const r = await fetchLogWindow(mc, 'rspamd-history', 0, t);
    expect(r.complete).toBe(false);
    expect(r.entries).toHaveLength(LOG_CAP);
  });
});

describe('countFailedDeliveries', () => {
  const lines = [
    { time: '100', message: 'AB: to=<a@mine.uz>, relay=x, status=bounced (550)' },
    { time: '100', message: 'AB: to=<a@mine.uz>, status=deferred (timeout)' },
    { time: '100', message: 'AB: to=<a@mine.uz>, status=sent (ok)' },
    { time: '100', message: 'AB: to=<a@other.uz>, status=bounced' },
    { time: '100', message: 'AB: to=<a@mine.uz.evil.com>, status=bounced' },
    { time: '10', message: 'AB: to=<a@mine.uz>, status=bounced (too old)' },
  ];
  it('counts only scoped bounced/deferred', () => {
    expect(countFailedDeliveries(lines, ['mine.uz'])).toBe(3);
    expect(countFailedDeliveries(lines, [])).toBe(0);
  });
  it('applies the time window', () => {
    expect(countFailedDeliveries(lines, ['mine.uz'], 0)).toBe(3);
    expect(countFailedDeliveries(lines, ['mine.uz'], 50)).toBe(2);
  });
});
