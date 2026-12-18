import type { MailboxStatus, PrismaClient } from '@prisma/client';
import { Router, type Request } from 'express';
import type { AppDeps } from '../../app.js';
import { AppError } from '../../lib/errors.js';
import { asyncHandler, validate } from '../../lib/http.js';
import { audit } from '../audit/audit.service.js';
import { requireAuth } from '../auth/middleware.js';
import { requirePermission } from '../authz/permissions.js';
import { loadScopedDomain } from '../authz/scope.js';
import {
  createMailboxSchema,
  deleteMailboxSchema,
  idParams,
  listMailboxesQuery,
  resetPasswordSchema,
  updateMailboxSchema,
  type CreateMailboxInput,
  type ListMailboxesQuery,
  type UpdateMailboxInput,
} from './mailboxes.schemas.js';
import {
  DELETE_NOTE,
  LocalWriteError,
  createMailbox,
  deleteMailbox,
  getMailboxDetail,
  listMailboxes,
  loadScopedMailbox,
  resetMailboxPassword,
  toView,
  updateMailbox,
} from './mailboxes.service.js';

const codeOf = (e: unknown) => (e instanceof AppError ? e.code : 'INTERNAL');

export function createMailboxesRouter(deps: AppDeps & { prisma: PrismaClient }): Router {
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
      entityType: 'Mailbox',
      entityId,
      organizationId,
      result,
      details,
      ip: req.ip,
    });

  /** Audit FAILURE with the error code only; never request bodies that may hold a password. */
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
    requirePermission('mailbox:read'),
    validate({ query: listMailboxesQuery }),
    asyncHandler(async (req, res) => {
      res.json(await listMailboxes(deps, req.user!, req.valid.query as ListMailboxesQuery));
    }),
  );

  router.post(
    '/',
    requirePermission('mailbox:write'),
    validate({ body: createMailboxSchema }),
    asyncHandler(async (req, res) => {
      const body = req.valid.body as CreateMailboxInput;
      const domain = await loadScopedDomain(prisma, req.user!, body.domainId);
      const address = `${body.localPart}@${domain.name}`;
      let created;
      try {
        created = await createMailbox(deps, domain, body);
      } catch (e) {
        await failed(req, 'mailbox.create', e, domain.organizationId, undefined, { address });
        throw e;
      }
      await write(req, 'mailbox.create', 'SUCCESS', domain.organizationId, created.id, {
        address,
        displayName: created.displayName,
        quotaMiB: created.quotaMiB,
      });
      res.status(201).json(toView(created));
    }),
  );

  router.get(
    '/:id',
    requirePermission('mailbox:read'),
    validate({ params: idParams }),
    asyncHandler(async (req, res) => {
      const { id } = req.valid.params as { id: string };
      const m = await loadScopedMailbox(prisma, req.user!, id);
      res.json(await getMailboxDetail(deps, m, config.webmailUrl));
    }),
  );

  router.put(
    '/:id',
    requirePermission('mailbox:write'),
    validate({ params: idParams, body: updateMailboxSchema }),
    asyncHandler(async (req, res) => {
      const { id } = req.valid.params as { id: string };
      const body = req.valid.body as UpdateMailboxInput;
      const m = await loadScopedMailbox(prisma, req.user!, id);
      let updated;
      try {
        updated = await updateMailbox(deps, m, body);
      } catch (e) {
        await failed(req, 'mailbox.update', e, m.domain.organizationId, m.id, { address: m.address, changes: body });
        throw e;
      }
      await write(req, 'mailbox.update', 'SUCCESS', m.domain.organizationId, m.id, { address: m.address, changes: body });
      res.json(toView(updated));
    }),
  );

  router.post(
    '/:id/reset-password',
    requirePermission('mailbox:write'),
    validate({ params: idParams, body: resetPasswordSchema }),
    asyncHandler(async (req, res) => {
      const { id } = req.valid.params as { id: string };
      const { password } = req.valid.body as { password: string };
      const m = await loadScopedMailbox(prisma, req.user!, id);
      try {
        await resetMailboxPassword(deps, m, password);
      } catch (e) {
        await failed(req, 'mailbox.reset_password', e, m.domain.organizationId, m.id, { address: m.address });
        throw e;
      }
      await write(req, 'mailbox.reset_password', 'SUCCESS', m.domain.organizationId, m.id, { address: m.address });
      res.status(204).end();
    }),
  );

  const statusRoute = (path: string, action: string, status: MailboxStatus) =>
    router.post(
      `/:id/${path}`,
      requirePermission('mailbox:write'),
      validate({ params: idParams }),
      asyncHandler(async (req, res) => {
        const { id } = req.valid.params as { id: string };
        const m = await loadScopedMailbox(prisma, req.user!, id);
        let updated;
        try {
          updated = await updateMailbox(deps, m, { status });
        } catch (e) {
          await failed(req, action, e, m.domain.organizationId, m.id, { address: m.address });
          throw e;
        }
        await write(req, action, 'SUCCESS', m.domain.organizationId, m.id, { address: m.address, status });
        res.json(toView(updated));
      }),
    );
  statusRoute('disable', 'mailbox.disable', 'DISABLED');
  statusRoute('enable', 'mailbox.enable', 'ACTIVE');
  statusRoute('block-login', 'mailbox.block_login', 'LOGIN_DISABLED');

  router.delete(
    '/:id',
    requirePermission('mailbox:write'),
    validate({ params: idParams, body: deleteMailboxSchema }),
    asyncHandler(async (req, res) => {
      const { id } = req.valid.params as { id: string };
      const { confirm } = req.valid.body as { confirm?: string };
      const m = await loadScopedMailbox(prisma, req.user!, id);
      try {
        await deleteMailbox(deps, m, confirm);
      } catch (e) {
        await failed(req, 'mailbox.delete', e, m.domain.organizationId, m.id, { address: m.address });
        throw e;
      }
      await write(req, 'mailbox.delete', 'SUCCESS', m.domain.organizationId, m.id, { address: m.address });
      res.json({ message: DELETE_NOTE });
    }),
  );

  return router;
}
