import type { CookieOptions, Request, Response } from 'express';
import { Router } from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import type { AppDeps } from '../../app.js';
import { notFound } from '../../lib/errors.js';
import { AppError } from '../../lib/errors.js';
import { asyncHandler, validate } from '../../lib/http.js';
import { audit } from '../audit/audit.service.js';
import { changePassword, authenticate, registerFirstUser, toPublicUser } from './auth.service.js';
import { changePasswordSchema, loginSchema, registerSchema, sessionIdParams } from './auth.schemas.js';
import { requireAuth } from './middleware.js';
import { RefreshReuseError, hashToken, issueRefreshToken, rotateRefreshToken, signAccessToken } from './tokens.js';
import type { PrismaClient } from '@prisma/client';

const COOKIE = 'refresh_token';
const COOKIE_PATH = '/api/auth';

export function createAuthRouter(deps: AppDeps & { prisma: PrismaClient }): Router {
  const { config, prisma } = deps;
  const now = () => deps.now?.() ?? new Date();
  const router = Router();
  const auth = requireAuth(prisma, config);

  const cookieOpts = (): CookieOptions => ({
    httpOnly: true,
    sameSite: 'strict',
    secure: config.nodeEnv === 'production',
    path: COOKIE_PATH,
  });
  const setCookie = (res: Response, token: string) =>
    res.cookie(COOKIE, token, { ...cookieOpts(), maxAge: config.refreshTokenTtlSec * 1000 });
  const clearCookie = (res: Response) => res.clearCookie(COOKIE, cookieOpts());
  const meta = (req: Request) => ({
    ttlSec: config.refreshTokenTtlSec,
    userAgent: req.get('user-agent')?.slice(0, 255) ?? null,
    ip: req.ip ?? null,
    now: now(),
  });

  const emailOf = (req: Request) => {
    const email = (req.body as { email?: unknown } | undefined)?.email;
    return typeof email === 'string' ? email.trim().toLowerCase() : '';
  };
  const limited: Parameters<typeof rateLimit>[0] = {
    windowMs: 15 * 60 * 1000,
    standardHeaders: true,
    legacyHeaders: false,
    // Only failed attempts count; a successful login is refunded.
    skipSuccessfulRequests: true,
    handler: (_req, res) => {
      res.status(429).json({ error: { code: 'RATE_LIMITED', message: 'Too many login attempts, try again later' } });
    },
  };
  // Always on (also in tests). Per client: ip + email.
  const loginLimiter = rateLimit({
    ...limited,
    limit: deps.rateLimits?.loginMax ?? 10,
    keyGenerator: (req) => `${ipKeyGenerator(req.ip ?? '')}|${emailOf(req)}`,
  });
  // Per account, whatever the source IP: stops distributed guessing against one email.
  const accountLoginLimiter = rateLimit({
    ...limited,
    limit: deps.rateLimits?.accountLoginMax ?? 20,
    keyGenerator: (req) => `account|${emailOf(req)}`,
  });

  router.post(
    '/register',
    validate({ body: registerSchema }),
    asyncHandler(async (req, res) => {
      const body = req.valid.body as { email: string; password: string; name: string; organizationName: string };
      try {
        const user = await registerFirstUser(prisma, body);
        await audit.record(prisma, {
          actor: user,
          action: 'auth.register',
          entityType: 'User',
          entityId: user.id,
          result: 'SUCCESS',
          ip: req.ip,
        });
        res.status(201).json({ user: toPublicUser(user) });
      } catch (e) {
        if (e instanceof AppError) {
          await audit.record(prisma, {
            actor: null,
            actorEmail: body.email,
            action: 'auth.register',
            entityType: 'User',
            result: 'FAILURE',
            details: { code: e.code },
            ip: req.ip,
          });
        }
        throw e;
      }
    }),
  );

  router.post(
    '/login',
    loginLimiter,
    accountLoginLimiter,
    validate({ body: loginSchema }),
    asyncHandler(async (req, res) => {
      const { email, password } = req.valid.body as { email: string; password: string };
      const user = await authenticate(prisma, email, password);
      if (!user) {
        await audit.record(prisma, {
          actor: null,
          actorEmail: email,
          action: 'auth.login',
          entityType: 'User',
          result: 'FAILURE',
          ip: req.ip,
        });
        throw new AppError('UNAUTHORIZED', 'Invalid email or password');
      }
      await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: now() } });
      const { token } = await issueRefreshToken(prisma, user.id, null, meta(req));
      setCookie(res, token);
      await audit.record(prisma, {
        actor: user,
        action: 'auth.login',
        entityType: 'User',
        entityId: user.id,
        result: 'SUCCESS',
        ip: req.ip,
      });
      res.json({ accessToken: signAccessToken(user, config), user: toPublicUser(user) });
    }),
  );

  router.post(
    '/refresh',
    asyncHandler(async (req, res) => {
      const presented = (req.cookies as Record<string, unknown> | undefined)?.[COOKIE];
      if (typeof presented !== 'string' || !presented) {
        throw new AppError('UNAUTHORIZED', 'Missing refresh token');
      }
      try {
        const { user, token } = await rotateRefreshToken(prisma, presented, meta(req));
        setCookie(res, token);
        res.json({ accessToken: signAccessToken(user, config) });
      } catch (e) {
        clearCookie(res);
        if (e instanceof RefreshReuseError) {
          await audit.record(prisma, {
            actor: null,
            actorEmail: 'unknown',
            action: 'auth.refresh.reuse',
            entityType: 'RefreshTokenFamily',
            entityId: e.familyId,
            result: 'FAILURE',
            details: { userId: e.userId },
            ip: req.ip,
          });
        } else if (e instanceof AppError) {
          await audit.record(prisma, {
            actor: null,
            actorEmail: 'unknown',
            action: 'auth.refresh',
            entityType: 'RefreshToken',
            result: 'FAILURE',
            details: { code: e.code },
            ip: req.ip,
          });
        }
        throw e;
      }
    }),
  );

  router.post(
    '/logout',
    asyncHandler(async (req, res) => {
      const presented = (req.cookies as Record<string, unknown> | undefined)?.[COOKIE];
      if (typeof presented === 'string' && presented) {
        const row = await prisma.refreshToken.findUnique({
          where: { tokenHash: hashToken(presented) },
          include: { user: true },
        });
        if (row) {
          await prisma.refreshToken.updateMany({
            where: { id: row.id, revokedAt: null },
            data: { revokedAt: now() },
          });
          await audit.record(prisma, {
            actor: row.user,
            action: 'auth.logout',
            entityType: 'RefreshToken',
            entityId: row.id,
            result: 'SUCCESS',
            ip: req.ip,
          });
        }
      }
      clearCookie(res);
      res.status(204).end();
    }),
  );

  router.get(
    '/me',
    auth,
    asyncHandler(async (req, res) => {
      const user = await prisma.user.findUnique({ where: { id: req.user!.id } });
      if (!user) throw new AppError('UNAUTHORIZED', 'Authentication required');
      const organization = user.organizationId
        ? await prisma.organization.findUnique({ where: { id: user.organizationId }, select: { id: true, name: true } })
        : null;
      res.json({ user: toPublicUser(user), organization });
    }),
  );

  router.post(
    '/change-password',
    auth,
    validate({ body: changePasswordSchema }),
    asyncHandler(async (req, res) => {
      const { currentPassword, newPassword } = req.valid.body as { currentPassword: string; newPassword: string };
      const actor = req.user!;
      try {
        await changePassword(prisma, actor.id, currentPassword, newPassword);
      } catch (e) {
        await audit.record(prisma, {
          actor,
          action: 'auth.change-password',
          entityType: 'User',
          entityId: actor.id,
          result: 'FAILURE',
          details: { code: e instanceof AppError ? e.code : 'INTERNAL' },
          ip: req.ip,
        });
        throw e;
      }
      await audit.record(prisma, {
        actor,
        action: 'auth.change-password',
        entityType: 'User',
        entityId: actor.id,
        result: 'SUCCESS',
        ip: req.ip,
      });
      clearCookie(res);
      res.status(204).end();
    }),
  );

  router.get(
    '/sessions',
    auth,
    asyncHandler(async (req, res) => {
      const presented = (req.cookies as Record<string, unknown> | undefined)?.[COOKIE];
      const currentHash = typeof presented === 'string' && presented ? hashToken(presented) : null;
      const rows = await prisma.refreshToken.findMany({
        where: { userId: req.user!.id, revokedAt: null, expiresAt: { gt: now() } },
        orderBy: { createdAt: 'desc' },
        select: { id: true, userAgent: true, ip: true, createdAt: true, expiresAt: true, tokenHash: true },
      });
      res.json({
        items: rows.map(({ tokenHash, ...r }) => ({ ...r, current: tokenHash === currentHash })),
      });
    }),
  );

  router.delete(
    '/sessions/:id',
    auth,
    validate({ params: sessionIdParams }),
    asyncHandler(async (req, res) => {
      const { id } = req.valid.params as { id: string };
      const r = await prisma.refreshToken.updateMany({
        where: { id, userId: req.user!.id, revokedAt: null },
        data: { revokedAt: now() },
      });
      if (r.count === 0) {
        await audit.record(prisma, {
          actor: req.user!,
          action: 'auth.session.revoke',
          entityType: 'RefreshToken',
          entityId: id,
          result: 'FAILURE',
          details: { code: 'NOT_FOUND' },
          ip: req.ip,
        });
        throw notFound('Session not found');
      }
      await audit.record(prisma, {
        actor: req.user!,
        action: 'auth.session.revoke',
        entityType: 'RefreshToken',
        entityId: id,
        result: 'SUCCESS',
        ip: req.ip,
      });
      res.status(204).end();
    }),
  );

  return router;
}
