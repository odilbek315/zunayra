import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { PrismaClient, RefreshToken, Role, User } from '@prisma/client';
import jwt from 'jsonwebtoken';
import type { AppConfig } from '../../config.js';
import { AppError } from '../../lib/errors.js';

export interface AccessClaims {
  sub: string;
  role: Role;
  org: string | null;
  exp: number;
}

export interface TokenMeta {
  ttlSec: number;
  userAgent?: string | null;
  ip?: string | null;
  now?: Date;
}

type TokenConfig = Pick<AppConfig, 'jwtAccessSecret' | 'accessTokenTtlSec'>;

/** Thrown on refresh-token reuse; familyId/userId are NOT part of the HTTP response. */
export class RefreshReuseError extends AppError {
  constructor(
    readonly familyId: string,
    readonly userId: string,
  ) {
    super('UNAUTHORIZED', 'Invalid or expired token');
  }
}

const unauthorized = (msg = 'Invalid or expired token') => new AppError('UNAUTHORIZED', msg);

export const hashToken = (token: string): string => createHash('sha256').update(token).digest('hex');

export function signAccessToken(
  user: { id: string; role: Role; organizationId: string | null },
  cfg: TokenConfig,
): string {
  return jwt.sign({ role: user.role, org: user.organizationId }, cfg.jwtAccessSecret, {
    algorithm: 'HS256',
    subject: user.id,
    expiresIn: cfg.accessTokenTtlSec,
  });
}

export function verifyAccessToken(token: string, cfg: Pick<AppConfig, 'jwtAccessSecret'>): AccessClaims {
  try {
    const p = jwt.verify(token, cfg.jwtAccessSecret, { algorithms: ['HS256'] });
    if (typeof p === 'string' || typeof p.sub !== 'string' || typeof p.role !== 'string' || typeof p.exp !== 'number') {
      throw new Error('bad claims');
    }
    return { sub: p.sub, role: p.role as Role, org: (p.org as string | null | undefined) ?? null, exp: p.exp };
  } catch {
    throw unauthorized();
  }
}

export async function issueRefreshToken(
  prisma: PrismaClient,
  userId: string,
  familyId: string | null,
  meta: TokenMeta,
): Promise<{ token: string; record: RefreshToken }> {
  const token = randomBytes(32).toString('base64url');
  const now = meta.now ?? new Date();
  const record = await prisma.refreshToken.create({
    data: {
      userId,
      tokenHash: hashToken(token),
      familyId: familyId ?? randomUUID(),
      expiresAt: new Date(now.getTime() + meta.ttlSec * 1000),
      userAgent: meta.userAgent ?? null,
      ip: meta.ip ?? null,
    },
  });
  return { token, record };
}

export async function revokeFamily(prisma: PrismaClient, familyId: string, now = new Date()): Promise<void> {
  await prisma.refreshToken.updateMany({ where: { familyId, revokedAt: null }, data: { revokedAt: now } });
}

export async function rotateRefreshToken(
  prisma: PrismaClient,
  token: string,
  meta: TokenMeta,
): Promise<{ user: User; token: string }> {
  const now = meta.now ?? new Date();
  const old = await prisma.refreshToken.findUnique({
    where: { tokenHash: hashToken(token) },
    include: { user: { include: { organization: { select: { isActive: true } } } } },
  });
  if (!old) throw unauthorized();

  if (old.revokedAt || old.replacedById) {
    // Reuse of an already-rotated/revoked token: assume theft, kill the whole family.
    await revokeFamily(prisma, old.familyId, now);
    throw new RefreshReuseError(old.familyId, old.userId);
  }
  if (old.expiresAt <= now) throw unauthorized();
  if (!old.user.isActive) throw unauthorized();
  if (old.user.role !== 'SUPER_ADMIN' && old.user.organization?.isActive === false) throw unauthorized();

  // Atomically claim the token so concurrent replays cannot both succeed.
  const claimed = await prisma.refreshToken.updateMany({
    where: { id: old.id, revokedAt: null },
    data: { revokedAt: now },
  });
  if (claimed.count === 0) {
    await revokeFamily(prisma, old.familyId, now);
    throw new RefreshReuseError(old.familyId, old.userId);
  }
  const issued = await issueRefreshToken(prisma, old.userId, old.familyId, meta);
  await prisma.refreshToken.update({ where: { id: old.id }, data: { replacedById: issued.record.id } });
  const { organization: _org, ...user } = old.user;
  return { user, token: issued.token };
}
