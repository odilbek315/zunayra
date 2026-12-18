import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { type ErrorRequestHandler, type RequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import type { Logger } from 'pino';
import type { PrismaClient } from '@prisma/client';
import type { AppConfig } from './config.js';
import { AppError, STATUS_BY_CODE } from './lib/errors.js';
import { createLogger, resSerializer } from './logger.js';
import type { MailcowService } from './mailcow/service.js';
import { createAliasesRouter } from './modules/aliases/aliases.routes.js';
import { createAuditRouter } from './modules/audit/audit.routes.js';
import { createBackupsRouter } from './modules/backups/backups.routes.js';
import type { BackupRunner } from './modules/backups/backups.service.js';
import { createAuthRouter } from './modules/auth/auth.routes.js';
import { createResolver, type DnsResolver } from './modules/dns/resolver.js';
import { createDlRouter } from './modules/distribution-lists/dl.routes.js';
import { createDomainsRouter } from './modules/domains/domains.routes.js';
import { createMailboxesRouter } from './modules/mailboxes/mailboxes.routes.js';
import { createOrgRouter } from './modules/organizations/org.routes.js';
import { createMonitoringRouter } from './modules/monitoring/monitoring.routes.js';
import { defaultTlsProbe, type TlsProbe } from './modules/monitoring/tls.js';
import { createSecurityRouter } from './modules/security/security.routes.js';
import { createSettingsRouters } from './modules/settings/settings.routes.js';
import { createStatisticsRouter } from './modules/statistics/statistics.routes.js';
import { createUsersRouter } from './modules/users/users.routes.js';

export interface AppDeps {
  config: AppConfig;
  // Tightened by later tasks (MailcowService, DnsResolver).
  prisma?: PrismaClient;
  mailcow?: MailcowService;
  dns?: DnsResolver;
  tlsProbe?: TlsProbe;
  backupRunner?: BackupRunner;
  now?: () => Date;
  /** Defaults to a pino logger at config.logLevel on stdout. */
  logger?: Logger;
  rateLimits?: { globalEnabled?: boolean; loginMax?: number; accountLoginMax?: number };
}

export const notFoundHandler: RequestHandler = (_req, res) => {
  res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Route not found' } });
};

export const errorHandler: ErrorRequestHandler = (err, req, res, next) => {
  if (res.headersSent) return next(err);

  if (err instanceof AppError) {
    const error: { code: string; message: string; details?: unknown } = { code: err.code, message: err.message };
    if (err.details !== undefined) error.details = err.details;
    res.status(err.status).json({ error });
    return;
  }

  // body-parser errors (malformed JSON, oversized payload)
  const type = (err as { type?: string } | null)?.type;
  if (type === 'entity.parse.failed') {
    res.status(STATUS_BY_CODE.VALIDATION_ERROR).json({
      error: { code: 'VALIDATION_ERROR', message: 'Malformed JSON body' },
    });
    return;
  }
  if (type === 'entity.too.large') {
    res.status(STATUS_BY_CODE.VALIDATION_ERROR).json({
      error: { code: 'VALIDATION_ERROR', message: 'Request body too large' },
    });
    return;
  }

  req.log?.error({ err }, 'unhandled error');
  res.status(500).json({ error: { code: 'INTERNAL', message: 'Internal server error' } });
};

export function createApp(deps: AppDeps): express.Express {
  const { config } = deps;
  const app = express();
  const logger = deps.logger ?? createLogger(config.logLevel);

  // Never trust X-Forwarded-For unless configured: it would let clients pick their own IP.
  app.set('trust proxy', config.trustProxy);
  app.use(pinoHttp({ logger, serializers: { res: resSerializer } }));
  app.use(helmet());
  app.use(cors({ origin: config.corsOrigins, credentials: true }));
  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());

  const globalEnabled = deps.rateLimits?.globalEnabled ?? config.nodeEnv !== 'test';
  if (globalEnabled) {
    app.use(
      rateLimit({
        windowMs: 15 * 60 * 1000,
        limit: 300,
        standardHeaders: true,
        legacyHeaders: false,
        handler: (_req, res) => {
          res.status(429).json({ error: { code: 'RATE_LIMITED', message: 'Too many requests' } });
        },
      }),
    );
  }

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  // routers are mounted here by later tasks
  if (deps.prisma) {
    const d = { ...deps, prisma: deps.prisma, dns: deps.dns ?? createResolver(config.dnsServers),
      tlsProbe: deps.tlsProbe ?? defaultTlsProbe,
    };
    app.use('/api/auth', createAuthRouter(d));
    app.use('/api/organizations', createOrgRouter(d));
    app.use('/api/users', createUsersRouter(d));
    app.use('/api/audit-logs', createAuditRouter(d));
    app.use('/api/domains', createDomainsRouter(d));
    app.use('/api/mailboxes', createMailboxesRouter(d));
    app.use('/api/aliases', createAliasesRouter(d));
    app.use('/api/distribution-lists', createDlRouter(d));
    app.use('/api/monitoring', createMonitoringRouter(d));
    app.use('/api/statistics', createStatisticsRouter(d));
    app.use('/api/backups', createBackupsRouter(d));
    app.use('/api/security', createSecurityRouter(d));
    const { settings, webmail } = createSettingsRouters(d);
    app.use('/api/settings', settings);
    app.use('/api/webmail', webmail);
  }

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
