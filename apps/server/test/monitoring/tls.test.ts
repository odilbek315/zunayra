import { describe, expect, it } from 'vitest';
import { checkTls } from '../../src/modules/monitoring/tls.js';

const now = new Date('2026-12-18T00:00:00Z');
const day = 86_400_000;
const probeAt = (ms: number) => async () => ({ validTo: new Date(now.getTime() + ms).toISOString(), issuer: 'LE' });

describe('checkTls', () => {
  it('ok when far from expiry', async () => {
    const r = await checkTls('h', 443, { probe: probeAt(60 * day), now });
    expect(r).toMatchObject({ status: 'ok', daysRemaining: 60, issuer: 'LE' });
  });
  it('expiring in 5 days', async () => {
    const r = await checkTls('h', 443, { probe: probeAt(5 * day + 1000), now });
    expect(r).toMatchObject({ status: 'expiring', daysRemaining: 5 });
  });
  it('14 days is still ok, 13 expiring', async () => {
    expect((await checkTls('h', 443, { probe: probeAt(14 * day), now })).status).toBe('ok');
    expect((await checkTls('h', 443, { probe: probeAt(13 * day + 1000), now })).status).toBe('expiring');
  });
  it('expired', async () => {
    const r = await checkTls('h', 443, { probe: probeAt(-2 * day), now });
    expect(r.status).toBe('expired');
    expect(r.daysRemaining).toBeLessThan(0);
  });
  it('unreachable on null or throw', async () => {
    expect((await checkTls('h', 443, { probe: async () => null, now })).status).toBe('unreachable');
    const boom = async () => {
      throw new Error('x');
    };
    expect((await checkTls('h', 443, { probe: boom, now })).status).toBe('unreachable');
  });
});
