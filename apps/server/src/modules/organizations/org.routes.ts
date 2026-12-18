import { Prisma, type PrismaClient } from '@prisma/client';
import { Router } from 'express';
import type { AppDeps } from '../../app.js';
import { AppError, conflict, notFound } from '../../lib/errors.js';
import { asyncHandler, validate } from '../../lib/http.js';
import { pageArgs, paginationQuery, toPage, type PaginationQuery } from '../../lib/pagination.js';
import { audit } from '../audit/audit.service.js';
import { slugify } from '../auth/auth.service.js';
import { requireAuth, type AuthUser } from '../auth/middleware.js';
import { requirePermission } from '../authz/permissions.js';
import { createOrgSchema, deleteOrgSchema, idParams, updateOrgSchema } from './org.schemas.js';

export function createOrgRouter(deps: AppDeps & { prisma: PrismaClient }): Router {
  const { config, prisma } = deps;
  const router = Router();
  router.use(requireAuth(prisma, config), requirePermission('org:manage'));

  const isUnique = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';

  // Organization management is platform-level: audit rows carry organizationId null so
  // they are never visible to the ADMIN of any tenant (including the bootstrap org).
  const fail = (ip: string | undefined, actor: AuthUser | undefined, action: string, e: unknown, entityId?: string, extra?: Record<string, unknown>) =>
    audit.record(prisma, {
      actor: actor!,
      action,
      entityType: 'Organization',
      entityId,
      organizationId: null,
      result: 'FAILURE',
      details: { ...extra, code: e instanceof AppError ? e.code : 'INTERNAL' },
      ip,
    });

  router.get(
    '/',
    validate({ query: paginationQuery }),
    asyncHandler(async (req, res) => {
      const q = req.valid.query as PaginationQuery;
      const where: Prisma.OrganizationWhereInput = q.search ? { name: { contains: q.search, mode: 'insensitive' } } : {};
      const [items, total] = await Promise.all([
        prisma.organization.findMany({ where, orderBy: { createdAt: 'asc' }, ...pageArgs(q) }),
        prisma.organization.count({ where }),
      ]);
      res.json(toPage(items, total, q));
    }),
  );

  router.post(
    '/',
    validate({ body: createOrgSchema }),
    asyncHandler(async (req, res) => {
      const { name } = req.valid.body as { name: string };
      const base = slugify(name);
      let org;
      try {
        if (await prisma.organization.findUnique({ where: { name } })) throw conflict('Organization name already exists');
        const slugTaken = await prisma.organization.findUnique({ where: { slug: base } });
        const slug = slugTaken ? `${base}-${Math.random().toString(36).slice(2, 8)}` : base;
        org = await prisma.organization.create({ data: { name, slug } });
      } catch (e) {
        const err = isUnique(e) ? conflict('Organization already exists') : e;
        await fail(req.ip, req.user, 'org.create', err, undefined, { name });
        throw err;
      }
      await audit.record(prisma, {
        actor: req.user!,
        action: 'org.create',
        entityType: 'Organization',
        entityId: org.id,
        organizationId: null,
        result: 'SUCCESS',
        details: { name },
        ip: req.ip,
      });
      res.status(201).json(org);
    }),
  );

  router.get(
    '/:id',
    validate({ params: idParams }),
    asyncHandler(async (req, res) => {
      const { id } = req.valid.params as { id: string };
      const org = await prisma.organization.findUnique({ where: { id } });
      if (!org) throw notFound('Organization not found');
      res.json(org);
    }),
  );

  router.put(
    '/:id',
    validate({ params: idParams, body: updateOrgSchema }),
    asyncHandler(async (req, res) => {
      const { id } = req.valid.params as { id: string };
      const body = req.valid.body as { name?: string; isActive?: boolean };
      let org;
      try {
        const existing = await prisma.organization.findUnique({ where: { id } });
        if (!existing) throw notFound('Organization not found');
        try {
          org = await prisma.$transaction(async (tx) => {
            const updated = await tx.organization.update({ where: { id }, data: body });
            if (body.isActive === false) {
              await tx.refreshToken.updateMany({
                where: { revokedAt: null, user: { organizationId: id, role: { not: 'SUPER_ADMIN' } } },
                data: { revokedAt: new Date() },
              });
            }
            return updated;
          });
        } catch (e) {
          if (isUnique(e)) throw conflict('Organization name already exists');
          throw e;
        }
      } catch (e) {
        await fail(req.ip, req.user, 'org.update', e, id, body);
        throw e;
      }
      await audit.record(prisma, {
        actor: req.user!,
        action: 'org.update',
        entityType: 'Organization',
        entityId: id,
        organizationId: null,
        result: 'SUCCESS',
        details: body,
        ip: req.ip,
      });
      res.json(org);
    }),
  );

  router.delete(
    '/:id',
    validate({ params: idParams, body: deleteOrgSchema }),
    asyncHandler(async (req, res) => {
      const { id } = req.valid.params as { id: string };
      const { confirm } = req.valid.body as { confirm?: string };
      let name = '';
      try {
        const org = await prisma.organization.findUnique({ where: { id } });
        if (!org) throw notFound('Organization not found');
        name = org.name;
        if (confirm !== org.name) {
          throw new AppError('CONFIRMATION_REQUIRED', 'Type the organization name to confirm deletion');
        }
        const [domains, users] = await Promise.all([
          prisma.domain.count({ where: { organizationId: id } }),
          prisma.user.count({ where: { organizationId: id } }),
        ]);
        if (domains > 0 || users > 0) throw conflict('Organization still has domains or users');
        await prisma.organization.delete({ where: { id } });
      } catch (e) {
        await fail(req.ip, req.user, 'org.delete', e, id);
        throw e;
      }
      await audit.record(prisma, {
        actor: req.user!,
        action: 'org.delete',
        entityType: 'Organization',
        entityId: id,
        organizationId: null,
        result: 'SUCCESS',
        details: { name },
        ip: req.ip,
      });
      res.status(204).end();
    }),
  );

  return router;
}
