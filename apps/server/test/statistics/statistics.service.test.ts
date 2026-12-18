import { describe, expect, it } from 'vitest';
import { computeTrafficStats, countFailedDeliveries, type RspamdHistoryEntry } from '../../src/modules/statistics/statistics.service.js';

const now = new Date('2026-12-18T10:30:00Z');
const at = (iso: string) => Date.parse(iso) / 1000;
const e = (o: Partial<RspamdHistoryEntry>): RspamdHistoryEntry => ({
  unix_time: at('2026-12-18T09:15:00Z'),
  action: 'no action',
  sender_smtp: 'x@ext.example',
  rcpt_smtp: ['a@mine.uz'],
  ...o,
});

describe('computeTrafficStats', () => {
  it('has 24 hourly buckets ending at the current hour', () => {
    const r = computeTrafficStats([], ['mine.uz'], now);
    expect(r.series).toHaveLength(24);
    expect(r.series[23]!.hour).toBe('2026-12-18T10:00:00.000Z');
    expect(r.series[0]!.hour).toBe('2026-12-17T11:00:00.000Z');
  });
  it('counts sent, received, spam, rejected into the right hour', () => {
    const r = computeTrafficStats(
      [
        e({}),
        e({ sender_smtp: 'a@mine.uz', rcpt_smtp: ['y@ext.example'] }),
        e({ action: 'add header' }),
        e({ action: 'rewrite subject' }),
        e({ action: 'reject' }),
      ],
      ['mine.uz'],
      now,
    );
    expect(r.totals).toEqual({ sent: 1, received: 4, spam: 2, rejected: 1 });
    expect(r.series[22]!).toMatchObject({ hour: '2026-12-18T09:00:00.000Z', sent: 1, received: 4, spam: 2, rejected: 1 });
  });
  it('ignores entries outside 24 h or in the future', () => {
    const r = computeTrafficStats(
      [e({ unix_time: at('2026-12-17T10:59:00Z') }), e({ unix_time: at('2026-12-18T11:30:00Z') }), e({ unix_time: at('2026-12-17T11:05:00Z') })],
      ['mine.uz'],
      now,
    );
    expect(r.totals.received).toBe(1);
  });
  it('does not count another tenant domain, even for spam/reject', () => {
    const r = computeTrafficStats(
      [e({ rcpt_smtp: ['b@other.uz'], action: 'reject' }), e({ sender_smtp: 'b@other.uz', rcpt_smtp: ['z@ext.example'], action: 'add header' })],
      ['mine.uz'],
      now,
    );
    expect(r.totals).toEqual({ sent: 0, received: 0, spam: 0, rejected: 0 });
  });
  it('is case-insensitive on domains', () => {
    expect(computeTrafficStats([e({ rcpt_smtp: ['A@MINE.UZ'] })], ['Mine.uz'], now).totals.received).toBe(1);
  });
});

describe('countFailedDeliveries', () => {
  const lines = [
    { message: 'AB: to=<a@mine.uz>, relay=x, status=bounced (550)' },
    { message: 'AB: to=<a@mine.uz>, status=deferred (timeout)' },
    { message: 'AB: to=<a@mine.uz>, status=sent (ok)' },
    { message: 'AB: to=<a@other.uz>, status=bounced' },
    { message: 'AB: to=<a@mine.uz.evil.com>, status=bounced' },
  ];
  it('counts only scoped bounced/deferred', () => {
    expect(countFailedDeliveries(lines, ['mine.uz'])).toBe(2);
    expect(countFailedDeliveries(lines, [])).toBe(0);
  });
});
