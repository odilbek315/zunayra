import type { PrismaClient } from '@prisma/client';
import { Router } from 'express';
import { z } from 'zod';
import type { AppDeps } from '../../app.js';
import { asyncHandler, validate } from '../../lib/http.js';
import { requireAuth } from '../auth/middleware.js';
import { requirePermission } from '../authz/permissions.js';
import { domainScope } from '../authz/scope.js';
import { fetchFailedDeliveries, fetchTraffic, scopedDomainNames } from './statistics.service.js';

const trafficQuery = z.object({ hours: z.coerce.number().int().min(1).max(168).default(24) });

export function createStatisticsRouter(deps: AppDeps & { prisma: PrismaClient }): Router {
  const { config, prisma, mailcow } = deps;
  const now = deps.now ?? (() => new Date());
  const router = Router();
  router.use(requireAuth(prisma, config), requirePermission('statistics:read'));

  router.get(
    '/overview',
    asyncHandler(async (req, res) => {
      const user = req.user!;
      const scope = await domainScope(prisma, user);
      const domains = await scopedDomainNames(prisma, scope);
      const mbWhere = { domain: scope };
      const [mailboxTotal, mailboxActive, aliases, sums] = await Promise.all([
        prisma.mailbox.count({ where: mbWhere }),
        prisma.mailbox.count({ where: { ...mbWhere, status: 'ACTIVE' } }),
        prisma.mailAlias.count({ where: { domain: scope } }),
        prisma.mailbox.aggregate({ where: mbWhere, _sum: { quotaMiB: true, usedBytes: true } }),
      ]);

      let mailcowStatus: 'ok' | 'unavailable' = 'ok';
      let traffic24h: unknown = null;
      let failedDeliveries: number | null = null;
      let complete = true;
      let queue: { total: number; deferred: number } | null = null;
      if (!mailcow) {
        mailcowStatus = 'unavailable';
      } else {
        const [t, f, q] = await Promise.allSettled([
          fetchTraffic(mailcow, domains, now(), 24),
          fetchFailedDeliveries(mailcow, domains, now(), 24),
          user.role === 'SUPER_ADMIN' ? mailcow.getMailQueue() : Promise.resolve(null),
        ]);
        if (t.status === 'fulfilled') {
          traffic24h = t.value.totals;
          complete &&= t.value.complete;
        }
        else mailcowStatus = 'unavailable';
        if (f.status === 'fulfilled') {
          failedDeliveries = f.value.count;
          complete &&= f.value.complete;
        }
        else mailcowStatus = 'unavailable';
        if (q.status === 'fulfilled' && q.value) {
          queue = { total: q.value.length, deferred: q.value.filter((m) => m.queue_name === 'deferred').length };
        } else if (q.status === 'rejected') mailcowStatus = 'unavailable';
      }

      res.json({
        domains: domains.length,
        mailboxes: { total: mailboxTotal, active: mailboxActive, disabled: mailboxTotal - mailboxActive },
        aliases,
        storage: { quotaMiBTotal: sums._sum.quotaMiB ?? 0, usedBytesTotal: (sums._sum.usedBytes ?? 0n).toString() },
        queue,
        traffic24h,
        failedDeliveries,
        mailcowStatus,
        complete,
      });
    }),
  );

  router.get(
    '/email-traffic',
    validate({ query: trafficQuery }),
    asyncHandler(async (req, res) => {
      const { hours } = req.valid.query as z.infer<typeof trafficQuery>;
      const domains = await scopedDomainNames(prisma, await domainScope(prisma, req.user!));
      if (!mailcow) return void res.json({ totals: null, series: null, mailcowStatus: 'unavailable' });
      try {
        res.json({ ...(await fetchTraffic(mailcow, domains, now(), hours)), mailcowStatus: 'ok' });
      } catch {
        res.json({ totals: null, series: null, mailcowStatus: 'unavailable' });
      }
    }),
  );

  router.get(
    '/mailboxes',
    asyncHandler(async (req, res) => {
      const scope = await domainScope(prisma, req.user!);
      const rows = await prisma.mailbox.findMany({
        where: { domain: scope },
        select: { address: true, usedBytes: true, quotaMiB: true, domain: { select: { name: true } } },
      });
      const top = [...rows]
        .sort((a, b) => (a.usedBytes === b.usedBytes ? 0 : a.usedBytes > b.usedBytes ? -1 : 1))
        .slice(0, 10)
        .map((m) => ({ address: m.address, domain: m.domain.name, usedBytes: m.usedBytes.toString(), quotaMiB: m.quotaMiB }));
      const per = new Map<string, { domain: string; mailboxes: number; usedBytes: bigint; quotaMiB: number }>();
      for (const m of rows) {
        const e = per.get(m.domain.name) ?? { domain: m.domain.name, mailboxes: 0, usedBytes: 0n, quotaMiB: 0 };
        e.mailboxes++;
        e.usedBytes += m.usedBytes;
        e.quotaMiB += m.quotaMiB;
        per.set(m.domain.name, e);
      }
      res.json({ top, perDomain: [...per.values()].map((e) => ({ ...e, usedBytes: e.usedBytes.toString() })).sort((a, b) => a.domain.localeCompare(b.domain)) });
    }),
  );

  return router;
}
