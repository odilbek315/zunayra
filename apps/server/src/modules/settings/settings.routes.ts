import type { PrismaClient } from '@prisma/client';
import { Router } from 'express';
import type { AppDeps } from '../../app.js';
import { requireAuth } from '../auth/middleware.js';
import { requirePermission } from '../authz/permissions.js';

const UNKNOWN_STATUS = { state: 'unknown', lastSuccessAt: null, lastError: null, consecutiveFailures: 0 };

/** Settings (SUPER_ADMIN) and the webmail link (any authenticated user). Never exposes secrets. */
export function createSettingsRouters(deps: AppDeps & { prisma: PrismaClient }): { settings: Router; webmail: Router } {
  const { config, prisma, mailcow } = deps;

  const settings = Router();
  settings.use(requireAuth(prisma, config), requirePermission('settings:manage'));
  settings.get('/', (_req, res) => {
    res.json({
      mailHostname: config.mailHostname,
      webmailUrl: config.webmailUrl,
      mailcow: {
        baseUrl: config.mailcow.baseUrl,
        timeoutMs: config.mailcow.timeoutMs,
        retries: config.mailcow.retries,
        connection: mailcow?.status() ?? UNKNOWN_STATUS,
      },
      serverIpv4: config.serverIpv4 ?? null,
      corsOrigins: config.corsOrigins,
    });
  });

  // Mailcow has no mailbox SSO API (spec section 9): just point at the webmail login page.
  const webmail = Router();
  webmail.use(requireAuth(prisma, config));
  webmail.get('/', (_req, res) => {
    res.json({ url: config.webmailUrl, sso: false, note: 'Sign in with your mailbox address and password' });
  });

  return { settings, webmail };
}
