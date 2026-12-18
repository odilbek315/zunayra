import type { PrismaClient } from '@prisma/client';
import { Router, type Request } from 'express';
import { z } from 'zod';
import type { AppDeps } from '../../app.js';
import { asyncHandler, validate } from '../../lib/http.js';
import { paginationQuery } from '../../lib/pagination.js';
import { audit } from '../audit/audit.service.js';
import { requireAuth } from '../auth/middleware.js';
import { requirePermission } from '../authz/permissions.js';
import { createBackup, getBackup, listBackups, mailcowStatus, pgDumpRunner, verifyBackup, view } from './backups.service.js';

const idParams = z.object({ id: z.string().min(1).max(64) });

export function createBackupsRouter(deps: AppDeps & { prisma: PrismaClient }): Router {
  const { config, prisma } = deps;
  const runner = deps.backupRunner ?? pgDumpRunner;
  const now = deps.now ?? (() => new Date());
  const router = Router();
  router.use(requireAuth(prisma, config), requirePermission('backup:manage'));

  const write = (req: Request, action: string, result: 'SUCCESS' | 'FAILURE', entityId: string, details: Record<string, unknown>) =>
    audit.record(prisma, { actor: req.user!, action, entityType: 'BackupRecord', entityId, organizationId: null, result, details, ip: req.ip });

  router.get('/', validate({ query: paginationQuery }), asyncHandler(async (req, res) => {
    res.json(await listBackups(prisma, req.valid.query as z.infer<typeof paginationQuery>));
  }));

  router.get('/mailcow-status', asyncHandler(async (_req, res) => {
    res.json(await mailcowStatus(config));
  }));

  router.get('/:id', validate({ params: idParams }), asyncHandler(async (req, res) => {
    res.json(view(await getBackup(prisma, (req.valid.params as { id: string }).id)));
  }));

  router.post('/', asyncHandler(async (req, res) => {
    const rec = await createBackup(prisma, config, runner, req.user!.id, now);
    await write(req, 'backup.create', rec.status === 'SUCCESS' ? 'SUCCESS' : 'FAILURE', rec.id, rec.status === 'SUCCESS' ? { sizeBytes: String(rec.sizeBytes) } : { error: rec.error });
    res.status(rec.status === 'SUCCESS' ? 201 : 500).json(view(rec));
  }));

  router.post('/:id/verify', validate({ params: idParams }), asyncHandler(async (req, res) => {
    const id = (req.valid.params as { id: string }).id;
    const r = await verifyBackup(prisma, id, now);
    await write(req, 'backup.verify', r.ok ? 'SUCCESS' : 'FAILURE', id, { ok: r.ok, ...(r.reason ? { reason: r.reason } : {}) });
    res.json({ ok: r.ok, ...(r.reason ? { reason: r.reason } : {}), record: view(r.record) });
  }));

  return router;
}
