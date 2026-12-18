import type { PrismaClient } from '@prisma/client';
import { Router } from 'express';
import type { AppDeps } from '../../app.js';
import { asyncHandler } from '../../lib/http.js';
import { requireAuth } from '../auth/middleware.js';
import { requirePermission } from '../authz/permissions.js';
import { mapHost, mapServices, parsePercent, recordServerStatus, rollup } from './monitoring.service.js';
import { checkTls, defaultTlsProbe } from './tls.js';

export function createMonitoringRouter(deps: AppDeps & { prisma: PrismaClient }): Router {
  const { config, prisma, mailcow } = deps;
  const now = deps.now ?? (() => new Date());
  const probe = deps.tlsProbe ?? defaultTlsProbe;
  const router = Router();
  router.use(requireAuth(prisma, config), requirePermission('monitoring:read'));

  const mcState = () => mailcow?.status().state ?? 'unknown';

  router.get(
    '/health',
    asyncHandler(async (_req, res) => {
      let database: 'ok' | 'down' = 'ok';
      try {
        await prisma.$queryRaw`SELECT 1`;
      } catch {
        database = 'down';
      }
      let version: string | null = null;
      if (mailcow) {
        try {
          version = await mailcow.getVersion();
        } catch {
          version = null;
        }
      }
      const status = mailcow?.status() ?? { state: 'unknown', lastSuccessAt: null, lastError: null, consecutiveFailures: 0 };
      res.json({ api: 'ok', database, mailcow: { ...status, version } });
    }),
  );

  router.get(
    '/services',
    asyncHandler(async (_req, res) => {
      let services: ReturnType<typeof mapServices> = [];
      let error: string | null = null;
      if (mailcow) {
        try {
          services = mapServices(await mailcow.getContainers());
        } catch {
          error = 'MAILCOW_UNAVAILABLE';
        }
      } else {
        error = 'MAILCOW_NOT_CONFIGURED';
      }
      const reachable = error === null;
      // Best-effort snapshot; a failing write must not break the endpoint.
      try {
        let version: string | null = null;
        let vmail: unknown;
        let host: unknown;
        if (reachable && mailcow) {
          [version, vmail, host] = await Promise.all([
            mailcow.getVersion().catch(() => null),
            mailcow.getVmail().catch(() => undefined),
            mailcow.getHost().catch(() => undefined),
          ]);
        }
        await recordServerStatus(prisma, now(), {
          mailcowReachable: reachable,
          mailcowVersion: version,
          containers: reachable ? services : undefined,
          vmail,
          host,
          error,
        });
      } catch {
        /* ignore */
      }
      res.json({ services, groups: rollup(services), mailcow: { state: mcState() } });
    }),
  );

  router.get(
    '/resources',
    asyncHandler(async (_req, res) => {
      let host: ReturnType<typeof mapHost> | null = null;
      let vmail: { disk: string; used: string; total: string; usedPercent: number | null } | null = null;
      if (mailcow) {
        const [h, v] = await Promise.allSettled([mailcow.getHost(), mailcow.getVmail()]);
        if (h.status === 'fulfilled') host = mapHost(h.value);
        if (v.status === 'fulfilled') {
          vmail = { disk: v.value.disk, used: v.value.used, total: v.value.total, usedPercent: parsePercent(v.value.usedPercent) };
        }
      }
      res.json({ host, vmail, mailcow: { state: mcState() } });
    }),
  );

  router.get(
    '/tls',
    asyncHandler(async (_req, res) => {
      res.json(await checkTls(config.mailHostname, 443, { probe, now: now() }));
    }),
  );

  return router;
}
