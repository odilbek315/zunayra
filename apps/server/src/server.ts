import 'dotenv/config';
import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { createLogger } from './logger.js';
import { MailcowClient } from './mailcow/client.js';
import { createResolver } from './modules/dns/resolver.js';
import { MailcowService } from './mailcow/service.js';

const config = loadConfig(process.env);
const logger = createLogger(config.logLevel);

const mailcow = new MailcowService(new MailcowClient({ ...config.mailcow, logger }));

// Later tasks build the remaining real deps (prisma, dns) here.
const deps = { config, mailcow, dns: createResolver(config.dnsServers) } as Parameters<typeof createApp>[0];
const app = createApp(deps);

const server = app.listen(config.port, () => {
  logger.info({ port: config.port }, 'server listening');
});

let shuttingDown = false;
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, 'shutting down');
  server.close();
  const prisma = deps.prisma as { $disconnect?: () => Promise<void> } | undefined;
  try {
    await prisma?.$disconnect?.();
  } catch (err) {
    logger.error({ err }, 'error during disconnect');
  }
  process.exit(0);
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
