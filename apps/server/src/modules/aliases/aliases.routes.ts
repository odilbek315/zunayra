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
  createAliasSchema,
  deleteAliasSchema,
  idParams,
  listAliasesQuery,
  updateAliasSchema,
  type CreateAliasInput,
  type ListAliasesQuery,
  type UpdateAliasInput,
} from './aliases.schemas.js';
import {
  LocalWriteError,
  createAlias,
  deleteAlias,
  getAliasDetail,
  listAliases,
  loadScopedAlias,
  toView,
  updateAlias,
} from './aliases.service.js';

const codeOf = (e: unknown) => (e instanceof AppError ? e.code : 'INTERNAL');

export function createAliasesRouter(deps: AppDeps & { prisma: PrismaClient }): Router {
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
    audit.record(prisma, { actor: req.user!, action, entityType: 'Alias', entityId, organizationId, result, details, ip: req.ip });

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
    validate({ query: listAliasesQuery }),
    asyncHandler(async (req, res) => {
      res.json(await listAliases(deps, req.user!, req.valid.query as ListAliasesQuery));
    }),
  );

  router.post(
    '/',
    requirePermission('alias:write'),
    validate({ body: createAliasSchema }),
    asyncHandler(async (req, res) => {
      const body = req.valid.body as CreateAliasInput;
      const domain = await loadScopedDomain(prisma, req.user!, body.domainId);
      let created;
      try {
        created = await createAlias(deps, domain, body);
      } catch (e) {
        await failed(req, 'alias.create', e, domain.organizationId, undefined, { address: body.address });
        throw e;
      }
      await write(req, 'alias.create', 'SUCCESS', domain.organizationId, created.id, { address: created.address, goto: created.goto });
      res.status(201).json(toView(created));
    }),
  );

  router.get(
    '/:id',
    requirePermission('alias:read'),
    validate({ params: idParams }),
    asyncHandler(async (req, res) => {
      const { id } = req.valid.params as { id: string };
      res.json(await getAliasDetail(deps, await loadScopedAlias(prisma, req.user!, id)));
    }),
  );

  router.put(
    '/:id',
    requirePermission('alias:write'),
    validate({ params: idParams, body: updateAliasSchema }),
    asyncHandler(async (req, res) => {
      const { id } = req.valid.params as { id: string };
      const body = req.valid.body as UpdateAliasInput;
      const a = await loadScopedAlias(prisma, req.user!, id);
      let updated;
      try {
        updated = await updateAlias(deps, a, body);
      } catch (e) {
        await failed(req, 'alias.update', e, a.domain.organizationId, a.id, { address: a.address, changes: body });
        throw e;
      }
      await write(req, 'alias.update', 'SUCCESS', a.domain.organizationId, a.id, { address: a.address, changes: body });
      res.json(toView(updated));
    }),
  );

  router.delete(
    '/:id',
    requirePermission('alias:write'),
    validate({ params: idParams, body: deleteAliasSchema }),
    asyncHandler(async (req, res) => {
      const { id } = req.valid.params as { id: string };
      const { confirm } = req.valid.body as { confirm?: string };
      const a = await loadScopedAlias(prisma, req.user!, id);
      try {
        await deleteAlias(deps, a, confirm);
      } catch (e) {
        await failed(req, 'alias.delete', e, a.domain.organizationId, a.id, { address: a.address });
        throw e;
      }
      await write(req, 'alias.delete', 'SUCCESS', a.domain.organizationId, a.id, { address: a.address });
      res.json({ message: 'Alias deleted' });
    }),
  );

  return router;
}
