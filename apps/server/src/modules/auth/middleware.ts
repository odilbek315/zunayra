import type { PrismaClient, Role } from '@prisma/client';
import type { RequestHandler } from 'express';
import type { AppConfig } from '../../config.js';
import { AppError } from '../../lib/errors.js';
import { verifyAccessToken } from './tokens.js';

export interface AuthUser {
  id: string;
  email: string;
  role: Role;
  organizationId: string | null;
}

declare module 'express-serve-static-core' {
  interface Request {
    user?: AuthUser;
  }
}

export function requireAuth(prisma: PrismaClient, config: Pick<AppConfig, 'jwtAccessSecret'>): RequestHandler {
  return (req, _res, next) => {
    const header = req.headers.authorization;
    const m = header ? /^Bearer (.+)$/i.exec(header) : null;
    if (!m?.[1]) return next(new AppError('UNAUTHORIZED', 'Authentication required'));
    let sub: string;
    try {
      sub = verifyAccessToken(m[1], config).sub;
    } catch (e) {
      return next(e);
    }
    prisma.user
      .findUnique({ where: { id: sub } })
      .then((u) => {
        if (!u || !u.isActive) throw new AppError('UNAUTHORIZED', 'Authentication required');
        req.user = { id: u.id, email: u.email, role: u.role, organizationId: u.organizationId };
        next();
      })
      .catch(next);
  };
}
