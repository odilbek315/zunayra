import type { Role, User } from '@prisma/client';
import { hashPassword } from '../../src/modules/auth/password.js';
import type { Express } from 'express';
import request from 'supertest';
import { createApp, type AppDeps } from '../../src/app.js';
import { loadConfig } from '../../src/config.js';
import { testPrisma } from './db.js';

export const testConfig = loadConfig({
  NODE_ENV: 'test',
  DATABASE_URL: process.env.DATABASE_URL_TEST ?? 'postgresql://u:p@localhost:5432/db',
  JWT_ACCESS_SECRET: 'a'.repeat(32),
  JWT_REFRESH_SECRET: 'b'.repeat(32),
  CORS_ORIGIN: 'http://localhost:5173',
  MAILCOW_BASE_URL: 'https://mail.company.uz',
  MAILCOW_API_KEY: 'k'.repeat(16),
  MAIL_HOSTNAME: 'mail.company.uz',
  LOG_LEVEL: 'silent',
});

export const SUPER_ADMIN = {
  email: 'admin@company.uz',
  password: 'SuperSecret12345',
  name: 'Root Admin',
  organizationName: 'Company LLC',
};

export function createTestApp(overrides: Partial<AppDeps> = {}): Express {
  return createApp({ config: testConfig, prisma: testPrisma, ...overrides });
}

export async function registerSuperAdmin(app: Express): Promise<typeof SUPER_ADMIN> {
  const res = await request(app).post('/api/auth/register').send(SUPER_ADMIN);
  if (res.status !== 201) throw new Error(`registerSuperAdmin failed: ${res.status} ${JSON.stringify(res.body)}`);
  return SUPER_ADMIN;
}

export async function loginAs(
  app: Express,
  email: string,
  password: string,
): Promise<{ accessToken: string; cookie: string }> {
  const res = await request(app).post('/api/auth/login').send({ email, password });
  if (res.status !== 200) throw new Error(`loginAs failed: ${res.status} ${JSON.stringify(res.body)}`);
  const raw = res.headers['set-cookie'] as unknown as string[] | undefined;
  const cookie = raw?.find((c) => c.startsWith('refresh_token='))?.split(';')[0];
  if (!cookie) throw new Error('loginAs: no refresh_token cookie');
  return { accessToken: res.body.accessToken as string, cookie };
}

let userSeq = 0;

/** Creates a user directly in the DB and logs in. Defaults to the first organization. */
export async function createUserAndLogin(
  app: Express,
  role: Role,
  orgId?: string,
): Promise<{ user: User; token: string; password: string }> {
  const password = 'TestPassword12345';
  const organizationId = orgId ?? (await testPrisma.organization.findFirstOrThrow({ orderBy: { createdAt: 'asc' } })).id;
  const user = await testPrisma.user.create({
    data: {
      email: `${role.toLowerCase()}-${Date.now()}-${userSeq++}@test.uz`,
      name: `Test ${role}`,
      role,
      organizationId,
      passwordHash: await hashPassword(password),
    },
  });
  const { accessToken } = await loginAs(app, user.email, password);
  return { user, token: accessToken, password };
}
