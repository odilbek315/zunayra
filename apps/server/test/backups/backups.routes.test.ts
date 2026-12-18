import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import type { BackupRunner } from '../../src/modules/backups/backups.service.js';
import { createUserAndLogin, loginAs, registerSuperAdmin, SUPER_ADMIN, testConfig } from '../helpers/auth.js';
import { resetDb, testPrisma } from '../helpers/db.js';

const dirs: string[] = [];
const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

async function setup(runner: BackupRunner, extra: Record<string, string> = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'zunayra-bk-'));
  dirs.push(dir);
  const app = createApp({ config: { ...testConfig, backupDir: dir, ...extra }, prisma: testPrisma, backupRunner: runner });
  await registerSuperAdmin(app);
  const sa = (await loginAs(app, SUPER_ADMIN.email, SUPER_ADMIN.password)).accessToken;
  return { app, sa, dir };
}
const okRunner: BackupRunner = async () => Buffer.from('-- fake dump\nSELECT 1;\n');

beforeEach(() => resetDb(testPrisma));
afterAll(() => Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true }))));

describe('backups', () => {
  it('creates, lists, gets and verifies a backup', async () => {
    const { app, sa } = await setup(okRunner);
    const c = await request(app).post('/api/backups').set(auth(sa));
    expect(c.status).toBe(201);
    expect(c.body).toMatchObject({ status: 'SUCCESS', type: 'PLATFORM_DB', trigger: 'MANUAL' });
    expect(c.body.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(typeof c.body.sizeBytes).toBe('string');
    expect(c.body.filePath).toMatch(/platform-.*\.sql\.gz$/);

    const l = await request(app).get('/api/backups').set(auth(sa));
    expect(l.body).toMatchObject({ total: 1, page: 1 });
    expect((await request(app).get(`/api/backups/${c.body.id}`).set(auth(sa))).body.id).toBe(c.body.id);

    const v = await request(app).post(`/api/backups/${c.body.id}/verify`).set(auth(sa));
    expect(v.status).toBe(200);
    expect(v.body.ok).toBe(true);
    expect(v.body.record.integrityVerifiedAt).toBeTruthy();
    expect(await testPrisma.auditLog.count({ where: { action: { in: ['backup.create', 'backup.verify'] } } })).toBe(2);
  });

  it('records FAILED when the runner throws', async () => {
    const { app, sa } = await setup(async () => {
      throw new Error('pg_dump exploded');
    });
    const c = await request(app).post('/api/backups').set(auth(sa));
    expect(c.status).toBe(500);
    expect(c.body).toMatchObject({ status: 'FAILED', error: 'pg_dump exploded' });
    expect((await request(app).get('/api/backups').set(auth(sa))).body.items[0].status).toBe('FAILED');
    expect((await request(app).post(`/api/backups/${c.body.id}/verify`).set(auth(sa))).body.ok).toBe(false);
  });

  it('verify detects a tampered file', async () => {
    const { app, sa } = await setup(okRunner);
    const c = await request(app).post('/api/backups').set(auth(sa));
    await writeFile(c.body.filePath, 'tampered');
    const v = await request(app).post(`/api/backups/${c.body.id}/verify`).set(auth(sa));
    expect(v.body).toMatchObject({ ok: false, reason: 'Checksum mismatch' });
  });

  it('404 for unknown id', async () => {
    const { app, sa } = await setup(okRunner);
    expect((await request(app).get('/api/backups/nope').set(auth(sa))).status).toBe(404);
  });

  it('mailcow-status: not configured', async () => {
    const a = await setup(okRunner);
    expect((await request(a.app).get('/api/backups/mailcow-status').set(auth(a.sa))).body).toEqual({ configured: false });
  });

  it('mailcow-status: reads the status file', async () => {
    const file = path.join(os.tmpdir(), `zunayra-status-${Date.now()}.json`);
    await writeFile(file, JSON.stringify({ lastRun: '2026-12-18T01:00:00Z', ok: true }));
    const b = await setup(okRunner, { mailcowBackupStatusFile: file });
    await rm(file);
    await writeFile(file, JSON.stringify({ lastRun: '2026-12-18T01:00:00Z', ok: true }));
    dirs.push(file);
    const r = await request(b.app).get('/api/backups/mailcow-status').set(auth(b.sa));
    expect(r.body).toEqual({ configured: true, status: { lastRun: '2026-12-18T01:00:00Z', ok: true } });
  });

  it('is SUPER_ADMIN only', async () => {
    const { app } = await setup(okRunner);
    const admin = await createUserAndLogin(app, 'ADMIN');
    expect((await request(app).get('/api/backups').set(auth(admin.token))).status).toBe(403);
    expect((await request(app).post('/api/backups').set(auth(admin.token))).status).toBe(403);
    expect((await request(app).get('/api/backups')).status).toBe(401);
  });
});
