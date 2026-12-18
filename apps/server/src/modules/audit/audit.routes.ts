import type { Prisma, PrismaClient } from '@prisma/client';
import { Router } from 'express';
import { z } from 'zod';
import type { AppDeps } from '../../app.js';
import { asyncHandler, validate } from '../../lib/http.js';
import { requireAuth } from '../auth/middleware.js';
import { requirePermission } from '../authz/permissions.js';

const querySchema = z.object({
  action: z.string().min(1).max(100).optional(),
  entityType: z.string().min(1).max(100).optional(),
  actorId: z.string().min(1).max(64).optional(),
  result: z.enum(['SUCCESS', 'FAILURE']).optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});

export function createAuditRouter(deps: AppDeps & { prisma: PrismaClient }): Router {
  const { config, prisma } = deps;
  const router = Router();

  router.get(
    '/',
    requireAuth(prisma, config),
    requirePermission('audit:read'),
    validate({ query: querySchema }),
    asyncHandler(async (req, res) => {
      const q = req.valid.query as z.infer<typeof querySchema>;
      const user = req.user!;
      const where: Prisma.AuditLogWhereInput = {
        // Tenant filter is decided by role, never by organizationId === null.
        ...(user.role === 'SUPER_ADMIN' ? {} : { organizationId: user.organizationId ?? '__none__' }),
        ...(q.action && { action: q.action }),
        ...(q.entityType && { entityType: q.entityType }),
        ...(q.actorId && { actorId: q.actorId }),
        ...(q.result && { result: q.result }),
        ...((q.from || q.to) && { createdAt: { ...(q.from && { gte: q.from }), ...(q.to && { lte: q.to }) } }),
      };
      const [items, total] = await Promise.all([
        prisma.auditLog.findMany({
          where,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          skip: (q.page - 1) * q.pageSize,
          take: q.pageSize,
        }),
        prisma.auditLog.count({ where }),
      ]);
      res.json({ items, total, page: q.page, pageSize: q.pageSize });
    }),
  );

  return router;
}
