import type { PrismaClient } from '@prisma/client';
import { Router, type Request } from 'express';
import type { AppDeps } from '../../app.js';
import { AppError } from '../../lib/errors.js';
import { asyncHandler, validate } from '../../lib/http.js';
import { audit } from '../audit/audit.service.js';
import { requireAuth } from '../auth/middleware.js';
import { requirePermission } from '../authz/permissions.js';
import { loadScopedDomain } from '../authz/scope.js';
import {
  createDlSchema,
  deleteDlSchema,
  idParams,
  listDlQuery,
  membersSchema,
  updateDlSchema,
  type CreateDlInput,
  type ListDlQuery,
  type MembersInput,
  type UpdateDlInput,
} from './dl.schemas.js';
import { LocalWriteError, createDl, deleteDl, listDls, loadScopedDl, toView, updateDl, updateMembers } from './dl.service.js';

const codeOf = (e: unknown) => (e instanceof AppError ? e.code : 'INTERNAL');

export function createDlRouter(deps: AppDeps & { prisma: PrismaClient }): Router {
  const { config, prisma } = deps;
  const router = Router();
  router.use(requireAuth(prisma, config));

  const write = (
    req: Request,
    action: string,
    result: 'SUCCESS' | 'FAILURE',
    organizationId: string | null,
    entityId: string | null | undefined,
    details: Record<string, unknown>,
  ) =>
    audit.record(prisma, { actor: req.user!, action, entityType: 'DistributionList', entityId, organizationId, result, details, ip: req.ip });

  const failed = async (req: Request, action: string, e: unknown, orgId: string | null, entityId?: string, extra: Record<string, unknown> = {}) => {
    if (e instanceof LocalWriteError) req.log?.error({ err: e.localCause, action, entityId }, e.message);
    const mailcowMessage = (e as { mailcowMessage?: unknown }).mailcowMessage;
    await write(req, action, 'FAILURE', orgId, entityId, {
      ...extra,
      code: codeOf(e),
      ...(e instanceof LocalWriteError ? { stage: 'local_write' } : {}),
      ...(typeof mailcowMessage === 'string' ? { mailcowMessage } : {}),
    });
  };

  router.get(
    '/',
    requirePermission('alias:read'),
    validate({ query: listDlQuery }),
    asyncHandler(async (req, res) => {
      res.json(await listDls(deps, req.user!, req.valid.query as ListDlQuery));
    }),
  );

  router.post(
    '/',
    requirePermission('alias:write'),
    validate({ body: createDlSchema }),
    asyncHandler(async (req, res) => {
      const body = req.valid.body as CreateDlInput;
      const domain = await loadScopedDomain(prisma, req.user!, body.domainId);
      let created;
      try {
        created = await createDl(deps, domain, body);
      } catch (e) {
        await failed(req, 'distribution_list.create', e, domain.organizationId, undefined, { name: body.name, address: body.address });
        throw e;
      }
      await write(req, 'distribution_list.create', 'SUCCESS', domain.organizationId, created.id, {
        name: created.name,
        address: created.alias.address,
        memberCount: created.alias.goto.length,
      });
      res.status(201).json(toView(created));
    }),
  );

  router.get(
    '/:id',
    requirePermission('alias:read'),
    validate({ params: idParams }),
    asyncHandler(async (req, res) => {
      const { id } = req.valid.params as { id: string };
      res.json(toView(await loadScopedDl(prisma, req.user!, id)));
    }),
  );

  router.put(
    '/:id',
    requirePermission('alias:write'),
    validate({ params: idParams, body: updateDlSchema }),
    asyncHandler(async (req, res) => {
      const { id } = req.valid.params as { id: string };
      const body = req.valid.body as UpdateDlInput;
      const d = await loadScopedDl(prisma, req.user!, id);
      let updated;
      try {
        updated = await updateDl(deps, d, body);
      } catch (e) {
        await failed(req, 'distribution_list.update', e, d.domain.organizationId, d.id, { name: d.name, changes: body });
        throw e;
      }
      await write(req, 'distribution_list.update', 'SUCCESS', d.domain.organizationId, d.id, { name: d.name, changes: body });
      res.json(toView(updated));
    }),
  );

  router.post(
    '/:id/members',
    requirePermission('alias:write'),
    validate({ params: idParams, body: membersSchema }),
    asyncHandler(async (req, res) => {
      const { id } = req.valid.params as { id: string };
      const body = req.valid.body as MembersInput;
      const d = await loadScopedDl(prisma, req.user!, id);
      let updated;
      try {
        updated = await updateMembers(deps, d, body);
      } catch (e) {
        await failed(req, 'distribution_list.members', e, d.domain.organizationId, d.id, { name: d.name, add: body.add, remove: body.remove });
        throw e;
      }
      await write(req, 'distribution_list.members', 'SUCCESS', d.domain.organizationId, d.id, {
        name: d.name,
        add: body.add,
        remove: body.remove,
        memberCount: updated.alias.goto.length,
      });
      res.json(toView(updated));
    }),
  );

  router.delete(
    '/:id',
    requirePermission('alias:write'),
    validate({ params: idParams, body: deleteDlSchema }),
    asyncHandler(async (req, res) => {
      const { id } = req.valid.params as { id: string };
      const { confirm } = req.valid.body as { confirm?: string };
      const d = await loadScopedDl(prisma, req.user!, id);
      try {
        await deleteDl(deps, d, confirm);
      } catch (e) {
        await failed(req, 'distribution_list.delete', e, d.domain.organizationId, d.id, { name: d.name });
        throw e;
      }
      await write(req, 'distribution_list.delete', 'SUCCESS', d.domain.organizationId, d.id, { name: d.name, address: d.alias.address });
      res.json({ message: 'Distribution list deleted' });
    }),
  );

  return router;
}
