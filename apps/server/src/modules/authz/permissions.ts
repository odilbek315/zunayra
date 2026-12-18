import type { Role } from '@prisma/client';
import type { RequestHandler } from 'express';
import { AppError, forbidden } from '../../lib/errors.js';

export type Action =
  | 'org:manage'
  | 'user:manage'
  | 'domain:read'
  | 'domain:create'
  | 'domain:update'
  | 'domain:delete'
  | 'mailbox:read'
  | 'mailbox:write'
  | 'alias:read'
  | 'alias:write'
  | 'monitoring:read'
  | 'statistics:read'
  | 'security:read'
  | 'audit:read'
  | 'backup:manage'
  | 'settings:manage';

export const ALL_ACTIONS: readonly Action[] = [
  'org:manage',
  'user:manage',
  'domain:read',
  'domain:create',
  'domain:update',
  'domain:delete',
  'mailbox:read',
  'mailbox:write',
  'alias:read',
  'alias:write',
  'monitoring:read',
  'statistics:read',
  'security:read',
  'audit:read',
  'backup:manage',
  'settings:manage',
];

const ADMIN_DENIED: readonly Action[] = ['org:manage', 'security:read', 'backup:manage', 'settings:manage'];

const DOMAIN_ADMIN_ALLOWED: ReadonlySet<Action> = new Set<Action>([
  'domain:read',
  'mailbox:read',
  'mailbox:write',
  'alias:read',
  'alias:write',
  'monitoring:read',
  'statistics:read',
]);

const VIEWER_ALLOWED: ReadonlySet<Action> = new Set<Action>([
  'domain:read',
  'mailbox:read',
  'alias:read',
  'monitoring:read',
  'statistics:read',
]);

export function can(role: Role, action: Action): boolean {
  switch (role) {
    case 'SUPER_ADMIN':
      return true;
    case 'ADMIN':
      return !ADMIN_DENIED.includes(action);
    case 'DOMAIN_ADMIN':
      return DOMAIN_ADMIN_ALLOWED.has(action);
    case 'VIEWER':
      return VIEWER_ALLOWED.has(action);
    default:
      return false;
  }
}

/** Must run after requireAuth. */
export function requirePermission(action: Action): RequestHandler {
  return (req, _res, next) => {
    if (!req.user) return next(new AppError('UNAUTHORIZED', 'Authentication required'));
    if (!can(req.user.role, action)) return next(forbidden('You do not have permission to perform this action'));
    next();
  };
}
