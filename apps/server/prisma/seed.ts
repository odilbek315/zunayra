/**
 * Dev-only seed. Creates a demo org, a SUPER_ADMIN, a domain, mailboxes, an alias and a
 * distribution list through MailcowService (the mock Mailcow must be running) and the local DB.
 * Idempotent: existing rows are skipped. Passwords come from SEED_ADMIN_PASSWORD.
 */
import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { loadConfig } from '../src/config.js';
import { createLogger } from '../src/logger.js';
import { MailcowClient } from '../src/mailcow/client.js';
import { MailcowService } from '../src/mailcow/service.js';
import { createAlias } from '../src/modules/aliases/aliases.service.js';
import { hashPassword, passwordPolicy } from '../src/modules/auth/password.js';
import type { AuthUser } from '../src/modules/auth/middleware.js';
import { createDl } from '../src/modules/distribution-lists/dl.service.js';
import { createDomain } from '../src/modules/domains/domains.service.js';
import { createMailbox } from '../src/modules/mailboxes/mailboxes.service.js';

const DOMAIN = 'company.uz';
const MAILBOXES = [
  { localPart: 'ali', displayName: 'Ali Valiyev' },
  { localPart: 'dilnoza', displayName: 'Dilnoza Karimova' },
  { localPart: 'support-agent', displayName: 'Support Agent' },
];

function fail(msg: string): never {
  console.error(`seed: ${msg}`);
  process.exit(1);
}

async function main(): Promise<void> {
  if (process.env.NODE_ENV === 'production') fail('refusing to run with NODE_ENV=production');
  const dbName = new URL(process.env.DATABASE_URL ?? 'postgresql://x/x').pathname.replace(/^\//, '');
  if (dbName.endsWith('_test')) fail('refusing to seed a *_test database');
  const password = process.env.SEED_ADMIN_PASSWORD;
  if (!password) fail('SEED_ADMIN_PASSWORD is required (see apps/server/.env.example)');

  if (!passwordPolicy.safeParse(password).success) fail('SEED_ADMIN_PASSWORD does not satisfy the password policy');

  const config = loadConfig(process.env);
  const prisma = new PrismaClient();
  const mailcow = new MailcowService(new MailcowClient({ ...config.mailcow, logger: createLogger('silent') }));

  try {
    try {
      await mailcow.getVersion();
    } catch {
      fail(`Mailcow is unreachable at ${config.mailcow.baseUrl}; start the mock with "npm run dev" first`);
    }

    const org =
      (await prisma.organization.findUnique({ where: { name: 'Demo Company' } })) ??
      (await prisma.organization.create({ data: { name: 'Demo Company', slug: 'demo-company' } }));

    const adminEmail = 'admin@demo.local';
    const admin =
      (await prisma.user.findUnique({ where: { email: adminEmail } })) ??
      (await prisma.user.create({
        data: { email: adminEmail, name: 'Demo Admin', role: 'SUPER_ADMIN', passwordHash: await hashPassword(password), organizationId: org.id },
      }));
    const actor: AuthUser = { id: admin.id, email: admin.email, role: admin.role, organizationId: admin.organizationId };
    const deps = { prisma, mailcow };

    let domain = await prisma.domain.findUnique({ where: { name: DOMAIN } });
    if (!domain) {
      const input = {
        name: DOMAIN,
        maxMailboxes: 50,
        maxAliases: 400,
        totalQuotaMiB: 10240,
        defaultMailboxQuotaMiB: 1024,
        maxMailboxQuotaMiB: 5120,
      };
      domain = (await createDomain(deps, actor, input, org.id)).domain;
    }

    for (const m of MAILBOXES) {
      if (await prisma.mailbox.findUnique({ where: { address: `${m.localPart}@${DOMAIN}` } })) continue;
      await createMailbox(deps, domain, { domainId: domain.id, ...m, password });
    }
    if (!(await prisma.mailAlias.findUnique({ where: { address: `info@${DOMAIN}` } }))) {
      await createAlias(deps, domain, { address: `info@${DOMAIN}`, goto: [`ali@${DOMAIN}`], isActive: true });
    }
    if (!(await prisma.mailAlias.findUnique({ where: { address: `support@${DOMAIN}` } }))) {
      await createDl(deps, domain, {
        domainId: domain.id,
        name: 'Support',
        address: `support@${DOMAIN}`,
        members: [`dilnoza@${DOMAIN}`, `support-agent@${DOMAIN}`],
      });
    }
    console.log(`seed: done (org "${org.name}", admin ${adminEmail}, domain ${DOMAIN}, ${MAILBOXES.length} mailboxes, alias, distribution list)`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e: unknown) => fail(e instanceof Error ? e.message : String(e)));
