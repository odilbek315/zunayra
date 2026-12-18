import { Prisma, type PrismaClient } from '@prisma/client';
import { Router } from 'express';
import type { AppDeps } from '../../app.js';
import { AppError, conflict, notFound } from '../../lib/errors.js';
import { asyncHandler, validate } from '../../lib/http.js';
import { audit } from '../audit/audit.service.js';
import { slugify } from '../auth/auth.service.js';
import { requireAuth } from '../auth/middleware.js';
import { requirePermission } from '../authz/permissions.js';
import { createOrgSchema, deleteOrgSchema, idParams, updateOrgSchema } from './org.schemas.js';

export function createOrgRouter(deps: AppDeps & { prisma: PrismaClient }): Router {
  const { config, prisma } = deps;
  const router = Router();
  router.use(requireAuth(prisma, config), requirePermission('org:manage'));

  const isUnique = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';

  router.get(
    '/',
    asyncHandler(async (_req, res) => {
      res.json(await prisma.organization.findMany({ orderBy: { createdAt: 'asc' } }));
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
        await audit.record(prisma, {
          actor: req.user!,
          action: 'org.create',
          entityType: 'Organization',
          result: 'FAILURE',
          details: { name, code: err instanceof AppError ? err.code : 'INTERNAL' },
          ip: req.ip,
        });
        throw err;
      }
      await audit.record(prisma, {
        actor: req.user!,
        action: 'org.create',
        entityType: 'Organization',
        entityId: org.id,
        organizationId: org.id,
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
      const existing = await prisma.organization.findUnique({ where: { id } });
      if (!existing) throw notFound('Organization not found');
      let org;
      try {
        org = await prisma.organization.update({ where: { id }, data: body });
      } catch (e) {
        if (isUnique(e)) throw conflict('Organization name already exists');
        throw e;
      }
      await audit.record(prisma, {
        actor: req.user!,
        action: 'org.update',
        entityType: 'Organization',
        entityId: id,
        organizationId: id,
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
      const org = await prisma.organization.findUnique({ where: { id } });
      if (!org) throw notFound('Organization not found');
      if (confirm !== org.name) {
        throw new AppError('CONFIRMATION_REQUIRED', 'Type the organization name to confirm deletion');
      }
      const [domains, users] = await Promise.all([
        prisma.domain.count({ where: { organizationId: id } }),
        prisma.user.count({ where: { organizationId: id } }),
      ]);
      if (domains > 0 || users > 0) {
        await audit.record(prisma, {
          actor: req.user!,
          action: 'org.delete',
          entityType: 'Organization',
          entityId: id,
          organizationId: id,
          result: 'FAILURE',
          details: { code: 'CONFLICT', domains, users },
          ip: req.ip,
        });
        throw conflict('Organization still has domains or users');
      }
      await prisma.organization.delete({ where: { id } });
      await audit.record(prisma, {
        actor: req.user!,
        action: 'org.delete',
        entityType: 'Organization',
        entityId: id,
        organizationId: null,
        result: 'SUCCESS',
        details: { name: org.name },
        ip: req.ip,
      });
      res.status(204).end();
    }),
  );

  return router;
}
