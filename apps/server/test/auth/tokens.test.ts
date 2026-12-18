import { beforeEach, describe, expect, it } from 'vitest';
import { AppError } from '../../src/lib/errors.js';
import {
  hashToken,
  issueRefreshToken,
  rotateRefreshToken,
  signAccessToken,
  verifyAccessToken,
} from '../../src/modules/auth/tokens.js';
import { resetDb, testPrisma } from '../helpers/db.js';

const cfg = { jwtAccessSecret: 's'.repeat(32), accessTokenTtlSec: 900 };
const meta = { ttlSec: 3600 };

async function mkUser() {
  return testPrisma.user.create({
    data: { email: 'u@x.uz', passwordHash: 'x', name: 'U', role: 'ADMIN' },
  });
}

describe('access tokens', () => {
  it('round-trips claims', () => {
    const t = signAccessToken({ id: 'u1', role: 'ADMIN', organizationId: 'o1' }, cfg);
    const c = verifyAccessToken(t, cfg);
    expect(c).toMatchObject({ sub: 'u1', role: 'ADMIN', org: 'o1' });
  });

  it('rejects expired, tampered and wrong-secret tokens with UNAUTHORIZED', () => {
    const expired = signAccessToken({ id: 'u1', role: 'ADMIN', organizationId: null }, { ...cfg, accessTokenTtlSec: -10 });
    for (const bad of [expired, 'garbage', signAccessToken({ id: 'u', role: 'ADMIN', organizationId: null }, { ...cfg, jwtAccessSecret: 'z'.repeat(32) })]) {
      try {
        verifyAccessToken(bad, cfg);
        expect.unreachable();
      } catch (e) {
        expect(e).toBeInstanceOf(AppError);
        expect((e as AppError).code).toBe('UNAUTHORIZED');
      }
    }
  });
});

describe('refresh tokens', () => {
  beforeEach(() => resetDb(testPrisma));

  it('stores only a hash', async () => {
    const u = await mkUser();
    const { token, record } = await issueRefreshToken(testPrisma, u.id, null, meta);
    expect(record.tokenHash).toBe(hashToken(token));
    expect(record.tokenHash).not.toBe(token);
  });

  it('rotates: new token works, old becomes unusable', async () => {
    const u = await mkUser();
    const { token } = await issueRefreshToken(testPrisma, u.id, null, meta);
    const r = await rotateRefreshToken(testPrisma, token, meta);
    expect(r.token).not.toBe(token);
    expect(r.user.id).toBe(u.id);
    await expect(rotateRefreshToken(testPrisma, token, meta)).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
  });

  it('replaying the old token revokes the whole family (reuse detection)', async () => {
    const u = await mkUser();
    const { token } = await issueRefreshToken(testPrisma, u.id, null, meta);
    const { token: next } = await rotateRefreshToken(testPrisma, token, meta);
    await expect(rotateRefreshToken(testPrisma, token, meta)).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    await expect(rotateRefreshToken(testPrisma, next, meta)).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    expect(await testPrisma.refreshToken.count({ where: { revokedAt: null } })).toBe(0);
  });

  it('does not touch other families on reuse', async () => {
    const u = await mkUser();
    const a = await issueRefreshToken(testPrisma, u.id, null, meta);
    const b = await issueRefreshToken(testPrisma, u.id, null, meta);
    const a2 = await rotateRefreshToken(testPrisma, a.token, meta);
    await expect(rotateRefreshToken(testPrisma, a.token, meta)).rejects.toBeInstanceOf(AppError);
    await expect(rotateRefreshToken(testPrisma, b.token, meta)).resolves.toBeDefined();
    expect(a2.token).toBeTruthy();
  });

  it('rejects expired and unknown tokens', async () => {
    const u = await mkUser();
    const { token } = await issueRefreshToken(testPrisma, u.id, null, { ttlSec: 10, now: new Date(Date.now() - 60_000) });
    await expect(rotateRefreshToken(testPrisma, token, meta)).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    await expect(rotateRefreshToken(testPrisma, 'nope', meta)).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
  });
});
