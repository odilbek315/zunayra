import type { PrismaClient } from '@prisma/client';
import { Router, type Request } from 'express';
import type { AppDeps } from '../../app.js';
import { AppError, forbidden } from '../../lib/errors.js';
import { asyncHandler, validate } from '../../lib/http.js';
import { audit } from '../audit/audit.service.js';
import { requireAuth } from '../auth/middleware.js';
import { requirePermission } from '../authz/permissions.js';
import { loadScopedDomain } from '../authz/scope.js';
import { syncAllDomains, syncDomain, type SyncReport } from '../sync/sync.service.js';
import {
  createDomainSchema,
  deleteDomainSchema,
  idParams,
  listDomainsQuery,
  updateDomainSchema,
  type CreateDomainInput,
  type ListDomainsQuery,
  type UpdateDomainInput,
} from './domains.schemas.js';
import {
  LocalWriteError,
  createDomain,
  deleteDomain,
  getDomainDetail,
  listDomains,
  requireMailcow,
  resolveOrganizationId,
  updateDomain,
} from './domains.service.js';

const codeOf = (e: unknown) => (e instanceof AppError ? e.code : 'INTERNAL');

const summary = (r: SyncReport) => ({
  domains: r.domains,
  mailboxes: r.mailboxes,
  aliases: r.aliases,
  errorCount: r.errors.length,
});

export function createDomainsRouter(deps: AppDeps & { prisma: PrismaClient }): Router {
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
    audit.record(prisma, {
      actor: req.user!,
      action,
      entityType: 'Domain',
      entityId,
      organizationId,
      result,
      details,
      ip: req.ip,
    });

  /** Audit FAILURE with the error code only (never raw DB/Mailcow internals), log local-write failures. */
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
    requirePermission('domain:read'),
    validate({ query: listDomainsQuery }),
    asyncHandler(async (req, res) => {
      res.json(await listDomains(deps, req.user!, req.valid.query as ListDomainsQuery));
    }),
  );

  router.post(
    '/',
    requirePermission('domain:create'),
    validate({ body: createDomainSchema }),
    asyncHandler(async (req, res) => {
      const body = req.valid.body as CreateDomainInput;
      const { organizationId: requested, ...input } = body;
      let orgId: string | null = req.user!.organizationId;
      let created;
      try {
        orgId = await resolveOrganizationId(prisma, req.user!, requested);
        created = await createDomain(deps, req.user!, body, orgId);
      } catch (e) {
        await failed(req, 'domain.create', e, orgId, undefined, { name: input.name });
        throw e;
      }
      const { domain, warnings } = created;
      await write(req, 'domain.create', 'SUCCESS', domain.organizationId, domain.id, {
        name: domain.name,
        ...(warnings.length ? { warnings } : {}),
      });
      res.status(201).json(warnings.length ? { domain, warnings } : { domain });
    }),
  );

  // Platform-wide repair: SUPER_ADMIN only.
  router.post(
    '/sync',
    asyncHandler(async (req, res) => {
      if (req.user!.role !== 'SUPER_ADMIN') throw forbidden('Only a super admin can sync all domains');
      let report: SyncReport;
      try {
        report = await syncAllDomains({ prisma, mailcow: requireMailcow(deps), now: deps.now, logger: req.log });
      } catch (e) {
        await failed(req, 'domain.sync_all', e, null);
        throw e;
      }
      await write(req, 'domain.sync_all', 'SUCCESS', null, null, summary(report));
      res.json(report);
    }),
  );

  router.get(
    '/:id',
    requirePermission('domain:read'),
    validate({ params: idParams }),
    asyncHandler(async (req, res) => {
      const { id } = req.valid.params as { id: string };
      const domain = await loadScopedDomain(prisma, req.user!, id);
      res.json(await getDomainDetail(deps, domain));
    }),
  );

  router.put(
    '/:id',
    requirePermission('domain:update'),
    validate({ params: idParams, body: updateDomainSchema }),
    asyncHandler(async (req, res) => {
      const { id } = req.valid.params as { id: string };
      const body = req.valid.body as UpdateDomainInput;
      const domain = await loadScopedDomain(prisma, req.user!, id);
      let updated;
      try {
        updated = await updateDomain(deps, domain, body);
      } catch (e) {
        await failed(req, 'domain.update', e, domain.organizationId, domain.id, { changes: body });
        throw e;
      }
      await write(req, 'domain.update', 'SUCCESS', domain.organizationId, domain.id, { name: domain.name, changes: body });
      res.json(updated);
    }),
  );

  router.delete(
    '/:id',
    requirePermission('domain:delete'),
    validate({ params: idParams, body: deleteDomainSchema }),
    asyncHandler(async (req, res) => {
      const { id } = req.valid.params as { id: string };
      const { confirm } = req.valid.body as { confirm?: string };
      const domain = await loadScopedDomain(prisma, req.user!, id);
      try {
        await deleteDomain(deps, domain, confirm);
      } catch (e) {
        await failed(req, 'domain.delete', e, domain.organizationId, domain.id, { name: domain.name });
        throw e;
      }
      await write(req, 'domain.delete', 'SUCCESS', domain.organizationId, domain.id, { name: domain.name });
      res.status(204).end();
    }),
  );

  router.post(
    '/:id/sync',
    requirePermission('domain:update'),
    validate({ params: idParams }),
    asyncHandler(async (req, res) => {
      const { id } = req.valid.params as { id: string };
      const domain = await loadScopedDomain(prisma, req.user!, id);
      let report: SyncReport;
      try {
        report = await syncDomain({ prisma, mailcow: requireMailcow(deps), now: deps.now }, domain.id);
      } catch (e) {
        await failed(req, 'domain.sync', e, domain.organizationId, domain.id, { name: domain.name });
        throw e;
      }
      await write(req, 'domain.sync', 'SUCCESS', domain.organizationId, domain.id, { name: domain.name, ...summary(report) });
      res.json(report);
    }),
  );

  return router;
}
