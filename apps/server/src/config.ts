import { z } from 'zod';

export interface AppConfig {
  nodeEnv: 'development' | 'test' | 'production';
  port: number;
  databaseUrl: string;
  jwtAccessSecret: string;
  jwtRefreshSecret: string;
  accessTokenTtlSec: number;
  refreshTokenTtlSec: number;
  corsOrigins: string[];
  mailcow: { baseUrl: string; apiKey: string; timeoutMs: number; retries: number };
  mailHostname: string;
  serverIpv4?: string;
  dnsServers?: string[];
  webmailUrl: string;
  backupDir: string;
  pgDumpPath: string;
  mailcowBackupStatusFile?: string;
  logLevel: string;
  /** Express `trust proxy`: false (default), a hop count, or 'loopback'. */
  trustProxy: false | number | 'loopback';
}

const list = (v: string) =>
  v
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

const schema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().positive().default(4000),
    DATABASE_URL: z.string().min(1),
    JWT_ACCESS_SECRET: z.string().min(32),
    JWT_REFRESH_SECRET: z.string().min(32),
    ACCESS_TOKEN_TTL_SEC: z.coerce.number().int().positive().default(900),
    REFRESH_TOKEN_TTL_SEC: z.coerce.number().int().positive().default(604800),
    CORS_ORIGIN: z.string().default('').transform(list),
    MAILCOW_BASE_URL: z.string().url(),
    MAILCOW_API_KEY: z.string().min(16),
    MAILCOW_TIMEOUT_MS: z.coerce.number().int().positive().default(10000),
    MAILCOW_RETRIES: z.coerce.number().int().min(0).default(2),
    MAIL_HOSTNAME: z.string().min(1),
    SERVER_IPV4: z.string().min(1).optional(),
    DNS_SERVERS: z.string().optional().transform((v) => (v ? list(v) : undefined)),
    WEBMAIL_URL: z.string().url().optional(),
    BACKUP_DIR: z.string().min(1).default('./backups'),
    PG_DUMP_PATH: z.string().min(1).default('pg_dump'),
    MAILCOW_BACKUP_STATUS_FILE: z.string().min(1).optional(),
    LOG_LEVEL: z.string().default('info'),
    TRUST_PROXY: z
      .string()
      .trim()
      .default('false')
      .refine((v) => /^(false|loopback|\d{1,2})$/.test(v), {
        message: 'TRUST_PROXY must be false, a number of proxy hops, or "loopback"',
      })
      .transform((v): false | number | 'loopback' => (v === 'loopback' ? v : v === 'false' || v === '0' ? false : Number(v))),
  })
  .refine((e) => e.JWT_ACCESS_SECRET !== e.JWT_REFRESH_SECRET, {
    path: ['JWT_REFRESH_SECRET'],
    message: 'JWT_REFRESH_SECRET must differ from JWT_ACCESS_SECRET',
  });

export function loadConfig(env: NodeJS.ProcessEnv): AppConfig {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `${i.path.join('.') || 'env'}: ${i.message}`);
    throw new Error(`Invalid configuration: ${problems.join('; ')}`);
  }
  const e = parsed.data;
  return {
    nodeEnv: e.NODE_ENV,
    port: e.PORT,
    databaseUrl: e.DATABASE_URL,
    jwtAccessSecret: e.JWT_ACCESS_SECRET,
    jwtRefreshSecret: e.JWT_REFRESH_SECRET,
    accessTokenTtlSec: e.ACCESS_TOKEN_TTL_SEC,
    refreshTokenTtlSec: e.REFRESH_TOKEN_TTL_SEC,
    corsOrigins: e.CORS_ORIGIN,
    mailcow: {
      baseUrl: e.MAILCOW_BASE_URL,
      apiKey: e.MAILCOW_API_KEY,
      timeoutMs: e.MAILCOW_TIMEOUT_MS,
      retries: e.MAILCOW_RETRIES,
    },
    mailHostname: e.MAIL_HOSTNAME,
    ...(e.SERVER_IPV4 ? { serverIpv4: e.SERVER_IPV4 } : {}),
    ...(e.DNS_SERVERS ? { dnsServers: e.DNS_SERVERS } : {}),
    webmailUrl: e.WEBMAIL_URL ?? `https://${e.MAIL_HOSTNAME}/SOGo`,
    backupDir: e.BACKUP_DIR,
    pgDumpPath: e.PG_DUMP_PATH,
    ...(e.MAILCOW_BACKUP_STATUS_FILE ? { mailcowBackupStatusFile: e.MAILCOW_BACKUP_STATUS_FILE } : {}),
    logLevel: e.LOG_LEVEL,
    trustProxy: e.TRUST_PROXY,
  };
}
