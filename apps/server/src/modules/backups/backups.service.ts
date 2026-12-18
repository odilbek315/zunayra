import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import type { BackupRecord, PrismaClient } from '@prisma/client';
import type { AppConfig } from '../../config.js';
import { notFound } from '../../lib/errors.js';
import { pageArgs, toPage, type PaginationQuery } from '../../lib/pagination.js';

/** Produces the raw SQL dump of the platform database. Injected so tests can fake it. */
export type BackupRunner = (opts: { databaseUrl: string; pgDumpPath: string }) => Promise<Buffer>;

export const pgDumpRunner: BackupRunner = ({ databaseUrl, pgDumpPath }) =>
  new Promise((resolve, reject) => {
    const u = new URL(databaseUrl);
    const args = ['-h', u.hostname, '-p', u.port || '5432', '-U', decodeURIComponent(u.username), '--no-password', decodeURIComponent(u.pathname.slice(1))];
    const child = spawn(pgDumpPath, args, { env: { ...process.env, PGPASSWORD: decodeURIComponent(u.password) } });
    const out: Buffer[] = [];
    let err = '';
    child.stdout.on('data', (c: Buffer) => out.push(c));
    child.stderr.on('data', (c: Buffer) => (err += c.toString()));
    child.on('error', (e) => reject(new Error(`pg_dump could not start: ${e.message}`)));
    child.on('close', (code) =>
      code === 0 ? resolve(Buffer.concat(out)) : reject(new Error(`pg_dump exited with ${code}: ${err.trim().slice(0, 500)}`)),
    );
  });

export const view = (r: BackupRecord) => ({ ...r, sizeBytes: r.sizeBytes === null ? null : r.sizeBytes.toString() });

export async function listBackups(prisma: PrismaClient, q: PaginationQuery) {
  const [items, total] = await Promise.all([
    prisma.backupRecord.findMany({ orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], ...pageArgs(q) }),
    prisma.backupRecord.count(),
  ]);
  return toPage(items.map(view), total, q);
}

export async function getBackup(prisma: PrismaClient, id: string) {
  const r = await prisma.backupRecord.findUnique({ where: { id } });
  if (!r) throw notFound('Backup not found');
  return r;
}

export async function createBackup(
  prisma: PrismaClient,
  config: AppConfig,
  runner: BackupRunner,
  userId: string,
  now: () => Date,
): Promise<BackupRecord> {
  const startedAt = now();
  const rec = await prisma.backupRecord.create({
    data: { type: 'PLATFORM_DB', status: 'RUNNING', trigger: 'MANUAL', startedAt, createdById: userId },
  });
  try {
    const dump = await runner({ databaseUrl: config.databaseUrl, pgDumpPath: config.pgDumpPath });
    const gz = gzipSync(dump);
    const dir = path.resolve(config.backupDir);
    await mkdir(dir, { recursive: true });
    const file = path.join(dir, `platform-${startedAt.toISOString().replace(/[:.]/g, '-')}.sql.gz`);
    await writeFile(file, gz, { mode: 0o600 });
    return await prisma.backupRecord.update({
      where: { id: rec.id },
      data: {
        status: 'SUCCESS',
        finishedAt: now(),
        filePath: file,
        sizeBytes: BigInt(gz.length),
        sha256: createHash('sha256').update(gz).digest('hex'),
      },
    });
  } catch (e) {
    return prisma.backupRecord.update({
      where: { id: rec.id },
      data: { status: 'FAILED', finishedAt: now(), error: (e instanceof Error ? e.message : String(e)).slice(0, 1000) },
    });
  }
}

/** Re-hashes the stored file and compares with the recorded sha256. */
export async function verifyBackup(prisma: PrismaClient, id: string, now: () => Date) {
  const rec = await getBackup(prisma, id);
  if (rec.status !== 'SUCCESS' || !rec.filePath || !rec.sha256) return { record: rec, ok: false, reason: 'Backup has no file to verify' };
  let ok = false;
  let reason: string | undefined;
  try {
    ok = createHash('sha256').update(await readFile(rec.filePath)).digest('hex') === rec.sha256;
    if (!ok) reason = 'Checksum mismatch';
  } catch {
    reason = 'File is missing or unreadable';
  }
  const record = ok ? await prisma.backupRecord.update({ where: { id }, data: { integrityVerifiedAt: now() } }) : rec;
  return { record, ok, ...(reason ? { reason } : {}) };
}

export async function mailcowStatus(config: AppConfig): Promise<Record<string, unknown>> {
  if (!config.mailcowBackupStatusFile) return { configured: false };
  try {
    const status = JSON.parse(await readFile(config.mailcowBackupStatusFile, 'utf8')) as unknown;
    return { configured: true, status };
  } catch {
    return { configured: true, status: null, error: 'Status file missing or unreadable' };
  }
}
