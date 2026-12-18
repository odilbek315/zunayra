import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { config as loadEnv } from 'dotenv';
import { PrismaClient } from '@prisma/client';

function dbName(url: string): string {
  return decodeURIComponent(new URL(url).pathname.replace(/^\//, ''));
}

/** Throws unless the URL is safe to wipe: name ends with `_test` and differs from the dev DB. */
export function assertSafeTestUrl(testUrl: string | undefined, devUrl?: string): string {
  if (!testUrl) throw new Error('DATABASE_URL_TEST is not set');
  const name = dbName(testUrl);
  if (!name.endsWith('_test')) {
    throw new Error(`Refusing to reset database "${name}": test database name must end with "_test"`);
  }
  if (devUrl && dbName(devUrl) === name) {
    throw new Error(`Refusing to reset database "${name}": DATABASE_URL_TEST equals DATABASE_URL`);
  }
  return testUrl;
}

export async function resetTestDb(): Promise<void> {
  const serverDir = fileURLToPath(new URL('../../', import.meta.url));
  loadEnv({ path: fileURLToPath(new URL('../../.env', import.meta.url)), quiet: true });
  const testUrl = assertSafeTestUrl(process.env.DATABASE_URL_TEST, process.env.DATABASE_URL);

  const prisma = new PrismaClient({ datasources: { db: { url: testUrl } } });
  try {
    await prisma.$executeRawUnsafe('DROP SCHEMA IF EXISTS public CASCADE');
    await prisma.$executeRawUnsafe('CREATE SCHEMA public');
  } finally {
    await prisma.$disconnect();
  }
  execSync('npx prisma migrate deploy', {
    cwd: serverDir,
    stdio: 'inherit',
    env: { ...process.env, DATABASE_URL: testUrl },
  });
}
